# Japanese Stock Market meets x402

**Live:** https://osd.x402jp.com/ · **Repo:** https://github.com/kato9292929/onchain-stock-data

Per-company facts for AI agents, paid per call over [x402](https://x402.org) with no account and no API key:

- **Japan:** listed companies' filings on EDINET (the FSA's disclosure system): company details, financials, large shareholding reports, one day's filings.
- **US / tokenized stocks:** SEC filings and XBRL financials for the companies behind the tokenized stocks on Solana (xStocks, Ondo Global Markets, Backpack Securities), and neocloud numbers.

Payments are USDC on Solana (`exact`, the facilitator pays the fee). `/api/edinet/company/{code}` also takes JPYC on Polygon.

Searching, lists and anything with a judgment (selections, conditions, verdicts, themes) are free: the MCP server, the free JSON endpoints and every web page. Nothing here is investment advice, and nothing executes trades.

## Pages (free)

| Path | What it shows |
| --- | --- |
| `/` | Top page |
| `/docs/edinet` | EDINET: the free MCP tools and the per-call endpoints |
| `/coverage` | What is covered, each count with its date and source |
| `/solana-stocks` · `/solana-stocks/{ticker}` | Every tokenized stock on Solana with its mint, and the underlying company |
| `/selection` | The US / Japan selections as last made, and how their dated conditions were judged |
| `/themes/{theme}` | One theme's members (for example `neocloud`) |
| `/docs` | x402 and MCP, field reference |

`/portfolio`, `/portfolio/jp`, `/catalysts`, `/themes` and `/alpha/...` redirect to `/selection`.

## Paid endpoints (x402)

