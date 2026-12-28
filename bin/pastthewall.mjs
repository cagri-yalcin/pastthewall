#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { read } from "../site/ports.js";
import { about, close, headline, look, title } from "../site/words.js";

const HELP = `pastthewall [file]      which ports of a Compose file can everybody reach, even with ufw on?

  Without a file name it takes compose.yaml, compose.yml, docker-compose.yaml or docker-compose.yml from this folder.
  "-" reads the standard input. For several files together:  docker compose config | pastthewall -

  --allow LIST   ports that are meant for everybody (default: 80,443)
  --json         print the result as JSON
  --help         show this

Nothing is started or changed. Exit code: 0 fine, 1 other ports go past the firewall, 2 could not run`;

const clean = (t) => t.replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\n" ? c : "?"));
class Stop extends Error {}

try {
  const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { allow: { type: "string", default: "80,443" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  if (o.help) console.log(HELP);
  else {
    if (positionals.length > 1) throw new Stop("give one file at a time");
    const allow = new Set(o.allow.split(",").map((x) => x.trim()).filter(Boolean));
    for (const x of allow) if (!/^\d+$/.test(x)) throw new Stop(`--allow takes port numbers, not “${x}”`);
    const file = positionals[0] ?? ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"].find((f) => existsSync(f));
    if (!file) throw new Stop("there is no Compose file in this folder");
    let source;
    try { source = readFileSync(file === "-" ? 0 : file, "utf8"); } catch (e) { throw new Stop(e.code === "ENOENT" ? `there is no file ${file}` : e.message); }
    const r = read(source);
    if (r.stop) throw new Stop(r.stop);
    const l = look(r), bad = l.all.filter((p) => !allow.has(p.published));
    if (o.json) {
      console.log(JSON.stringify({ ports: r.open.map(({ entry, ...p }) => ({ ...p, reached_by: l.all.some((x) => x.service === p.service && x.published === p.published && x.target === p.target && x.ip === p.ip) ? "everybody" : l.self.some((x) => x.ip === p.ip) ? "this computer" : p.ip })), not_allowed: bad.length, notes: r.notes }, null, 2));
    } else {
      console.log(headline(l));
      for (const p of l.all) {
        const known = about(p);
        console.log(clean(`\n  ${bad.includes(p) ? "!" : " "} ${title(p)}${known ? `  (${known})` : ""}`));
        if (bad.includes(p)) console.log(clean(`      only for this server: ${close(p)}`));
      }
      for (const p of l.one) console.log(clean(`\n    ${title(p)}: open on the address ${p.ip}, and ufw does not count there`));
      for (const n of r.notes) console.log(clean(`\nNote: ${n}`));
    }
    if (bad.length) process.exitCode = 1;
  }
} catch (e) {
  console.error(clean(`pastthewall: ${e.message}`));
  process.exitCode = 2;
}
