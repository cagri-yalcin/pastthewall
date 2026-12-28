// What a port is, how bad it is when everybody can reach it, and what to write instead.
import { fill, isV4, reach, short } from "./ports.js";

const KNOWN = {
  5432: "PostgreSQL, a database", 3306: "MySQL or MariaDB, a database", 1433: "Microsoft SQL Server, a database", 27017: "MongoDB, a database", 5984: "CouchDB, a database",
  6379: "Redis, which asks for no password unless you set one", 11211: "Memcached, which knows no passwords", 9200: "Elasticsearch", 8123: "ClickHouse, a database", 9000: "often an admin page or storage",
  2375: "the Docker control port without a password. Whoever reaches it owns the server", 15672: "the RabbitMQ admin page", 5672: "RabbitMQ", 9092: "Kafka", 2181: "ZooKeeper", 8086: "InfluxDB, a database",
  3000: "often Grafana or a development server", 5601: "Kibana", 9090: "Prometheus, which asks for no password", 9443: "Portainer, which controls Docker", 5050: "often pgAdmin", 8025: "a mail test page", 1025: "a mail test server", 22: "SSH", 80: "a website", 443: "a website with https",
};
const PUBLIC = new Set([80, 443]);

export function about(p) {
  return KNOWN[p.target] ?? "";
}
/** Is it meant for everybody? Only a website is, as far as the number tells. */
export const meant = (p) => PUBLIC.has(p.target) || PUBLIC.has(Number(p.published));

const outside = (p) => (p.published ? `port ${p.published}` : "a port that Docker picks");
export const proto = (p) => (p.protocol === "tcp" ? "" : `/${p.protocol}`);

/** The same entry for this computer only. */
export function close(p) {
  if (typeof p.entry === "object") return `host_ip: 127.0.0.1`;
  const last = p.entry.includes("[") || isV4(p.entry.split(":")[0]) ? p.entry.split(":").slice(-2).join(":") : p.entry;
  const text = last.includes(":") ? `127.0.0.1:${last}` : `127.0.0.1::${last}`;
  try { if (short(fill(text)).every((x) => reach(x.ip) === "self")) return `"${text}"`; } catch { /* the address was in a variable */ }
  return `"127.0.0.1:${p.published}:${p.target}${proto(p)}"`;
}

export function look(r) {
  const groups = { all: [], one: [], self: [] };
  for (const p of r.open) groups[reach(p.ip)].push(p);
  const risky = groups.all.filter((p) => !meant(p));
  return { ...groups, risky };
}

export function headline(l) {
  const n = l.all.length;
  if (!n) return "Nothing here goes past the firewall.";
  return `${n === 1 ? "1 port goes" : `${n} ports go`} past the firewall.`;
}
export const title = (p) => `${p.service}, ${outside(p)}${proto(p)}`;