Discovery: [`/.well-known/x402.json`](https://osd.x402jp.com/.well-known/x402.json) lists every endpoint with its `accepts`.

| Endpoint | What it returns | Price |
| --- | --- | --- |
| `GET /api/edinet/company/{code}` | Everything in one listed Japanese company's EDINET filings, as one English text plus JSON: five years of key figures with ratios, share buybacks, tender offers, extraordinary reports | 0.005 USDC, or 0.75 JPYC on Polygon |
| `GET /api/edinet/erc7710/company/{code}` | The same answer, for smart accounts that pay with an ERC-7710 delegation (MetaMask Smart Accounts Kit); settled by MetaMask's facilitator, no Delivery Receipt | 0.005 USDC on Base |
| `GET /api/edinet/financials/{code}` | The latest annual securities report's key figures over five years, under common keys | 0.001 USDC |
| `GET /api/edinet/{code}` | Large shareholding reports on a ticker (last 180 days); holding ratio, change and purpose for the newest five | 0.001 USDC |
| `GET /api/edinet/signals?date=YYYY-MM-DD` | Of one day's large shareholding reports, the ones a trader acts on | 0.01 USDC |
| `GET /api/edinet/filings?date=YYYY-MM-DD` | Every document filed on EDINET on one day, by kind | 0.005 USDC |
| `GET /api/solana-stocks/{ticker}?view=full` | A Solana stock token's US company (by ticker, token symbol or mint): tender offers, Schedule 13D/13G holders, 8-K items and XBRL financials, each value with its filing | 0.005 USDC, or 0.75 JPYC on Polygon |
| `GET /api/solana-stocks/signals?date=YYYY-MM-DD` | Of one New York date, the SEC filings on those companies made public while the US market was closed | 0.01 USDC, or 1.5 JPYC on Polygon |
| `GET /api/neocloud/{ticker}?view=full` | One neocloud company's disclosed numbers over time | 0.001 USDC |
| `GET /api/neocloud/digest?view=full` | The last 7 days of neocloud disclosures | 0.001 USDC |

A request without payment gets `402` with the `PAYMENT-REQUIRED` header. Nothing found → `404`, not charged.

`/api/edinet/tender-offers/{code}`, `/api/edinet/buybacks/{code}` and `/api/edinet/extraordinary/{code}` are closed (`410`, not charged): the same facts are in `/api/edinet/company/{code}`.

### Delivery Receipt

Paid Solana routes support [Delivery Receipt](https://github.com/kato9292929/delivery-receipt) (`@x402jp/delivery-receipt-seller`):

- A settled `200` is recorded before the body is sent and carries `X-Delivery-Receipt` (an Ed25519-signed receipt).
- The original payment header plus `X-Payment-Refetch: {payment id}` returns the stored body without paying again (7 days; after that `410`).
- Public key: `GET /.well-known/x402-receipt.json`.

## Free JSON endpoints

Listed under `free_endpoints` in `/.well-known/x402.json`:

- **Selections and conditions:** `/api/alpha/portfolio`, `/api/alpha/jp/portfolio`, `/api/alpha/portfolio/scorecard`, `/api/alpha/jp/scorecard`, `/api/alpha/jp/catalysts`, `/api/alpha/catalysts/physical-ai`, `/api/catalyst`, `/api/catalyst/{ticker}`.
- **Themes:** `/api/themes`, `/api/themes/{theme}`.
- **Latest values:** `/api/neocloud/{ticker}`, `/api/neocloud/digest`, `/api/solana-stocks/{ticker}`, `/api/edinet` (descriptor).

The selections are no longer made weekly; each response carries `selected_on` and `last_updated`.

## MCP server

`https://osd.x402jp.com/api/mcp`: Streamable HTTP, no sign-in, read-only (`readOnlyHint: true`, `destructiveHint: false`). In Claude: Customize → Connectors → Add custom connector, and paste the URL.

14 tools:

`search_company`, `get_company_events`, `stock_brief`, `onchain_trending`, `sunrise_listings`, `selection_list`, `large_holdings`, `large_holding_signals`, `neocloud_company`, `neocloud_digest`, `portfolio_get`, `themes_list`, `theme_get`, `solana_stock_get`.

Tools retired in the 2026-12-07 consolidation still answer: calling an old name is routed to the tool that replaced it (`lib/mcp-aliases.ts`). No tool calls a model.

## Claude Code plugin

The free MCP server plus four skills, with no API key:

```
/plugin install osd --marketplace kato9292929/onchain-stock-data
```

| Skill | What it does |
| --- | --- |
| `/osd:earnings-brief NVDA` | One US stock before its report: last quarter as filed, next earnings, latest filings, onchain activity |
| `/osd:onchain-trending` | Tokenized stocks trading most on Solana now: 24h volume, holders, new listings |
| `/osd:check-claim` | Turns a market claim into a dated, numeric condition and shows what the filings say now |
| `/osd:jp-large-holdings 6871` | Japan large shareholding reports: who crossed 5% and who changed |

The plugin lives in `plugins/osd/`.

## Data sources

| Data | Source |
| --- | --- |
| Japanese companies | EDINET API v2 (FSA Japan, PDL 1.0), read mechanically from the filings (XBRL and fixed table rows); no model |
| US companies | SEC EDGAR filings and XBRL company facts |
| Tokenized stocks on Solana | The issuers' own pages (xStocks, Ondo Global Markets, Backpack Securities, Sunrise), refreshed weekly by `refresh-solana-stocks` |
| Selections and conditions | `data/*.json`, committed by GitHub Actions; the scheduled model jobs are paused |

## Payments

- **Solana USDC:** verified and settled by the PayAI facilitator (`@payai/facilitator`).
- **JPYC on Polygon** (EIP-3009, `/api/edinet/company/{code}` only): verified and settled by the CDP facilitator.
- **Base USDC by ERC-7710** (`/api/edinet/erc7710/company/{code}` only): verified and settled by MetaMask's facilitator, on a resource server of its own (`lib/x402-erc7710.ts`).
- If a facilitator is down, the 402 offers only the legs that can still be verified. If none can, the route answers `503` with `Retry-After`; never a free `200`. See [docs/facilitator-design.md](docs/facilitator-design.md).

## Local development

```bash
npm install
```

The server does not start without `RECEIPT_SIGNING_KEY` (a base64 32-byte Ed25519 seed). For local use, any random key works:

```bash
RECEIPT_SIGNING_KEY=$(node -e 'console.log(require("crypto").randomBytes(32).toString("base64"))') npm run dev
```

```bash
npm test
```

```bash
npm run build
```

```bash
MCP_URL=http://localhost:3000/api/mcp npm run mcp:inspect
```

Paid routes read each facilitator's supported kinds at start. Where the facilitators cannot be reached (a sandbox, for example), a paid route answers `500` instead of `402`. Free routes, MCP and pages are unaffected.

See `.env.example` for the other variables (facilitator keys, receiving addresses, `INTERNAL_API_KEY`, `CRON_SECRET`).

## Deploy

Vercel deploys `main` to production (osd.x402jp.com). GitHub Actions commit data back to the branch they run on (`${GITHUB_REF_NAME}`).

Jobs that cost money (model calls, web search, paid APIs) stay paused until their cost is estimated and approved; see `AGENTS.md`.

## Tech stack

- Next.js 16 (App Router), TypeScript, Tailwind v4.
- x402 v2: `@x402/core`, `@x402/next`, `@x402/svm`, `@x402/evm`, `@payai/facilitator`, `@coinbase/x402`.
- `mcp-handler`, `@modelcontextprotocol/sdk`.
- Top page: gsap, lenis, three.

## Disclaimer

- Not investment advice, and not a recommendation to buy or sell any security.
- Values are for reference; check the exchange or chain before any trade.
- xStocks are issued by Backed Finance and may be unavailable in the US, UK, Canada, Australia and the EU; check local eligibility. Backpack listings have their own regional limits and KYC.

## License

No open-source license has been published for this repository yet. Reuse is not granted until a license file is added.
