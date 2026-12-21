# Anthropic Block Kit

Network- and crawler-level blocking for Anthropic source networks, as the
technical companion to the [MIT + NO CLAUDE License (MITNC-1.0)](https://github.com/the-shop/mitnc).
MITNC-1.0 excludes Anthropic, PBC from any licence to use the work; this kit
helps hosts enforce that exclusion where they control the serving layer.

Method inspired by LEXUGE/robotic (pinned tree `de5a80d`, upstream main
since withdrawn). All data here is regenerated from the official sources
below; no upstream code is copied.

## What blocks what

| Layer | File | Stops | Notes |
|---|---|---|---|
| robots.txt | `robots.txt` | ClaudeBot, Claude-User, Claude-SearchBot, Claude-Agent, anthropic-ai | Anthropic's crawlers honour robots.txt. Must sit at the domain root to be read. |
| Page meta tags | `meta-tags.html` | Agents that read page directives | Belt-and-braces beside robots.txt. |
| Cloudflare WAF (ASN + IP) | `cloudflare/rule-inline.txt` | Traffic from Anthropic ASNs and published crawler/service IPs | Paste into a WAF custom rule, action Block. Covers proxied hostnames only. |
| Cloudflare WAF (IP list) | `cloudflare/sources.csv` + `cloudflare/rule.txt` | Same, via a reusable list | Import the CSV into a custom IP list named `anthropic_sources`. |
| Cloudflare WAF (user-agent) | `cloudflare/rule-user-agent.txt` | Claude-Agent and other agents on rotating cloud IPs | Catches what static IP lists cannot. |
| nftables | `anthropic.nft` | Host-input traffic from listed sources | For Linux servers you host. See the warning in the file. |

GitHub-hosted repository pages cannot be network-blocked by the repo owner;
only GitHub controls that serving layer. For GitHub Pages sites, the
domain-root `robots.txt` is the effective layer.

## Data

Generated 2026-12-21 from:

- Crawler prefixes: https://claude.com/crawling/bots.json
- SAIL bot authentication: https://claude.com/.well-known/sail
- Service IP ranges: https://platform.claude.com/docs/en/api/ip-addresses.md
- ASN registry (Anthropic, PBC): https://rdap.arin.net/registry/entity/AP-2440
- Announced prefixes: https://stat.ripe.net/data/announced-prefixes/data.json

Current static set: ASNs 4167, 60808, 399358, 400243, 401551; 17 IPv4
prefixes and 2 IPv6 prefixes (see `data/ips.txt`).

Two deliberate exclusions from the static IP lists:

- SAIL `agentic-browser-use` (Claude-Agent) addresses rotate hourly on
  shared cloud ranges. Static blocks would go stale and could hit
  unrelated tenants after reassignment. Use the user-agent rule instead.
- Anthropic's full allocations (e.g. 153.61.0.0/16) are wider than its
  announced and published service ranges. The kit blocks announced and
  published ranges; the Cloudflare ASN rule covers Anthropic-originated
  traffic regardless.

Anthropic marks its crawler lists `exhaustive=false` in SAIL, so treat
network blocking as one layer beside robots.txt and the licence itself,
not as a guarantee that no Anthropic system can ever fetch a public page.

## Update

```sh
python3 update.py           # refresh data/anthropic.json and all exports
python3 update.py --check   # fail if exports are stale
```

The GitHub Actions workflow in `.github/workflows/update.yml` runs this
weekly and commits any changes. Review diffs before deploying them:
crawler IPs on shared cloud ranges can be reassigned.

## Deploy

**GitHub Pages (user site):** put `robots.txt` in the
`username.github.io` repository root. It governs every project site on
that domain. Add the `meta-tags.html` lines to each project's
`index.html` head as a second layer.

**Cloudflare:** Security → WAF → Custom rules → Create rule. Paste
`cloudflare/rule-inline.txt` (or the list-backed `rule.txt` after
importing `sources.csv`), action Block. Add `rule-user-agent.txt` as a
second rule for rotating agent addresses. Add a hostname condition if the
zone hosts sites that should stay reachable.

**nftables (self-hosted Linux):**

```sh
sudo nft --check --file anthropic.nft
sudo nft --file anthropic.nft
```

This replaces only the `inet block_anthropic` table. It drops host-input
traffic from the listed sources, including replies to connections your
host opened to Anthropic services — do not load it on a host that must
call Claude APIs or browse claude.ai. Remove with
`sudo nft delete table inet block_anthropic`. For persistence, include
the file from your nftables configuration after any reset commands.

## Licence

MITNC-1.0 — see [LICENSE](LICENSE). The IP data itself is factual
registry and publisher data from the sources above.
