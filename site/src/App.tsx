import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { HeroCanvas } from "./components/HeroCanvas";
import { CheckIcon, CloseIcon, CopyIcon, MenuIcon, MoonIcon, SunIcon } from "./components/Icons";

type Theme = "dark" | "light";
const spring = { type: "spring" as const, stiffness: 450, damping: 36, mass: 0.8 };

const LAYERS = [
  {
    id: "robots",
    label: "robots.txt",
    stops: "ClaudeBot, Claude-User, Claude-SearchBot, Claude-Agent, anthropic-ai, Claude-Web",
    where: "Domain root (/robots.txt)",
    note: "Effective serving-layer policy for GitHub Pages sites. Must sit at username.github.io/robots.txt.",
    code: `User-agent: ClaudeBot
Disallow: /

User-agent: Claude-User
Disallow: /

User-agent: Claude-SearchBot
Disallow: /

User-agent: Claude-Agent
Disallow: /

User-agent: anthropic-ai
Disallow: /

User-agent: Claude-Web
Disallow: /`,
  },
  {
    id: "meta",
    label: "meta-tags.html",
    stops: "Agents reading page-level directives",
    where: "Inside HTML <head>",
    note: "Second layer placed beside robots.txt inside every project index.html.",
    code: `<meta name="robots" content="noai, noimageai">
<meta name="ClaudeBot" content="noindex, nofollow, noarchive">
<meta name="Claude-User" content="noindex, nofollow, noarchive">
<meta name="Claude-SearchBot" content="noindex, nofollow, noarchive">`,
  },
  {
    id: "cf-inline",
    label: "CF WAF Inline",
    stops: "Anthropic ASNs + published crawler/service IPs",
    where: "Cloudflare Security > WAF > Custom rules",
    note: "Paste into a custom rule with action Block. Applies to proxied hostnames only.",
    code: `(
  ip.src.asnum in {4167 60808 399358 400243 401551}
  or ip.src in {
    34.152.124.140/32
    34.153.21.190/32
    34.162.27.34/32
    34.162.86.102/32
    34.162.90.102/32
    34.162.111.78/32
    34.162.153.71/32
    34.162.191.81/32
    34.162.230.222/32
    34.162.244.71/32
    34.186.252.4/32
    136.79.143.251/32
    136.83.20.215/32
    153.61.208.0/20
    160.79.104.0/21
    209.249.57.0/24
    216.73.216.0/22
  }
)`,
  },
  {
    id: "cf-list",
    label: "CF IP List",
    stops: "Same prefixes via reusable custom list",
    where: "Cloudflare Custom IP List (anthropic_sources)",
    note: "Import cloudflare/sources.csv as anthropic_sources, then attach this WAF expression.",
    code: `(
  ip.src.asnum in {4167 60808 399358 400243 401551}
  or ip.src in $anthropic_sources
)`,
  },
  {
    id: "cf-ua",
    label: "CF User-Agent",
    stops: "Claude-Agent on rotating cloud IPs",
    where: "Cloudflare WAF second rule",
    note: "Catches hourly-rotating SAIL agentic-browser-use addresses without blocking unrelated cloud tenants.",
    code: `(
  http.user_agent contains "ClaudeBot"
  or http.user_agent contains "Claude-User"
  or http.user_agent contains "Claude-SearchBot"
  or http.user_agent contains "Claude-Agent"
  or http.user_agent contains "anthropic-ai"
)`,
  },
  {
    id: "nft",
    label: "nftables",
    stops: "Host-input packets from listed sources",
    where: "Self-hosted Linux servers",
    note: "Drops replies to connections your host opened to Anthropic services. Do not load on hosts calling Claude APIs or claude.ai.",
    warning: "Review before loading: sudo nft --check --file anthropic.nft && sudo nft --file anthropic.nft",
    code: `table inet block_anthropic {
    set source_ipv4 {
        type ipv4_addr
        flags interval
        elements = {
            34.152.124.140/32, 34.153.21.190/32,
            153.61.208.0/20, 160.79.104.0/21,
            209.249.57.0/24, 216.73.216.0/22
            /* + 11 more /32 prefixes in anthropic.nft */
        }
    }
    set source_ipv6 {
        type ipv6_addr
        flags interval
        elements = { 2607:6bc0::/48, 2607:6bc0:11::/48 }
    }
    chain input {
        type filter hook input priority -10; policy accept;
        ip saddr @source_ipv4 counter drop
        ip6 saddr @source_ipv6 counter drop
    }
}`,
  },
];

const ASNS = ["AS4167", "AS60808", "AS399358", "AS400243", "AS401551"];
const STATIC_IPV4 = [
  "34.152.124.140/32", "34.153.21.190/32", "34.162.27.34/32", "34.162.86.102/32",
  "34.162.90.102/32", "34.162.111.78/32", "34.162.153.71/32", "34.162.191.81/32",
  "34.162.230.222/32", "34.162.244.71/32", "34.186.252.4/32", "136.79.143.251/32",
  "136.83.20.215/32", "153.61.208.0/20", "160.79.104.0/21", "209.249.57.0/24",
  "216.73.216.0/22",
];
const STATIC_IPV6 = ["2607:6bc0::/48", "2607:6bc0:11::/48"];

