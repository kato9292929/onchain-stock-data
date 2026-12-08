"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import "./phosphor.css";
import { MEDIA } from "./media";

export interface LandingFacts {
  edinetListed: string;
  edinetAsOf: string | null;
  solanaStocks: string;
  solanaAsOf: string | null;
  companyUsdc: string;
  companyJpyc: string;
  notAdvice: string;
}

const Right = () => (
  <svg className="ph-ico" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 8h11M9 4l4 4-4 4" />
  </svg>
);
const Down = () => (
  <svg className="ph-ico" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 2v11M4 9l4 4 4-4" />
  </svg>
);

/** The site's pages, EDINET first: the fixed bar at the bottom (two rows) and the footer. */
const SITE_LINKS = [
  { href: "/edinet", label: "/ EDINET402" },
  { href: "/x402", label: "/ X402" },
  { href: "/coverage", label: "/ COVERAGE" },
  { href: "/solana-stocks", label: "/ SOLANA STOCKS" },
  { href: "/selection", label: "/ SELECTION" },
  { href: "/docs", label: "/ DOCS" },
  { href: "/.well-known/x402.json", label: "/ X402.JSON" },
  { href: "https://github.com/kato9292929/onchain-stock-data", label: "/ GITHUB" },
];

/** The footer's legal and contact links (the same as every other page's footer). */
const LEGAL_LINKS = [
  { href: "/terms", label: "/ TERMS" },
  { href: "/privacy", label: "/ PRIVACY" },
  { href: "/legal", label: "/ COMMERCIAL DISCLOSURE" },
  { href: "mailto:hello@x402jp.com", label: "/ CONTACT" },
];

const SOURCES = ["EDINET", "SEC EDGAR", "TDNET", "XSTOCKS", "ONDO", "BACKPACK", "SUNRISE", "JUPITER"];

