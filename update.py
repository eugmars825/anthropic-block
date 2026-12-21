#!/usr/bin/env python3
"""Refresh the Anthropic source-network blocklists from official sources.

Sources (all public, no credentials):
  - Crawler prefixes:  https://claude.com/crawling/bots.json
  - SAIL bot auth:     https://claude.com/.well-known/sail
  - Service ranges:    https://platform.claude.com/docs/en/api/ip-addresses.md
                       (outbound ranges are constants below; the docs page is
                       prose, so review it when this script's constants age)
  - ASN registry:      https://rdap.arin.net/registry/entity/AP-2440
  - Announced routes:  https://stat.ripe.net/data/announced-prefixes/data.json

Writes data/anthropic.json, data/ips.txt, anthropic.nft and cloudflare/*.
Applies no firewall or CDN changes itself.

The SAIL "agentic-browser-use" addresses (Claude-Agent) rotate hourly and
sit on shared cloud ranges, so they are recorded for reference but kept out
of the static blocklists; stale /32 blocks could hit unrelated tenants
after reassignment. Block Claude-Agent by user-agent and robots.txt.

Usage:
  python3 update.py           # fetch sources, rewrite exports
  python3 update.py --check   # exit 1 if exports differ from a fresh build
"""

import ipaddress
import json
import re
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent

BOTS_URL = "https://claude.com/crawling/bots.json"
SAIL_URL = "https://claude.com/.well-known/sail"
RIPE_URL = (
    "https://stat.ripe.net/data/announced-prefixes/data.json"
    "?resource=AS{asn}&min_peers_seeing=10"
)
ARIN_ENTITY_URL = "https://rdap.arin.net/registry/entity/AP-2440"

# Anthropic outbound service ranges, from the platform IP-addresses doc
# (Anthropic connecting to your systems: connectors, webhooks, git hosts).
SERVICE_OUTBOUND_V4 = ["160.79.104.0/21", "153.61.208.0/20"]


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "anthropic-block-kit/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode("utf-8")


def fetch_json(url):
    return json.loads(fetch(url))


def sort_nets(nets):
    return sorted(
        set(nets),
        key=lambda s: (
            ipaddress.ip_network(s).version,
            int(ipaddress.ip_network(s).network_address),
            ipaddress.ip_network(s).prefixlen,
        ),
    )


def minimal(nets):
    """Drop networks fully covered by a broader network in the same set."""
    parsed = [ipaddress.ip_network(n) for n in sort_nets(nets)]
    keep = []
    for net in parsed:
        if any(net != other and net.subnet_of(other) for other in parsed):
            continue
        keep.append(str(net))
    return keep


def collect():
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    entity = fetch_json(ARIN_ENTITY_URL)
    asns = sorted(a["startAutnum"] for a in entity.get("autnums", []))

    bots = fetch_json(BOTS_URL)
    crawler_v4 = [p["ipv4Prefix"] for p in bots.get("prefixes", []) if "ipv4Prefix" in p]
    crawler_v6 = [p["ipv6Prefix"] for p in bots.get("prefixes", []) if "ipv6Prefix" in p]

    announced_v4, announced_v6 = [], []
    for asn in asns:
        data = fetch_json(RIPE_URL.format(asn=asn)).get("data", {})
        for entry in data.get("prefixes", []):
            prefix = entry["prefix"]
            (announced_v6 if ":" in prefix else announced_v4).append(prefix)

    sail = fetch(SAIL_URL)
    sail_modified = re.search(r"modified\s*=\s*(\S+)", sail)
    agentic = []
    block = re.search(
        r'name\s*=\s*"agentic-browser-use".*?ipv4_prefixes\s*=\s*\[(.*?)\]',
        sail,
        re.DOTALL,
    )
    if block:
        agentic = [f"{ip}/32" for ip in re.findall(r'"(\d+\.\d+\.\d+\.\d+)"', block.group(1))]

    static_v4 = minimal(crawler_v4 + SERVICE_OUTBOUND_V4 + announced_v4)
    static_v6 = minimal(crawler_v6 + announced_v6)

    return {
        "schema_version": 1,
        "generated_at": now,
        "sources": {
            "crawlers": BOTS_URL,
            "crawlers_creation_time": bots.get("creationTime"),
            "sail": SAIL_URL,
            "sail_modified": sail_modified.group(1) if sail_modified else None,
            "services": "https://platform.claude.com/docs/en/api/ip-addresses.md",
            "asns": ARIN_ENTITY_URL,
            "routing": "https://stat.ripe.net/data/announced-prefixes/data.json",
        },
        "asns": asns,
        "crawler_ipv4": sort_nets(crawler_v4),
        "service_outbound_ipv4": SERVICE_OUTBOUND_V4,
        "announced_ipv4": sort_nets(announced_v4),
        "announced_ipv6": sort_nets(announced_v6),
        "static_block_ipv4": static_v4,
        "static_block_ipv6": static_v6,
        "sail_agentic_browser_ipv4_reference_only": sort_nets(agentic),
        "notes": [
            "Static lists exclude SAIL agentic-browser-use (Claude-Agent) "
            "addresses: hourly rotation on shared cloud ranges makes static "
            "blocks unsafe. Use robots.txt and the user-agent rule instead.",
            "Anthropic marks crawler lists exhaustive=false in SAIL; network "
            "blocking is one layer beside robots.txt and MITNC-1.0.",
        ],
    }


