// Fetches the site's pages in a browser and lists any Japanese text outside the places where it belongs: the PDL1.0
// attribution ([data-attribution]), the Japanese legal text ([data-ja-legal]) and API response samples ([data-sample],
// where values from Japanese filings stay as written). Usage: node scripts/check-english-pages.mjs http://localhost:3000
const { chromium } = require("playwright");
const base = process.argv[2] ?? "http://localhost:3000";
const PAGES = ["/", "/edinet", "/docs/edinet", "/x402", "/docs", "/coverage", "/terms", "/privacy", "/legal"];
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  let bad = 0;
  for (const p of PAGES) {
    const res = await page.goto(base + p, { waitUntil: "networkidle" });
    if (!res || res.status() !== 200) {
      console.log(`${p}: HTTP ${res ? res.status() : "no response"} — not checked`);
      bad++;
      continue;
    }
    const hits = await page.evaluate(() => {
      const skip = (el) => el.closest("[data-attribution],[data-ja-legal],[data-sample],script,style");
      const out = [];
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        if (/[぀-ヿ㐀-鿿＀-￯]/.test(t.textContent) && !skip(t.parentElement)) out.push(t.textContent.trim().slice(0, 80));
      }
      return out;
    });
    console.log(`${p}: ${hits.length ? hits.length + " Japanese text node(s)" : "English only"}`);
    for (const h of hits) console.log("   ", h);
    bad += hits.length;
  }
  await browser.close();
  process.exit(bad ? 1 : 0);
})();
