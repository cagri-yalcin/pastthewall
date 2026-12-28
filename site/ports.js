// Which ports a Compose file opens, and to whom. Follows compose-go and Docker's port rules; compared with both in bench/.
import * as yaml from "./yaml.js";

class Bad extends Error {}

/** $NAME, ${NAME}, ${NAME:-other} … with nothing set, as Compose fills them in. asked: the names that were met. */
export function fill(text, asked = new Set()) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "$") { out += text[i]; continue; }
    if (text[i + 1] === "$") { out += "$"; i++; continue; }
    const plain = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i + 1));
    if (plain) { asked.add(plain[0]); i += plain[0].length; continue; }
    if (text[i + 1] !== "{") throw new Bad(`“${text}”: a $ that starts no name. Write $$ for a real one`);
    let depth = 0, end = i + 1;
    for (; end < text.length; end++) { if (text[end] === "{") depth++; else if (text[end] === "}" && --depth === 0) break; }
    const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-+?])([^]*))?$/.exec(text.slice(i + 2, end));
    if (end >= text.length || !m) throw new Bad(`“${text}”: this is not a way to write a variable`);
    asked.add(m[1]);
    if (m[2]?.endsWith("-")) out += fill(m[3], asked);
    if (m[2]?.endsWith("?")) throw new Bad(`it needs the variable ${m[1]}, which is not set here`);
    i = end;
  }
  return out;
}

const number = (s, what) => {
  if (!/^\+?\d+$/.test(s) || Number(s) > 65535) throw new Bad(`“${s}” is not a port${what ? ` (${what})` : ""}`);
  return Number(s);
};
function range(s) {
  const at = s.indexOf("-");
  if (at < 0) { const n = number(s); return [n, n]; }
  const a = number(s.slice(0, at)), b = number(s.slice(at + 1));
  if (b < a) throw new Bad(`“${s}” runs backwards`);
  return [a, b];
}

export const isV4 = (s) => /^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(s) && s.split(".").every((x) => Number(x) < 256);
const isV6 = (s) => { if (!s.includes(":") || !/^[0-9a-f:.]+$/i.test(s)) return false; try { new URL(`http://[${s}]/`); return true; } catch { return false; } };

/** One entry in the short form: [address:][outside:]inside[/udp]. Returns one item per inside port. */
export function short(text) {
  const parts = text.split(":"), last = parts.pop();
  let host = "", ip = "";
  if (parts.length) host = parts.pop();
  if (parts.length) ip = parts.join(":");
  const slash = last.indexOf("/");
  const inside = slash < 0 ? last : last.slice(0, slash);
  const protocol = slash < 0 || last.slice(slash + 1) === "" ? "tcp" : last.slice(slash + 1).toLowerCase();
  if (last.split("/").length > 2 && !["tcp", "udp", "sctp"].includes(protocol)) throw new Bad(`“${last.slice(slash + 1)}” is not tcp, udp or sctp`);
  if (ip[0] === "[") {
    if (!ip.endsWith("]")) throw new Bad(`“${ip}” is not an address`);
    ip = ip.slice(1, -1);
  }
  if (ip && !isV4(ip) && !isV6(ip)) throw new Bad(`“${ip}” is not an address`);
  if (!inside) throw new Bad(`“${text}” names no port inside the container`);
  const [a, b] = range(inside);
  if (a === 0) throw new Bad(`“${text}” names no port inside the container`);
  if (!["tcp", "udp", "sctp"].includes(protocol)) throw new Bad(`“${protocol}” is not tcp, udp or sctp`);
  const items = [];
  if (host) {
    const [c, d] = range(host);
    if (b - a !== d - c && a !== b) throw new Bad(`“${text}”: the two ranges are not equally long`);
    for (let i = 0; i <= b - a; i++) items.push({ ip, published: a === b && c !== d ? `${c}-${d}` : String(c + i), target: a + i, protocol });
  } else for (let p = a; p <= b; p++) items.push({ ip, published: "", target: p, protocol });
  return items;
}

const text = (v) => (v === null || v === undefined ? "" : String(v));

function long(entry, asked) {
  const get = (k) => fill(text(entry[k]), asked);
  const target = get("target");
  if (!/^\d+$/.test(target)) throw new Bad("an entry has no “target”");
  const published = get("published"), ip = get("host_ip");
  return [{ ip, published, target: Number(target), protocol: get("protocol") || "tcp" }];
}

// Compose's own tags: what is marked !reset is dropped, !override only matters between two files.
const { CORE_SCHEMA, load, mapTag, mergeTag, seqTag, strTag } = yaml;
const kinds = [mapTag, seqTag];
const drop = { finalize: () => null, carrierIsResult: false };
const SCHEMA = CORE_SCHEMA.withTags(mergeTag, ...kinds.map((t) => ({ ...t, ...drop, tagName: "!reset" })), ...kinds.map((t) => ({ ...t, tagName: "!override" })),
  { ...strTag, implicit: false, tagName: "!reset", resolve: () => null }, { ...strTag, implicit: false, tagName: "!override" });

/** Everything that the file opens: { open, inside, notes } or { stop }. */
export function read(source) {
  const asked = new Set(), notes = [];
  let doc;
  try { doc = load(source, { schema: SCHEMA }); } catch (e) { return { stop: `This is not proper YAML: ${e.reason ?? e.message.split("\n")[0]}${e.mark ? `, line ${e.mark.line + 1}` : ""}.` }; }
  if (!doc || typeof doc !== "object" || !doc.services || typeof doc.services !== "object") return { stop: "There are no “services” in it." };
  const open = [], inside = [];
  try {
    for (const [service, s] of Object.entries(doc.services)) {
      if (!s || typeof s !== "object") continue;
      const mode = fill(text(s.network_mode), asked), image = fill(text(s.image), asked);
      const list = s.ports ?? [];
      if (!Array.isArray(list)) throw new Bad(`${service}: “ports” is not a list`);
      const mine = [];
      for (const entry of list) {
        try {
          if (entry !== null && typeof entry === "object") mine.push(...long(entry, asked).map((p) => ({ ...p, entry })));
          else { const t = fill(text(entry), asked); mine.push(...short(t).map((p) => ({ ...p, entry: text(entry) }))); }
        } catch (e) { if (e instanceof Bad) throw new Bad(`${service}: ${e.message}`); throw e; }
      }
      if (mode === "host") { inside.push({ service, image, host: true, ports: mine }); continue; }
      const seen = new Set(); // Compose keeps one of two equal entries
      for (const p of mine) {
        const id = [p.ip, p.published, p.target, p.protocol].join(" ");
        if (!seen.has(id)) { seen.add(id); open.push({ service, image, ...p }); }
      }
      if (!mine.length) inside.push({ service, image, host: false, ports: [] });
      if (s.extends) notes.push(`${service} takes settings from another place (extends). Ports from there are not seen here.`);
    }
  } catch (e) {
    if (!(e instanceof Bad)) throw e;
    return { stop: `Compose would refuse this. ${e.message}.` };
  }
  if (doc.include) notes.push("The file includes others. Their ports are not seen here.");
  if (asked.size) notes.push(`Not set here, so its default or nothing counts: ${[...asked].join(", ")}.`);
  return { open, inside, notes };
}

/** Who can reach a published port: "all", "self" or "one" (only by one address of the server). */
export function reach(ip) {
  if (!ip || ip === "0.0.0.0" || (ip.includes(":") && /^[0:]+$/.test(ip))) return "all";
  if (/^127\./.test(ip) || (ip.includes(":") && /^[0:]*:0*1$/.test(ip))) return "self";
  return "one";
}