def build_exports(data):
    v4 = data["static_block_ipv4"]
    v6 = data["static_block_ipv6"]
    asns = " ".join(str(a) for a in data["asns"])

    exports = {}
    exports["data/anthropic.json"] = json.dumps(data, indent=2) + "\n"
    exports["data/ips.txt"] = "\n".join(v4 + v6) + "\n"
    exports["cloudflare/sources.csv"] = "\n".join(v4 + v6) + "\n"
    exports["cloudflare/rule.txt"] = (
        f"(\n  ip.src.asnum in {{{asns}}}\n  or ip.src in $anthropic_sources\n)\n"
    )
    exports["cloudflare/rule-inline.txt"] = (
        f"(\n  ip.src.asnum in {{{asns}}}\n  or ip.src in {{\n"
        + "\n".join(f"    {n}" for n in v4)
        + "\n  }\n)\n"
    )
    exports["cloudflare/rule-user-agent.txt"] = (
        "(\n"
        '  http.user_agent contains "ClaudeBot"\n'
        '  or http.user_agent contains "Claude-User"\n'
        '  or http.user_agent contains "Claude-SearchBot"\n'
        '  or http.user_agent contains "Claude-Agent"\n'
        '  or http.user_agent contains "anthropic-ai"\n'
        ")\n"
    )

    def elements(nets):
        return ",\n".join(f"            {n}" for n in nets)

    exports["anthropic.nft"] = (
        "# Anthropic source-network block for nftables. "
        f"Generated {data['generated_at']} from data/anthropic.json.\n"
        "# Review before loading. Drops host-input traffic from the listed\n"
        "# sources, including replies to connections your host opened to\n"
        "# Anthropic services. Do not load on a host that must call Claude\n"
        "# APIs or browse claude.ai.\n"
        "add table inet block_anthropic\n"
        "delete table inet block_anthropic\n\n"
        "table inet block_anthropic {\n"
        "    set source_ipv4 {\n"
        "        type ipv4_addr\n"
        "        flags interval\n"
        "        elements = {\n"
        f"{elements(v4)}\n"
        "        }\n"
        "    }\n\n"
        "    set source_ipv6 {\n"
        "        type ipv6_addr\n"
        "        flags interval\n"
        "        elements = {\n"
        f"{elements(v6)}\n"
        "        }\n"
        "    }\n\n"
        "    chain input {\n"
        "        type filter hook input priority -10; policy accept;\n"
        "        ip saddr @source_ipv4 counter drop\n"
        "        ip6 saddr @source_ipv6 counter drop\n"
        "    }\n"
        "}\n"
    )
    return exports


def main():
    check = "--check" in sys.argv[1:]
    data = collect()
    # Keep the previous generated_at when the underlying data is unchanged,
    # so scheduled runs do not commit timestamp-only churn.
    existing_path = ROOT / "data/anthropic.json"
    if existing_path.exists():
        try:
            existing = json.loads(existing_path.read_text())
            strip = lambda d: {k: v for k, v in d.items() if k != "generated_at"}
            if strip(existing) == strip(data):
                data["generated_at"] = existing.get("generated_at", data["generated_at"])
        except (ValueError, OSError):
            pass
    exports = build_exports(data)
    stale = []
    for rel, text in exports.items():
        path = ROOT / rel
        if check:
            if not path.exists() or path.read_text() != text:
                stale.append(rel)
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
    if check and stale:
        print("stale exports:", ", ".join(stale))
        return 1
    print("exports up to date" if check else f"wrote {len(exports)} exports")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
