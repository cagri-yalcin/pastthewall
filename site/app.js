import { read } from "./ports.js";
import { about, close, headline, look, meant, title } from "./words.js";

const $ = (id) => document.getElementById(id);
const make = (tag, text = "", kind = "") => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (kind) e.className = kind;
  return e;
};
const EXAMPLE = `services:
  web:
    image: nginx
    ports:
      - "80:80"
      - "443:443"

  db:
    image: postgres:17
    ports:
      - "5432:5432"

  cache:
    image: redis
    ports:
      - "127.0.0.1:6379:6379"

  worker:
    image: my-worker
`;

function item(p, text) {
  const li = make("li", "", p.bad ? "bad" : "");
  li.append(make("b", p.name));
  if (text) li.append(make("span", text));
  return li;
}
function column(id, name, rows) {
  $(id).replaceChildren(make("h3", name));
  const ul = make("ul");
  ul.append(...rows);
  $(id).append(rows.length ? ul : make("p", "Nothing."));
}

function show() {
  const source = $("file").value;
  $("more").textContent = "";
  $("wall").hidden = $("fix").hidden = true;
  if (!source.trim()) { $("answer").textContent = "Paste a Compose file."; return; }
  const r = read(source);
  if (r.stop) { $("answer").textContent = "This cannot be read."; $("more").textContent = r.stop; return; }
  const l = look(r);
  $("answer").textContent = headline(l);
  $("more").textContent = [l.risky.length ? `${l.risky.length === 1 ? "One of them does" : `${l.risky.length} of them do`} not look like a website. Is that meant for everybody?` : "", ...r.notes].filter(Boolean).join(" ");
  $("wall").hidden = false;
  column("past", "Anyone on the internet reaches", l.all.map((p) => item({ name: title(p), bad: !meant(p) }, about(p))));
  column("behind", "Stays behind the wall", [
    ...l.one.map((p) => item({ name: title(p) }, `open only on the address ${p.ip}. Whoever reaches that address reaches the port, ufw does not count`)),
    ...l.self.map((p) => item({ name: title(p) }, "only the server itself")),
    ...r.inside.map((s) => item({ name: s.service }, s.host ? "shares the network of the server (network_mode: host). Here ufw does count" : "opens no port. Other containers of the file reach it")),
  ]);
  $("fix").hidden = !l.risky.length;
  $("lines").replaceChildren();
  const done = new Set();
  for (const p of l.risky) {
    const was = typeof p.entry === "object" ? `target: ${p.target}` : `"${p.entry}"`, id = `${p.service} ${was}`;
    if (done.has(id)) continue;
    done.add(id);
    const div = make("div"), dd = make("dd");
    dd.append(make("del", was), " ", make("ins", typeof p.entry === "object" ? `${was}, ${close(p)}` : close(p)));
    div.append(make("dt", p.service), dd);
    $("lines").append(div);
  }
}

$("file").value = EXAMPLE;
$("file").addEventListener("input", show);
show();
