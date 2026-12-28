import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fill, reach, read, short } from "../site/ports.js";
import { close, look } from "../site/words.js";

const file = (...ports) => `services:\n  a:\n    image: x\n    ports:\n${ports.map((p) => `      - ${p}`).join("\n")}\n`;
const list = (...ports) => read(file(...ports)).open?.map((p) => [p.ip, p.published, p.target, p.protocol].join(" ")) ?? read(file(...ports)).stop;
const bin = fileURLToPath(new URL("../bin/pastthewall.mjs", import.meta.url));
const run = (input, ...args) => spawnSync(process.execPath, [bin, "-", ...args], { input, encoding: "utf8" });

test("the short form", () => {
  assert.deepEqual(list('"8080:80"', '"80"', 443, "22:22", '"127.0.0.1:1:2/udp"', '"[::1]:5:6"'), [" 8080 80 tcp", "  80 tcp", "  443 tcp", " 22 22 tcp", "127.0.0.1 1 2 udp", "::1 5 6 tcp"]);
  assert.deepEqual(list('"9000-9001:80-81"', '"9000-9002:80"'), [" 9000 80 tcp", " 9001 81 tcp", " 9000-9002 80 tcp"]);
});

test("the long form", () => {
  assert.deepEqual(list("{target: 80, published: 8080, host_ip: 127.0.0.1}", '{target: 53, published: "53", protocol: udp}'), ["127.0.0.1 8080 80 tcp", " 53 53 udp"]);
  assert.match(list("{published: 80}"), /no “target”/);
});

test("entries that Compose refuses", () => {
  for (const [p, why] of [['"http"', /not a port/], ['"65536"', /not a port/], ['"localhost:80:80"', /not an address/], ['"80-79"', /backwards/], ['"1-3:1-2"', /equally long/], ['"80/icmp"', /not tcp/], ['""', /names no port/]]) assert.match(list(p), why, p);
});

test("variables", () => {
  assert.equal(fill("a${X:-b${Y:-c}}$Z$$"), "abc$");
  assert.throws(() => fill("${X"));
  assert.deepEqual(list('"${PORT:-8080}:80"'), [" 8080 80 tcp"]);
  assert.match(read(file('"${PORT:-8080}:80"')).notes[0], /PORT/);
});

test("who reaches it", () => {
  for (const ip of ["", "0.0.0.0", "::"]) assert.equal(reach(ip), "all", ip);
  for (const ip of ["127.0.0.1", "127.1.2.3", "::1", "0:0:0:0:0:0:0:1"]) assert.equal(reach(ip), "self", ip);
  assert.equal(reach("10.0.0.5"), "one");
});

test("anchors, merges, Compose's own tags, the network of the server", () => {
  const r = read("x-p: &p\n  ports: ['5432:5432']\nservices:\n  db:\n    <<: *p\n  gone:\n    ports: !reset ['1:1']\n  kept:\n    ports: !override ['2:2']\n  net:\n    network_mode: host\n    ports: ['3:3']\n");
  assert.deepEqual(r.open.map((p) => p.service), ["db", "kept"]);
  assert.deepEqual(r.inside.map((s) => [s.service, s.host]), [["gone", false], ["net", true]]);
  assert.match(read("a: [").stop, /YAML/);
  assert.match(read("a: 1").stop, /services/);
});

test("the line to write instead is closed, whatever stood there", () => {
  for (const p of ["5432:5432", "5432", "0.0.0.0:1:2", "[::]:1:2/udp", "${P:-8080}:80", "${IP:-0.0.0.0}:1:2", "1-3:1-3", "1-3:80"]) {
    const now = close(read(file(JSON.stringify(p))).open[0]);
    assert.ok(short(fill(JSON.parse(now))).every((x) => reach(x.ip) === "self"), now);
  }
});

test("which ones need a look", () => {
  const l = look(read(file('"80:80"', '"8443:443"', '"5432:5432"', '"127.0.0.1:6379:6379"')));
  assert.deepEqual([l.all.length, l.self.length, l.risky.map((p) => p.target)], [3, 1, [5432]]);
});

test("the command line", () => {
  const bad = run(file('"5432:5432"'));
  assert.equal(bad.status, 1);
  assert.ok(!bad.stdout.includes("?"), bad.stdout);
  assert.match(bad.stdout, /1 port goes past[^]*PostgreSQL[^]*"127\.0\.0\.1:5432:5432"/);
  assert.equal(run(file('"5432:5432"'), "--allow", "5432").status, 0);
  assert.equal(run(file('"80:80"')).status, 0);
  assert.equal(JSON.parse(run(file('"5432:5432"'), "--json").stdout).ports[0].reached_by, "everybody");
  assert.equal(run("x: [").status, 2);
});
