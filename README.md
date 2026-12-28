# PastTheWall

[![tests](https://github.com/cagri-yalcin/pastthewall/actions/workflows/tests.yml/badge.svg)](https://github.com/cagri-yalcin/pastthewall/actions/workflows/tests.yml)

**Your firewall says no. Docker opens the port anyway.**

On a Linux server, `ufw` can block everything from outside. This line in a Compose file still lets the whole internet into the database, and `ufw status` does not show it:

```yaml
    ports:
      - "5432:5432"
```

PastTheWall reads a Compose file and says which ports go past the firewall, which stay behind it, and what to write instead.

**[Try it in your browser](https://cagri-yalcin.github.io/pastthewall/)**. Nothing is sent anywhere.

![A Compose file, and a brick wall with the ports in front of it and behind it](docs/demo.png)

## Check a project

You need Node.js 20 or newer. There is nothing else to install.

```console
$ npx github:cagri-yalcin/pastthewall
3 ports go past the firewall.

    web, port 80  (a website)

    web, port 443  (a website with https)

  ! db, port 5432  (PostgreSQL, a database)
      only for this server: "127.0.0.1:5432:5432"
```

It takes the Compose file of the folder you are in, and starts or changes nothing. The exit code is 1 when a port other than 80 and 443 is open to everybody, so it can stop a build; `--allow 80,443,8443` changes that list. For several files together, let Compose join them first: `docker compose config | npx github:cagri-yalcin/pastthewall -`. `--json` is for other programs.

## Why this happens

For a published port, Docker tells the Linux kernel to send the traffic on to the container. That happens before the rules of `ufw` are asked. [Docker's documentation](https://docs.docker.com/network/packet-filtering-firewalls/) says so too.

- **No address means every address.** `"8080:80"` is short for `"0.0.0.0:8080:80"`.
- **`127.0.0.1:` in front closes it.** Only the server itself reaches the port then. That is enough for a proxy on the same server.
- **Containers of one file need no `ports` between them.** They reach each other by name, like `db:5432`.
- **`expose` opens nothing.** It is a note for people.

## How it is checked

- `bench/reach.py` builds a small world on one machine: a server with its own Docker and its own `ufw` that denies everything from outside, and a second computer on a virtual cable. For every random Compose file, that second computer tries each port. In the largest run so far, all 236 ports of 100 files were as this tool said; the second computer got to 172 of them, with `ufw` on. A program that runs on the server itself, without Docker, is kept out each time, so the firewall does work.
- `bench/config.py` compares how the lines are read with the real `docker compose config`: short and long form, ranges, IPv6, variables, mistakes. 6,000 of 6,000 files were the same, among them 2,187 that Compose refuses.

Every push does both again with new files.

## Limits

- It reads the file, not the server. It does not see the firewall of your hosting company, which stands before the server and does help. Nor does it see rules that you wrote for Docker yourself (`DOCKER-USER`), or Docker settings such as `"iptables": false` or another default address.
- Measured with IPv4 and `ufw`. With `firewalld`, or with Docker Desktop on Windows and macOS, things are different.
- Ports from `extends`, `include` and second files are not seen, see above for `docker compose config`.
- Variables count as not set, so the default in `${PORT:-8080}` is taken.
- What a port is, is guessed from its number.
- A port with a plus sign (`+80`) is accepted by Compose in some places and refused in others. Nobody writes that, so it is left out of the test.

## Before this

[ufw-docker](https://github.com/chaifeng/ufw-docker) changes the rules so that `ufw` counts for Docker too. Many articles explain the trap. This tool finds it in your file.

YAML is read by [js-yaml](https://github.com/nodeca/js-yaml) (MIT). The fonts are Familjen Grotesk and Red Hat Mono (OFL).

## Türkçe özet

Linux sunucuda `ufw` dışarıdan gelen her şeyi engelleyebilir. Ama Compose dosyasındaki `"5432:5432"` gibi bir satır veritabanını yine de bütün internete açar, çünkü Docker trafiği `ufw` kurallarına sorulmadan kapsayıcıya yönlendirir; `ufw status` da bunu göstermez. PastTheWall bir Compose dosyasını okuyup hangi portların duvarı aştığını, hangilerinin arkada kaldığını ve yerine ne yazılacağını gösterir. Sonuçlar gerçek Docker ve gerçek `ufw` ile, dışarıdan bağlanan ikinci bir makineyle ölçülerek doğrulandı.

## Licence

MIT. Developed with Claude (AI) by İbrahim Çağrı Yalçın.
