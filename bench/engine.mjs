// Reads a list of Compose files from the standard input and prints what the page says about each.
import { readFileSync } from "node:fs";
import { reach, read } from "../site/ports.js";
console.log(JSON.stringify(JSON.parse(readFileSync(0, "utf8")).map((f) => {
  const r = read(f);
  return r.stop ? r : { open: r.open.map(({ entry, ...p }) => ({ ...p, reach: reach(p.ip) })), host: r.inside.filter((s) => s.host).map((s) => s.service) };
})));
