"""Asks a real firewall: with ufw on, which ports can another computer reach?

    sudo python bench/reach.py [--files 20] [--seed 1]

Nothing outside this machine is touched. A network namespace plays the server: it has its own dockerd and its
own ufw, with "deny incoming". A second namespace, joined by a virtual cable, plays the other computer.
For each random Compose file the containers are started, and both try to connect to every published port.
Needs docker, ufw and busybox-static.
"""

import argparse
import json
import os
import pathlib
import random
import shutil
import subprocess
import sys
import tempfile
import time

HERE = pathlib.Path(__file__).parent
SERVER, OTHER = "10.77.0.1", "10.77.0.2"
INSIDE = [80, 5432, 6379, 8080]


def inside(ns: str) -> list[str]:
    return ["nsenter", f"--net=/var/run/netns/{ns}"] if ns else []


def sh(*a: str, ns: str = "", check: bool = True, **k) -> subprocess.CompletedProcess:
    return subprocess.run([*inside(ns), *a], check=check, capture_output=True, text=True, **k)


def connects(ns: str, ip: str, port: int) -> bool:
    return sh("/bin/busybox", "nc", "-w", "1", ip, str(port), "-e", "/bin/true", ns=ns, check=False).returncode == 0


def world() -> None:
    for ns in ("pw-server", "pw-other"):
        sh("ip", "netns", "del", ns, check=False)
        sh("ip", "netns", "add", ns)
        sh("ip", "link", "set", "lo", "up", ns=ns)
    sh("ip", "link", "add", "pw0", "netns", "pw-server", "type", "veth", "peer", "name", "pw1", "netns", "pw-other")
    for ns, dev, ip in (("pw-server", "pw0", SERVER), ("pw-other", "pw1", OTHER)):
        sh("ip", "addr", "add", f"{ip}/24", "dev", dev, ns=ns)
        sh("ip", "link", "set", dev, "up", ns=ns)
    sh("ip", "route", "add", "default", "via", OTHER, ns="pw-server")


def docker(d: str) -> tuple[subprocess.Popen, dict]:
    sock = f"unix://{d}/docker.sock"
    log = open(f"{d}/log", "w")  # noqa: SIM115
    p = subprocess.Popen(
        [
            *inside("pw-server"),
            "dockerd",
            "-H",
            sock,
            "--data-root",
            f"{d}/data",
            "--exec-root",
            f"{d}/exec",
            "--pidfile",
            f"{d}/pid",
        ],
        stdout=log,
        stderr=log,
    )
    env = {**os.environ, "DOCKER_HOST": sock}
    for _ in range(120):
        if sh("docker", "info", check=False, env=env).returncode == 0:
            break
        time.sleep(0.5)
    else:
        sys.exit(pathlib.Path(d, "log").read_text()[-3000:])
    box = pathlib.Path(d, "box")
    box.mkdir()
    shutil.copy("/bin/busybox", box / "busybox")
    (box / "Dockerfile").write_text('FROM scratch\nCOPY busybox /busybox\nENTRYPOINT ["/busybox", "sh", "-c"]\n')
    sh("docker", "build", "-q", "-t", "pw-box", str(box), env=env)
    return p, env


def compose(r: random.Random, base: int) -> str:
    serve = "; ".join(f"/busybox httpd -p {p}" for p in INSIDE) + "; exec /busybox sleep 1000"
    out, port = ["services:"], base
    for name in ["web", "db"][: r.choice([1, 2])]:
        out += [f"  {name}:", "    image: pw-box", f"    command: [{json.dumps(serve)}]", "    ports:"]
        for _ in range(r.choice([1, 2])):
            ip = r.choice(["", "", "0.0.0.0:", "127.0.0.1:", "127.0.0.1:", f"{SERVER}:"])
            target = r.choice(INSIDE)
            text = r.choice([f"{ip}{port}:{target}"] * 4 + [str(target), f"{ip}{port}-{port + 1}:{target}"])
            out.append(f'      - "{text}"')
            port += 2
    return "\n".join(out) + "\n"


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--files", type=int, default=10)
    p.add_argument("--seed", type=int, default=1)
    a = p.parse_args()
    r = random.Random(a.seed)
    world()
    same = wrong = reached = 0
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
        server, env = docker(d)
        host = None
        try:
            sh("ufw", "--force", "reset", ns="pw-server")
            sh("ufw", "default", "deny", "incoming", ns="pw-server")
            sh("ufw", "--force", "enable", ns="pw-server")
            print(sh("ufw", "status", "verbose", ns="pw-server").stdout.strip())
            # The firewall works: a program on the server itself cannot be reached.
            host = subprocess.Popen(
                [*inside("pw-server"), "/bin/busybox", "httpd", "-f", "-p", "7777", "-h", f"{d}/box"]
            )
            time.sleep(0.5)
            outside, itself = connects("pw-other", SERVER, 7777), connects("pw-server", "127.0.0.1", 7777)
            wall = itself and not outside
            print(f"a program on the server itself, port 7777: other computer {outside}, server itself {itself}")
            wrong += not wall
            for i in range(a.files):
                text = compose(r, 20000 + i * 20)
                here = json.loads(sh("node", str(HERE / "engine.mjs"), input=json.dumps([text])).stdout)[0]
                pathlib.Path(d, "compose.yaml").write_text(text)
                sh("docker", "compose", "-p", "pw", "up", "-d", cwd=d, env=env)
                time.sleep(0.4)
                for item in here["open"]:
                    box = sh(
                        "docker", "compose", "-p", "pw", "ps", "-q", item["service"], cwd=d, env=env
                    ).stdout.strip()
                    ports = json.loads(
                        sh("docker", "inspect", "-f", "{{json .NetworkSettings.Ports}}", box, env=env).stdout
                    )
                    first, _, last = item["published"].partition("-")
                    for b in ports.get(f"{item['target']}/{item['protocol']}") or []:
                        n = int(b["HostPort"])
                        if ":" in b["HostIp"] or b["HostIp"] not in (
                            item["ip"] or "0.0.0.0",
                            "0.0.0.0" if not item["ip"] else "",
                        ):
                            continue
                        if first and not int(first) <= n <= int(last or first):
                            continue
                        real = connects("pw-other", SERVER, n)
                        inner = connects("pw-server", "127.0.0.1" if item["reach"] != "one" else item["ip"], n)
                        reached += real
                        ok = real == (item["reach"] != "self") and inner
                        same += ok
                        wrong += not ok
                        if not ok:
                            print(f"---- port {n}: other computer {real}, server itself {inner}, here {item}\n{text}")
                sh("docker", "compose", "-p", "pw", "down", "-t", "0", cwd=d, env=env)
        finally:
            if host:
                host.kill()
            sh("ufw", "--force", "disable", ns="pw-server", check=False)
            server.terminate()
            server.wait(30)
            for ns in ("pw-server", "pw-other"):
                sh("ip", "netns", "del", ns, check=False)
    print(
        f"{same} of {same + wrong} ports as this tool said, {reached} of them reached from outside past ufw, {a.files} files, seed {a.seed}"
    )
    sys.exit(wrong > 0)


if __name__ == "__main__":
    main()
