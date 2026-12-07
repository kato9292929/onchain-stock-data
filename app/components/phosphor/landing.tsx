"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import "flickity/css/flickity.css";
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

const SOURCES = ["EDINET", "SEC EDGAR", "TDNET", "XSTOCKS", "ONDO", "BACKPACK", "SUNRISE", "JUPITER"];

/** Poster tiles of the sheet: [x%, y%] background positions. */
const TILE = {
  forest: "3.40% 3.51%",
  riders: "96.69% 3.51%",
  signal: "3.40% 94.03%",
  island: "96.69% 94.03%",
} as const;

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

  const panels = [
    {
      n: "01",
      word: facts.edinetListed,
      copy: ["LISTED COMPANIES ON EDINET,", `EVERY FILING FROM THE SOURCE.${facts.edinetAsOf ? ` AS OF ${facts.edinetAsOf}.` : ""}`],
      link: { href: "/docs/edinet", label: "EDINET DATA" },
    },
    {
      n: "02",
      word: facts.solanaStocks,
      copy: ["TOKENIZED STOCKS ON SOLANA:", "XSTOCKS, ONDO, BACKPACK, SUNRISE."],
      link: { href: "/solana-stocks", label: "SOLANA STOCKS" },
    },
    {
      n: "03",
      word: facts.companyUsdc,
      copy: ["USDC FOR ONE COMPANY, ONE CALL.", `NO ACCOUNT, NO KEY (X402). OR ${facts.companyJpyc} JPYC.`],
      link: { href: "/docs", label: "HOW TO PAY" },
    },
    {
      n: "04",
      word: "MCP",
      copy: ["SEARCH AND LISTS ARE FREE,", "OVER MCP AND PLAIN JSON."],
      link: { href: "/coverage", label: "COVERAGE" },
    },
  ];

  const posters = [
    { title: "EDINET", meta: `${facts.edinetListed} COMPANIES`, tile: TILE.riders, href: "/docs/edinet" },
    { title: "SOLANA STOCKS", meta: `${facts.solanaStocks} STOCKS`, tile: TILE.forest, href: "/solana-stocks" },
    { title: "COVERAGE", meta: "EVERY COUNT, DATED", tile: TILE.signal, href: "/coverage" },
    { title: "SELECTION", meta: "FREE", tile: TILE.island, href: "/selection" },
    { title: "NEOCLOUD", meta: "THEME", tile: TILE.riders, href: "/themes/neocloud" },
    { title: "DOCS", meta: "X402 + MCP", tile: TILE.forest, href: "/docs" },
  ];

  return (
    <div className="ph" ref={root}>
      {/* Loader */}
      <div className="ph-loader" data-loader>
        <div className="ph-loader-box" data-loader-box>
          <div className="ph-loader-row">
            <span className="ph-loader-name">JP × X402</span>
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
          <a href="#top" className="ph-logo" data-split data-stagger="0.04" data-anchor="top" data-hover-scramble>
            JP × X402
          </a>
          <span className="ph-powered ph-nocase" data-split data-stagger="0.0125">
            EDINET402 α ·
            <br />
            PAY IN JPYC / USDC
          </span>
        </div>
        <div className="ph-menu" data-menu>
          <button type="button" className="ph-menu-tab" data-menu-tab aria-expanded="false">
            <span className="ph-burger" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span data-split data-stagger="0.04">
              MENU
            </span>
          </button>
          <div className="ph-menu-drop" data-menu-drop>
            <a href="#top" data-anchor="top" data-menu-row>
              <span>/ HOME</span>
              <span>00</span>
            </a>
            <a href="#offer" data-anchor="offer" data-menu-row>
              <span>/ WHAT&apos;S IN IT</span>
              <span>01</span>
            </a>
            <a href="#credits" data-anchor="credits" data-menu-row>
              <span>/ SOURCE CREDITS</span>
              <span>02</span>
            </a>
            <Link href="/coverage" data-menu-row>
              <span>/ COVERAGE</span>
              <span>03</span>
            </Link>
            <Link href="/solana-stocks" data-menu-row>
              <span>/ SOLANA STOCKS</span>
              <span>04</span>
            </Link>
            <Link href="/selection" data-menu-row>
              <span>/ SELECTION</span>
              <span>05</span>
            </Link>
            <Link href="/docs" data-menu-row>
              <span>/ DOCS</span>
              <span>06</span>
            </Link>
            <a href="https://agentpay.x402jp.com/" target="_blank" rel="noreferrer" data-menu-row>
              <span>/ BUY WITH AGENTPAY402</span>
              <span>↗</span>
            </a>
          </div>
        </div>
        <a href="#offer" className="ph-explore" data-anchor="explore" data-hover-scramble>
          <span className="ph-explore-word" data-split data-stagger="0.03">
            EXPLORE
          </span>{" "}
          <Right />
        </a>
      </header>

      <div className="ph-pill">
        <span className="ph-pill-label" data-split data-stagger="0.0125">
          FOR AGENTS:
        </span>
        <a href="https://github.com/kato9292929/onchain-stock-data" aria-label="GitHub" target="_blank" rel="noreferrer">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path
              fill="currentColor"
              d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.03 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0Z"
            />
          </svg>
        </a>
        <Link href="/docs" aria-label="Docs (x402 and MCP)">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path fill="none" stroke="currentColor" strokeWidth="1.4" d="M3 1.5h7l3 3v10H3zM10 1.5v3h3M5.5 8h5M5.5 11h5" />
          </svg>
        </Link>
        <Link href="/coverage" aria-label="Coverage">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path fill="none" stroke="currentColor" strokeWidth="1.4" d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" />
          </svg>
        </Link>
      </div>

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
        <h1 className="ph-headline">
          <span className="ph-line" data-line="1">
            <span className="holo" data-rise>
              Japanese Stock Market
            </span>
          </span>
          <span className="ph-line" data-line="2">
            <span className="holo" data-rise>
              meets x402
            </span>
          </span>
          <span className="ph-line ph-via" data-line="3">
            <span data-split data-stagger="0.03">
              AI agent × Onchain × JPYC / USDC
            </span>
          </span>
        </h1>
        <p className="ph-corner ph-nocase" data-corner data-split data-stagger="0.0125">
          {facts.edinetListed} LISTED COMPANIES IN JAPAN.
          <br />
          α: PAYMENTS VERIFIED
          <br />
          TICKER BY TICKER.
        </p>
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
          <div className="ph-about" data-about>
            <p data-split data-stagger="0.015" data-about-text>
              <span className="ph-hl holo" data-rise>JAPANESE STOCK MARKET MEETS X402</span> <Right /> AI AGENT × ONCHAIN.
            </p>
          </div>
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
                      <div className="ph-word holo" data-rise>
                        {p.word}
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
        <h2 className="ph-credits-h holo" data-rise data-credits-h>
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
        <div className="ph-carousel flickity-carousel" data-carousel data-cursor-bubble-text="DRAG">
          {posters.map((p) => (
            <div className="ph-cell" key={p.title} data-cell>
              <div className="ph-card">
                <Link href={p.href} className="ph-poster" style={{ backgroundImage: `url("${MEDIA.posters}")`, backgroundPosition: p.tile }} aria-label={p.title} data-poster />
                <div className="ph-meta">
                  <span>{p.title} →</span>
                  <span>{p.meta}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
        <footer className="ph-foot">
          <nav>
            <Link href="/coverage">/ COVERAGE</Link>
            <Link href="/solana-stocks">/ SOLANA STOCKS</Link>
            <Link href="/selection">/ SELECTION</Link>
            <Link href="/docs/edinet">/ EDINET</Link>
            <Link href="/docs">/ DOCS</Link>
            <a href="/.well-known/x402.json">/ X402.JSON</a>
            <a href="https://github.com/kato9292929/onchain-stock-data">/ GITHUB</a>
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