export function Landing({ facts }: { facts: LandingFacts }) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let dead = false;
    import("./runtime").then(({ start }) => {
      if (dead || !root.current) return;
      stop = start(root.current);
    });
    return () => {
      dead = true;
      stop?.();
    };
  }, []);

  // Each panel says what it is, not how many: no counts or prices in the big words.
  const panels = [
    {
      n: "01",
      word: ["EDINET", "via x402"],
      copy: ["JAPANESE COMPANIES' FILINGS ON EDINET,", "READ PER CALL OVER X402."],
      link: { href: "/docs/edinet", label: "EDINET" },
    },
    {
      n: "02",
      word: ["Solana", "stocks", "via x402"],
      copy: ["TOKENIZED STOCKS ON SOLANA:", "XSTOCKS, ONDO, BACKPACK, SUNRISE."],
      link: { href: "/solana-stocks", label: "SOLANA STOCKS" },
    },
    {
      n: "03",
      word: ["Pay in", "JPYC/USDC"],
      copy: ["ONE COMPANY, ONE CALL.", "NO ACCOUNT, NO KEY (X402)."],
      link: { href: "/docs", label: "HOW TO PAY" },
    },
    {
      n: "04",
      word: ["MCP", "for agents"],
      copy: ["SEARCH AND LISTS ARE FREE,", "OVER MCP AND PLAIN JSON."],
      link: { href: "/coverage", label: "COVERAGE" },
    },
  ];

  return (
    <div className="ph" ref={root}>
      {/* Loader */}
      <div className="ph-loader" data-loader>
        <div className="ph-loader-box" data-loader-box>
          <div className="ph-loader-row">
            <span className="ph-loader-name">&gt; LOADING_</span>
            <span className="ph-loader-pct" data-loader-pct>
              0%
            </span>
          </div>
          <div className="ph-loader-bar">
            {Array.from({ length: 25 }, (_, i) => (
              <i key={i} data-loader-seg />
            ))}
          </div>
          <div className="ph-loader-word" data-loader-word>
            BOOTING ...
          </div>
        </div>
      </div>

      {/* Fixed chrome */}
      <header className="ph-nav">
        <div className="ph-nav-left">
          <span className="ph-powered ph-nocase" data-split data-stagger="0.0125">
            EDINET402 α ·
            <br />
            PAY IN JPYC / USDC
          </span>
        </div>
        <a href="#offer" className="ph-explore" data-anchor="explore" data-hover-scramble>
          <span className="ph-explore-word" data-split data-stagger="0.03">
            EXPLORE
          </span>{" "}
          <Right />
        </a>
      </header>

      <nav className="ph-pill" aria-label="Site">
        {[SITE_LINKS.slice(0, 4), SITE_LINKS.slice(4)].map((row, i) => (
          <div className="ph-pill-row" key={i}>
            {row.map((l) => (
              <a key={l.href} href={l.href} className={l.href === "/edinet" ? "on" : undefined}>
                {l.label}
              </a>
            ))}
          </div>
        ))}
      </nav>

      <div className="ph-bubble" data-bubble aria-hidden="true">
        <i />
        <span data-bubble-text>CLICK TO ENTER</span>
      </div>

      {/* Section 1: hero */}
      <div className="ph-hero" data-hero id="top">
        <div className="ph-hero-loop" data-loop>
          <video data-loop-video muted loop playsInline autoPlay preload="auto" poster={MEDIA.heroPoster} src={MEDIA.heroLoop} />
          <div className="ph-grain" />
        </div>
        <div className="ph-boot" data-boot aria-hidden="true" />
        <button type="button" className="ph-click" data-click data-cursor-bubble-text="CLICK TO ENTER" aria-label="Enter" />
        <div className="ph-dive" data-dive>
          <video data-dive-video muted playsInline preload="auto" src={MEDIA.dive} />
          <video data-return-video muted playsInline preload="auto" src={MEDIA.ret} />
          <div className="ph-shade" data-shade />
        </div>
        <button type="button" className="ph-skip" data-skip data-hover-scramble>
          <span data-split data-stagger="0.03">
            SKIP INTRO
          </span>{" "}
          <Right />
        </button>
        <div className="ph-hairline" data-hairline />
      </div>

      {/* Section 2: CRT stage */}
      <div className="ph-stage-wrap">
        <div className="ph-stage" data-stage>
          <div className="ph-crt-bg" style={{ backgroundImage: `url("${MEDIA.crt}")` }} />
          <div className="ph-flicker" />
          <div className="ph-scene" data-scene>
            <canvas data-scene-canvas data-listed={facts.edinetListed} />
          </div>
          <div className="ph-track" data-track />
        </div>
        <div className="ph-stage-scroll">
          <div className="ph-spacer" />
          <div className="ph-how" id="offer" data-how>
            {panels.map((p, i) => (
              <div className="ph-step" key={p.n} data-step>
                <section className="ph-panel" data-panel={i}>
                  <div className="ph-panel-kicker" data-split data-stagger="0.0125">
                    / WHAT&apos;S IN IT
                  </div>
                  <div className="ph-panel-rule">
                    <span className="ph-slashes" aria-hidden="true">
                      {[0, 1, 2, 3].map((k) => (
                        <i key={k} className={k <= i ? "on" : ""} />
                      ))}
                    </span>
                  </div>
                  <button type="button" className="ph-scroll-down" data-next={i}>
                    SCROLL DOWN <Down />
                  </button>
                  <div className="ph-panel-rule2" />
                  <div className="ph-panel-grid">
                    <div className="ph-panel-num">{p.n}</div>
                    <div>
                      <div className="ph-word ph-nocase" data-rise>
                        {p.word.map((w) => (
                          <span key={w}>{w}</span>
                        ))}
                      </div>
                      <p className="ph-copy" data-split data-stagger="0.0125">
                        {p.copy[0]}
                        <br />
                        {p.copy[1]}
                      </p>
                      <Link href={p.link.href} className="ph-panel-link" data-hover-scramble>
                        <span data-split data-stagger="0.02">
                          {p.link.label}
                        </span>{" "}
                        <Right />
                      </Link>
                    </div>
                  </div>
                </section>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Section 3: sources */}
      <section className="ph-credits" id="credits" data-credits>
        <h2 className="ph-credits-h" data-rise data-credits-h>
          SOURCE CREDITS
        </h2>
        <div className="ph-marquee" data-marquee>
          <div className="ph-marquee-strip" data-marquee-strip>
            <div className="ph-marquee-inner" data-marquee-inner>
              {SOURCES.map((s) => (
                <span key={s} className="ph-marquee-item">
                  {s} <b>/</b>
                </span>
              ))}
            </div>
          </div>
        </div>
        <footer className="ph-foot">
          <nav>
            {[...SITE_LINKS, ...LEGAL_LINKS].map((l) => (
              <a key={l.href} href={l.href}>
                {l.label}
              </a>
            ))}
          </nav>
          <p>{facts.notAdvice}</p>
          <p>
            xStocks are issued by Backed Finance and may be unavailable in the US, UK, Canada, Australia and the EU — check
            local eligibility. Prices and holder figures are indicative.
          </p>
        </footer>
      </section>
    </div>
  );
}