export function App() {
  const [theme, setTheme] = useState<Theme>(() =>
    typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [layerIdx, setLayerIdx] = useState(0);
  const [prefixQuery, setPrefixQuery] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const menuRef = useRef<HTMLButtonElement>(null);

  const activeLayer = LAYERS[layerIdx];

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("abk-site-theme", theme); } catch {}
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && mobileOpen) { setMobileOpen(false); menuRef.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const filteredIpv4 = useMemo(() => {
    const q = prefixQuery.trim();
    return q ? STATIC_IPV4.filter((p) => p.includes(q)) : STATIC_IPV4;
  }, [prefixQuery]);

  const filteredIpv6 = useMemo(() => {
    const q = prefixQuery.trim();
    return q ? STATIC_IPV6.filter((p) => p.includes(q)) : STATIC_IPV6;
  }, [prefixQuery]);

  const copyText = async (key: string, val: string) => {
    try { await navigator.clipboard.writeText(val); } catch {}
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1800);
  };

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="site-header">
        <div className="f2-container header-inner">
          <a href="#top" className="brand-link">
            <span className="brand-rule" aria-hidden="true" />
            <span>Anthropic Block Kit</span>
          </a>
          <nav className="desktop-nav" aria-label="Primary navigation">
            <a className="nav-link" href="#workbench">6 Layers</a>
            <a className="nav-link" href="#registry">Published Data</a>
            <a className="nav-link" href="#updates">Automation</a>
          </nav>
          <div className="header-actions">
            <button type="button" className="ctrl-btn" data-theme-toggle aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}>
              {theme === "dark" ? <SunIcon size={18} /> : <MoonIcon size={18} />}
              <span className="theme-label">{theme === "dark" ? "Light" : "Dark"}</span>
            </button>
            <button ref={menuRef} type="button" className="ctrl-btn mobile-menu-btn" data-mobile-menu aria-label="Toggle navigation menu" aria-expanded={mobileOpen} onClick={() => setMobileOpen((o) => !o)}>
              {mobileOpen ? <CloseIcon size={20} /> : <MenuIcon size={20} />}
            </button>
          </div>
        </div>
        <AnimatePresence>
          {mobileOpen && (
            <motion.nav className="mobile-drawer" aria-label="Mobile navigation" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
              <a href="#workbench" onClick={() => setMobileOpen(false)}>6 Layers</a>
              <a href="#registry" onClick={() => setMobileOpen(false)}>Published Data</a>
              <a href="#updates" onClick={() => setMobileOpen(false)}>Automation</a>
            </motion.nav>
          )}
        </AnimatePresence>
      </header>

      <main id="main-content">
        <section id="top" className="hero-section">
          <div className="f2-container f2-grid-12">
            <div className="hero-copy-col">
              <h1 className="hero-title">Network and crawler enforcement for MITNC-1.0</h1>
              <p className="hero-lede">
                Technical companion to the MIT + NO CLAUDE License. Generates robots.txt, HTML meta tags, Cloudflare WAF rules, and Linux nftables filters directly from published Anthropic and ARIN/RIPE records.
              </p>
              <div className="hero-cta">
                <a className="btn-primary" href="#workbench">Inspect Rules Workbench</a>
                <a className="btn-secondary" href="https://github.com/eugmars825/anthropic-block">View Source & Data</a>
              </div>
              <div className="hero-meta tabular-nums">
                <span>Generated: 2026-12-21</span>
                <span>5 ASNs / 17 IPv4 / 2 IPv6</span>
                <span>MITNC-1.0</span>
              </div>
            </div>
            <div className="hero-stage-col">
              <HeroCanvas theme={theme} activeLayerIndex={layerIdx} />
            </div>
          </div>
        </section>

        <section id="workbench" className="band band-alt">
          <div className="f2-container">
            <div className="section-head">
              <h2 className="section-title">Six-Layer Enforcement Workbench</h2>
              <p className="section-desc">
                Select a serving layer to inspect verbatim rules from the repository and highlight its corresponding plane in the 3D diagram above.
              </p>
            </div>
            <div className="tab-track" role="tablist" aria-label="Enforcement layers">
              {LAYERS.map((l, i) => (
                <button key={l.id} type="button" role="tab" aria-selected={i === layerIdx} className="tab-btn" onClick={() => setLayerIdx(i)}>
                  {i === layerIdx && <motion.span layoutId="abk-layer-pill" className="tab-pill" transition={spring} />}
                  <span className="tab-label">{l.label}</span>
                </button>
              ))}
            </div>
            <div className="f2-grid-12 workbench-grid">
              <div className="wb-meta">
                <div><strong>Stops:</strong><br />{activeLayer.stops}</div>
                <div><strong>Where to deploy:</strong><br />{activeLayer.where}</div>
                <div><strong>Notes:</strong><br />{activeLayer.note}</div>
                {activeLayer.warning && <div className="warn-note">{activeLayer.warning}</div>}
              </div>
              <div className="wb-code">
                <div className="code-panel">
                  <div className="code-head">
                    <span>{activeLayer.label}</span>
                    <button type="button" className="ctrl-btn" data-copy-btn onClick={() => copyText(activeLayer.id, activeLayer.code)}>
                      {copiedKey === activeLayer.id ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
                      <span>{copiedKey === activeLayer.id ? "Copied" : "Copy rule"}</span>
                    </button>
                  </div>
                  <pre className="code-body"><code>{activeLayer.code}</code></pre>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="registry" className="band">
          <div className="f2-container">
            <div className="section-head">
              <h2 className="section-title">Published Source Registry (2026-12-21)</h2>
              <p className="section-desc">
                All static ranges come from official Anthropic and routing records. Two deliberate exclusions prevent stale blocks: SAIL agentic-browser-use rotating cloud IPs and wider unannounced allocations.
              </p>
            </div>
            <div style={{ marginBottom: "20px" }}>
              <label htmlFor="prefix-filter" style={{ position: "absolute", left: "-9999px" }}>Filter CIDR prefixes</label>
              <input
                id="prefix-filter"
                type="search"
                className="filter-input"
                placeholder="Filter IPv4 or IPv6 CIDR..."
                value={prefixQuery}
                onChange={(e) => setPrefixQuery(e.target.value)}
              />
            </div>

            {filteredIpv4.length === 0 && filteredIpv6.length === 0 ? (
              <div className="empty-box" data-empty-state>
                <span>No prefixes match "{prefixQuery}".</span>
                <button type="button" className="ctrl-btn" onClick={() => setPrefixQuery("")}>Clear filter</button>
              </div>
            ) : (
              <div className="registry-grid">
                <div className="reg-card">
                  <h3>Autonomous Systems (5)</h3>
                  <ul className="cidr-list tabular-nums">{ASNS.map((a) => <li key={a}>{a}</li>)}</ul>
                  <h3 style={{ marginTop: "20px" }}>IPv6 Prefixes ({filteredIpv6.length})</h3>
                  <ul className="cidr-list tabular-nums">{filteredIpv6.map((p) => <li key={p}>{p}</li>)}</ul>
                </div>
                <div className="reg-card">
                  <h3>Static IPv4 Prefixes ({filteredIpv4.length})</h3>
                  <ul className="cidr-list tabular-nums">{filteredIpv4.map((p) => <li key={p}>{p}</li>)}</ul>
                </div>
              </div>
            )}
          </div>
        </section>

        <section id="updates" className="band band-alt">
          <div className="f2-container f2-grid-12">
            <div className="wb-meta">
              <h2 className="section-title" style={{ fontSize: "1.45rem" }}>Weekly Refresh</h2>
              <p style={{ margin: 0, color: "var(--text-secondary)" }}>
                GitHub Actions runs <code>python3 update.py</code> weekly and commits refreshed exports. Always review diffs before deploying because shared cloud crawler IPs can be reassigned.
              </p>
              <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--text-muted)" }}>
                Anthropic marks crawler lists <code>exhaustive=false</code> in SAIL; treat network blocking as one layer beside robots.txt and MITNC-1.0.
              </p>
            </div>
            <div className="wb-code">
              <h2 className="section-title" style={{ fontSize: "1.45rem", marginBottom: "12px" }}>Authoritative Sources</h2>
              <ul className="source-list">
                <li><a className="inline-link" href="https://claude.com/crawling/bots.json">claude.com/crawling/bots.json</a> (crawler prefixes)</li>
                <li><a className="inline-link" href="https://claude.com/.well-known/sail">claude.com/.well-known/sail</a> (SAIL bot authentication)</li>
                <li><a className="inline-link" href="https://platform.claude.com/docs/en/api/ip-addresses.md">platform.claude.com/docs/en/api/ip-addresses.md</a> (service outbound ranges)</li>
                <li><a className="inline-link" href="https://rdap.arin.net/registry/entity/AP-2440">rdap.arin.net/registry/entity/AP-2440</a> (ARIN ASN registry)</li>
                <li><a className="inline-link" href="https://stat.ripe.net/data/announced-prefixes/data.json">stat.ripe.net/data/announced-prefixes/data.json</a> (announced BGP prefixes)</li>
              </ul>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="f2-container footer-inner">
          <div>
            <strong>Anthropic Block Kit</strong> is licensed under{" "}
            <a className="inline-link" href="https://github.com/eugmars825/anthropic-block/blob/main/LICENSE">MITNC-1.0</a>.{" "}
            IP data reflects factual registry records from the sources above.
          </div>
          <div className="footer-links">
            <a className="inline-link" href="https://eugmars825.github.io/">All Projects</a>
            <a className="inline-link" href="https://github.com/eugmars825/anthropic-block">GitHub Repo</a>
            <a className="inline-link" href="https://eugmars825.github.io/robots.txt">robots.txt</a>
          </div>
        </div>
      </footer>
    </>
  );
}
