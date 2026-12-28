"""Compares this tool with `docker compose config` on random port entries.

python bench/config.py [--files 200] [--seed 1]
"""

import argparse
import concurrent.futures
import json
import os
import pathlib
import random
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).parent


def port(r: random.Random) -> str:
    n = str(r.choice([80, 443, 5432, 6379, 8080, 27017, r.randint(1, 65535)]))
    x = r.random()
    if x < 0.012:
        return r.choice(["", "0", "65536", "http", "-80", "080", "80-", " 80", "8 0", "+80"])
    if x < 0.12:
        a = r.randint(1, 65000)
        return f"{a}-{a + r.choice([0, 1, 2, 3, -1])}"
    if x < 0.2:
        return r.choice(
            ["${PORT}", "${PORT:-8080}", "$PORT", "${PORT-81}", "${PORT:+82}", "${A:-${B:-83}}"] * 5
            + ["${PORT:?no}", "$$80", "${PORT", "${1X}"]
        )
    return n


def entry(r: random.Random) -> str:
    x = r.random()
    if x < 0.15:
        pairs = {"target": r.choice([port(r), port(r), "80"])}
        if r.random() < 0.8:
            pairs["published"] = r.choice([port(r), f'"{port(r)}"'])
        if r.random() < 0.4:
            pairs["host_ip"] = r.choice(["127.0.0.1", "0.0.0.0", '"::1"', "10.0.0.1"])
        if r.random() < 0.3:
            pairs["protocol"] = r.choice(["tcp", "udp"])
        if r.random() < 0.2:
            pairs["mode"] = "host"
        return "{" + ", ".join(f"{k}: {v if v and v[0] not in '$ ' else json.dumps(v)}" for k, v in pairs.items()) + "}"
    ip = r.choice(
        ["", "", "", "127.0.0.1:", "0.0.0.0:", "[::1]:", "[::]:", "::1:", "10.0.0.1:", "${IP:-127.0.0.1}:"] * 6
        + ["localhost:", "127.0.0.300:", "[127.0.0.1]:", "[::1:"]
    )
    a = r.randint(1, 60000)
    span = r.choice([1, 2])
    ports = r.choice(
        [
            port(r),
            f"{port(r)}:{port(r)}",
            f"{port(r)}:{port(r)}",
            f":{port(r)}",
            f"{a}-{a + span}:{a}-{a + span}",
            f"{a}-{a + span}:80",
        ]
    )
    text = ip + ports + r.choice(["", "", "", "", "/tcp", "/udp", "/UDP"] * 8 + ["/icmp", "/", "/tcp/udp"])
    if r.random() < 0.3 and text and text[0].isdigit() and " " not in text:
        return text
    return json.dumps(text)


def file(r: random.Random) -> str:
    out = ["services:"]
    for name in ["web", "db", "cache"][: r.randint(1, 3)]:
        out += [f"  {name}:", "    image: x"]
        if r.random() < 0.1:
            out.append("    network_mode: host")
        n = r.choice([0, 1, 1, 2])
        if n:
            tag = r.choice([""] * 12 + [" !reset", " !override"])
            out += [f"    ports:{tag}"] + [f"      - {entry(r)}" for _ in range(n)]
    return "\n".join(out) + "\n"


def real(text: str) -> dict:
    with tempfile.TemporaryDirectory() as d:
        pathlib.Path(d, "compose.yaml").write_text(text)
        env = {"PATH": os.environ["PATH"], "HOME": os.environ["HOME"]}
        r = subprocess.run(
            ["docker", "compose", "config", "--format", "json"], cwd=d, env=env, capture_output=True, text=True
        )
    if r.returncode:
        return {"stop": r.stderr.strip()[-200:]}
    out = []
    for name, s in json.loads(r.stdout)["services"].items():
        if s.get("network_mode") == "host":
            continue
        for p in s.get("ports") or []:
            out.append(
                (
                    name,
                    p.get("host_ip", ""),
                    p.get("published", "").replace("$$", "$"),
                    p.get("target", 0),
                    p["protocol"],
                )
            )
    return {"open": sorted(map(str, out))}


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--files", type=int, default=200)
    p.add_argument("--seed", type=int, default=1)
    a = p.parse_args()
    r = random.Random(a.seed)
    files = [file(r) for _ in range(a.files)]
    with concurrent.futures.ThreadPoolExecutor(os.cpu_count()) as pool:
        want = list(pool.map(real, files))
    done = subprocess.run(
        ["node", HERE / "engine.mjs"], input=json.dumps(files), capture_output=True, text=True, check=True
    )
    wrong = 0
    for text, w, h in zip(files, want, json.loads(done.stdout), strict=True):
        have = (
            {"stop": h["stop"]}
            if "stop" in h
            else {
                "open": sorted(
                    str((x["service"], x["ip"], x["published"], x["target"], x["protocol"])) for x in h["open"]
                )
            }
        )
        if ("stop" in w) != ("stop" in have) or w.get("open") != have.get("open"):
            wrong += 1
            if wrong <= 12:
                print(f"----\n{text}real: {w}\nhere: {have}")
    refused = sum("stop" in w for w in want)
    print(f"{a.files - wrong} of {a.files} files agree ({refused} of them refused by Compose), seed {a.seed}")
    sys.exit(wrong > 0)


if __name__ == "__main__":
    main()
