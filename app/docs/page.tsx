import Link from "next/link";
import { PER_CALL_PRICE, PER_CALL_PRICE_JPYC, PUBLIC_BASE_URL, PAID_ROUTES } from "@/lib/x402";
import { offeredSats } from "@/lib/l402";

export const metadata = { title: "API fields — Onchain Stock Data" };

/**
 * Field reference for the API. Responses carry data only; what a field means,
 * where it comes from and how it is computed is written here (and in
 * /.well-known/x402.json), not repeated inside every response.
 */

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="font-outfit text-xl font-semibold text-[#0a1b33]">{title}</h2>
      {children}
    </section>
  );
}

function Fields({ rows }: { rows: Array<[string, string]> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]">
        <tbody className="divide-y divide-slate-100">
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td className="whitespace-nowrap py-2 pr-4 align-top font-mono text-[12px] text-slate-800">{k}</td>
              <td className="py-2 text-slate-600">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function DocsPage() {
  return (
    <div className="font-inter space-y-8">
      <header className="space-y-2">
        <h1 className="font-outfit text-3xl font-semibold text-[#0a1b33] sm:text-4xl">API fields</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-slate-500">
          What each field in the responses means and where it comes from. Responses carry data only; nothing here is
          investment advice. What is covered, with each count&apos;s date and source:{" "}
          <Link href="/coverage" className="text-sky-700 hover:underline">
            /coverage
          </Link>
          . Japanese companies (EDINET):{" "}
          <Link href="/docs/edinet" className="text-sky-700 hover:underline">
            /docs/edinet
          </Link>
          .
        </p>
      </header>

      <Section id="free-and-paid" title="Free (MCP) and paid (per call)">
        <Fields
          rows={[
            ["free", `Searching, lists and anything with a judgment — the weekly selection (no longer run), conditions and verdicts, hit rates, themes. The MCP server ${PUBLIC_BASE_URL}/api/mcp (no account, no key) and the JSON endpoints /api/alpha/portfolio, /api/alpha/jp/portfolio, /api/alpha/portfolio/scorecard, /api/alpha/jp/scorecard, /api/alpha/jp/catalysts, /api/catalyst/{ticker}, /api/themes, /api/themes/{theme} (?view=full too), /api/solana-stocks/{ticker}, /api/neocloud/{ticker}, /api/neocloud/digest. Each Selection answer carries last_updated and notice (not investment advice).`],
            ["paid", `Per-company facts, per call over x402: /api/edinet/company/{code}, /api/edinet/financials/{code}, /api/edinet/{code}, /api/edinet/signals?date=, /api/edinet/filings?date=, /api/neocloud/{ticker}?view=full, /api/neocloud/digest?view=full, /api/solana-stocks/{ticker}?view=full, /api/solana-stocks/signals?date=. No paid answer carries a condition, verdict or signal. Listed with prices at /.well-known/x402.json.`],
            ["closed", "POST /api/alpha/catalyst/submit and GET /api/alpha/catalyst/{id}/score: 410 since 2026-12-07, nothing charged."],
          ]}
        />
      </Section>

      <Section id="payment" title="Payment">
        <Fields
          rows={[
            ["price", `x402 exact. Every paid endpoint takes USDC on Solana (settled by PayAI), USDC on Base, USDC on Polygon, and JPYC on Polygon at 1 USDC = 150 JPYC (the three EVM ones EIP-3009, settled by CDP), and bitcoin over Lightning (L402). The 402 lists Solana USDC first, then JPYC, Base USDC and Polygon USDC, and names the URL requested.`],
            ...PAID_ROUTES.map((r): [string, string] => [`GET ${r.path}`, `${r.usdc} USDC (Solana, Base or Polygon) · ${r.jpyc} JPYC (Polygon)${offeredSats(r.l402) != null ? ` · ${offeredSats(r.l402)} sats (Lightning)` : ""}`]),
            ["settlement", "The body is sent as soon as the facilitator's /settle succeeds. Afterwards the settlement transaction is checked on chain with our own RPC (Solana getTransaction, or the Base / Polygon transaction receipt: succeeded, the exact amount of USDC or JPYC into our payTo). A failed or unmatched check is marked on the delivery record and logged; a wallet whose payment did not match is refused with 402 from then on."],
            ["settle failed", "When the facilitator's /settle fails, the chain is read for this payment before answering: on chain in full → the body is delivered; not on chain and it can no longer get there (authorization expired or cancelled, Solana blockhash expired) → 503 payment_unavailable, nothing charged; not known yet → 503 payment_checking: do not pay again, the body is kept and the refetch above (with the payment_id it names) returns it once the payment lands, or 410 payment_not_completed if it never can. A payment header presented a second time, on any URL, is 409 payment_in_use before verify: one payment pays for one request."],
            ["not charged", "A request that fails before delivery (bad input 400, unknown 404, upstream 5xx) is not settled."],
            ["refetch", "X-Payment-Refetch: <payment_id> (Solana: the transaction signature; Base / Polygon: the EIP-3009 nonce) returns the recorded body of that payment for the same URL (8 days), to the wallet that paid only. Sign the message \"OSD refetch\\nresource: <the full URL>\\npayment: <payment_id>\\ntime: <unix seconds>\" with that wallet (EVM: EIP-191 personal_sign; Solana: ed25519 signMessage) and send X-Refetch-Signature: <unix seconds>.<signature> (EVM 0x hex; Solana base58 or base64). The time must be within 5 minutes. The payment header alone is not accepted (it is public on chain once settled): 401. Another URL, or no record, is 404. Lightning: send the same L402 credential again (7 days)."],
            ["receipt", "X-Delivery-Receipt: a signed receipt of the exact body (/.well-known/x402-receipt.json). Paid responses are Cache-Control: no-store, private."],
          ]}
        />
      </Section>

      <Section id="neocloud" title="Neocloud">
        <Fields
          rows={[
            ["GET /api/neocloud/{ticker}", "Free. One of the 23 neocloud companies (neocloud-us 18, neocloud-jp 5): next_earnings and latest — the latest row per item, null where nothing is disclosed — plus metric_rows and full (the per-call URL)."],
            [`GET /api/neocloud/{ticker}?view=full`, `Paid, ${PER_CALL_PRICE.usdc} USDC, ${PER_CALL_PRICE_JPYC} JPYC or ${offeredSats("neocloud") ?? "–"} sats. latest, series (every row, item order, oldest first), documents (the URLs the rows come from) and filings. No conditions or verdicts (free in /api/catalyst/{ticker}).`],
            ["GET /api/neocloud/digest", "Free. window (the last 7 days, today included) and the companies with a filing or a newly recorded number in it: filings, forms, new_metrics, latest_disclosed_at."],
            [`GET /api/neocloud/digest?view=full`, `Paid, ${PER_CALL_PRICE.usdc} USDC, ${PER_CALL_PRICE_JPYC} JPYC or ${offeredSats("neocloud_digest") ?? "–"} sats. Per company: filings (form, title, filed_at, url), summaries (claims recorded from the filings, with their basis and source) and metric_changes (each new row with previous and change).`],
            ["item", "contracted_power_mw (contracted power capacity), energized_mw (energized / billing capacity), backlog_usd (backlog or RPO), revenue_guidance, capex_guidance, financing (notes, loans, equity), key_contracts (customer, value, term, MW)."],
            ["value / unit", "The number as the document states it. MW for the two power items; otherwise the full amount in USD or JPY. null means the document was read and does not state it. No estimates."],
            ["low / high / period", "Guidance given as a range, and the period it covers (e.g. FY2026, Q4 2026)."],
            ["as_of / published_at", "as_of: the date the number is as of (quarter end, announcement date). published_at: the filing or release date of source_url."],
            ["detail", "financing: instrument, rate, maturity, lender. key_contracts: counterparty (undisclosed when unnamed), term, mw."],
            ["power / power_totals", "On /api/themes/neocloud-us and neocloud-jp: each member's latest contracted_power_mw and energized_mw, and their sum over the members that disclosed one (with how many did)."],
            ["source", "US listed: SEC EDGAR (10-Q, 10-K, 8-K and its Ex.99, 6-K, 20-F, 40-F). JP: TDnet (earnings summaries and presentation materials). Unlisted: the company's own announcements."],
          ]}
        />
        <p className="text-[12px] text-slate-500">
          Example: <code>{`${PUBLIC_BASE_URL}/api/neocloud/CRWV`}</code>. A ticker outside the 23 is 404 before any payment
          is asked for; the 402 names the URL requested.
        </p>
      </Section>

      <Section id="endpoints" title="Per-company endpoints">
        <Fields
          rows={[
            ["GET /api/solana-stocks/{ticker}", "Free. {ticker} is the US ticker (AAPL), a token symbol (AAPLx, AAPLon) or a Solana mint; all give the same company. resolved (input, matched_by: ticker / token_symbol / solana_mint, ticker, cik, token), tokens and mints, next_earnings, condition_count, result_counts, latest_verdict."],
            ["GET /api/solana-stocks/{ticker}?view=full", "Paid. The underlying US company's SEC disclosures, read from the filings as filed (no model). tender_offers: one card per offer from SC TO-T / SC TO-I / SC 14D9 and their amendments — offeror, subject, price (and changes), period_history (initial expiration and each extension), subject_position (the 14D-9 recommendation), result (shares tendered, percent, accepted for payment), status, filings. large_holdings: Schedule 13D / 13G from the XML (since 2024-12-18) — reporting persons, percent_of_class, shares, change from the previous filing, 13D Item 4 purpose as written. current_reports: 8-Ks with item numbers and names. financials: XBRL as before. Every value carries form, accession, accepted_at (New York time) and url. Unknown input or nothing filed → 404; SEC unreachable → 502; neither charged."],
            ["GET /api/solana-stocks/signals?date=YYYY-MM-DD", "Paid. For one New York date (2026–2027), the filings on companies with a Solana stock token that EDGAR made public while the regular session (9:30–16:00 ET, 13:00 on half days; NYSE holidays and weekends closed) was shut: a new Schedule 13D, a 13D/A up 2 points or more, every tender-offer filing, and 8-Ks with items 1.01, 1.02, 1.03, 2.01, 2.02, 2.06, 3.01, 4.02, 5.01 or 5.02. published_at is the EDGAR acceptance time, or 06:00 ET on the filing date when EDGAR dated it the next business day (accepted after 17:30). Each signal has its solana_tokens (symbol, mint), published_at, market state and next_regular_open. A date with none → 200 empty, free; bad date → 400; still building → 503; none charged."],
            ["GET /api/catalyst/{ticker}?view=free", "Free. Any company with a condition (US / JP Weekly, sector themes, neocloud, Physical AI): identity, next_earnings, counts, latest_verdict."],
            ["GET /api/catalyst/{ticker}", "Free (since 2026-12-07). Adds conditions, financials, signals. Both views carry themes (the theme ids the company belongs to), last_updated and notice."],
            ["GET /api/themes", "Free. themes (those with active catalysts first) and, apart, selections (weekly): id, kind, title, member_count, active_catalysts, events_next_14_days, latest_article."],
            ["GET /api/themes/{theme}", "Free. lineage (editions, latest marked) and members: ticker, company, listed, group, source_article, next_earnings, next_event_date, active_catalysts, solana_token."],
            [`GET /api/themes/{theme}?view=full`, `Free (since 2026-12-07). Per member: current_catalyst, latest_verdict, status_counts, conditions (full rows with status), solana_tokens (issuer, symbol, mint).`],
          ]}
        />
        <p className="text-[12px] text-slate-500">
          Example: <code>{`${PUBLIC_BASE_URL}/api/catalyst/6920?view=free`}</code>. An unknown ticker is 404 before any
          payment is asked for.
        </p>
      </Section>

      <Section id="themes" title="Themes">
        <Fields
          rows={[
            ["id", "A sector × market: neocloud-us, neocloud-jp, physical-ai-semis-us, physical-ai-robotics-us, physical-ai-models-us, physical-ai-jp, semiconductor-supply-chain-jp, datacenter-power-jp, space-geospatial-jp, infrastructure-resilience-jp, healthcare-jp, edge-ai-field-dx-jp, financials-jp, mobility-auto-parts-jp, food-staples-jp. weekly-us and weekly-jp are the week's selection and are listed apart (selections)."],
            ["members", "The latest article edition's list (lineage marks it latest), with the article's sub-grouping in group; plus any company a catalyst was later added to under the theme, and Weekly picks in their sector. A company with no active catalyst is still listed. source_article is where the company was picked from (e.g. the IR fair exhibitor map), not a theme."],
            ["next_event_date", "The nearer of a confirmed earnings date and the current catalyst's target date, on or after today."],
            ["current_catalyst", "The nearest active catalyst, as a full row; null when the company has none."],
            ["success_conditions", "On rows written since 2026-11-05: metric, operator (> >= < <=), threshold {value, unit} and source_doc — the document it is judged against. A disclosure that has to happen is {value: 1, unit: \"event\"}."],
            ["updates", "New catalysts are added weekly through the chat operation (theme_catalysts) and appear the same day; existing ones are never rewritten. A newer edition's condition replaces an older one by status, not by deletion."],
          ]}
        />
      </Section>

      <Section id="next-earnings" title="next_earnings">
        <p className="text-[13px] text-slate-600">
          The next earnings date, only as a primary source states it. A date estimated by a model is never returned.
          Checked by <code>npm run check:earnings-dates</code> (weekly, no API key) into data/earnings-dates.json.
        </p>
        <Fields
          rows={[
            ["date", "YYYY-MM-DD, or null when status is not confirmed."],
            ["status: confirmed", "A future date read off a primary source; source_url is that source."],
            ["status: not_announced", "JP: the JPX earnings announcement schedule lists were read and carry no future date for the code — the company has not notified one yet."],
            ["status: unverified", "No primary source could be checked (US companies without an announcement on record, or the JPX fetch failed). Counted as a failed fetch."],
            ["source_url", "JP: the JPX schedule workbook (https://www.jpx.co.jp/listing/event-schedules/financial-announcement/). US: the company's IR / press-release page the date was read from."],
            ["checked_at", "When the source was read."],
          ]}
        />
      </Section>

      <Section id="conditions" title="conditions[] and latest_verdict">
        <p className="text-[13px] text-slate-600">
          One row per dated condition this site set on the company. Every row carries the question, the ticker, the
          target date, the result and the evidence URL; rows are never reduced to an id.
        </p>
        <Fields
          rows={[
            ["id", "Stable, readable row id: us-weekly-{week}-{ticker}, jp-weekly-{week}-{ticker}, physical-ai-{n}, neocloud-us-{n}, jp-sector-{ticker}."],
            ["ticker / company", "The company the condition is about."],
            ["population", "US Weekly Selection, JP Weekly Selection, Physical AI series, Neocloud US, Neocloud Japan, JP Sector Research, Submitted catalyst. Hit-rates are reported per population."],
            ["week_of", "Weekly rows: the Monday of the selection week."],
            ["question", "The condition being judged — what has to be disclosed for a hit."],
            ["fail_direction", "What a miss would look like, as written with the condition. Not judged on its own."],
            ["target_date", "The date the condition is judged on. When the company's own date was checked, that date (target_date_source_url is the IR page); otherwise the date written with the condition. Judging waits until 7 days after it."],
            ["result", "hit / partial / miss / na (the date passed and nothing could be judged) / pending / excluded (left the population before its date, e.g. delisted)."],
            ["status", "active (target date ahead, current edition) / judged (a verdict was given) / superseded (a newer edition replaced it — superseded_by is the replacement — or dropped the company) / expired (date passed, no verdict yet)."],
            ["source_article", "The article the condition, or its scoring, was published in."],
            ["themes", "Theme ids the company belongs to; Weekly rows carry the sector theme of the pick (e.g. semiconductor-supply-chain-jp)."],
            ["judged_at", "When the result was given."],
            ["evidence_url", "The disclosure the result was judged against (first of evidence_urls)."],
            ["reasoning (full view)", "What was observed against the question."],
            ["evaluator (full view)", "Who judged: the model name, or the chat operation."],
            ["verdict_history (full view)", "Earlier results and why they were corrected. A result is never overwritten in place."],
          ]}
        />
      </Section>

      <Section id="financials" title="financials">
        <p className="text-[13px] text-slate-600">
          The latest disclosed figures, extracted mechanically from the filing by <code>npm run fetch:financials</code>{" "}
          (no API key, no model). A value the filing does not tag is null; nothing is derived or estimated.
        </p>
        <Fields
          rows={[
            ["US source", "SEC EDGAR XBRL companyfacts. latest_quarter (a ~90-day period) and latest_annual (~365 days): revenue, operating_income, net_income, eps_diluted."],
            ["US value fields", "value, unit, period_start, period_end, concept (us-gaap tag), form (10-Q / 10-K), filed, source_url (the filing on EDGAR)."],
            ["JP source", "TDnet earnings summary (kessan tanshin) XBRL (Summary). latest: revenue (net sales), operating_income, ordinary_income (Japanese GAAP only), net_income (attributable to owners of the parent)."],
            ["JP period", "Q1_YTD / Q2_YTD / Q3_YTD are cumulative from the start of the fiscal year, as the earnings summaries report them; FY is the full year. basis: consolidated or non_consolidated."],
            ["JP value fields", "value (JPY), prior_value, yoy_pct, source_url (the earnings summary PDF on TDnet), disclosed_at. TDnet keeps documents for about a month, so older source_url links may have expired."],
            ["prior_value / yoy_pct", "Same period one year earlier, as reported in the same filing. yoy_pct = (value − prior) / prior × 100, 1 dp; null when either is missing or prior ≤ 0."],
            ["null", "No filing in reach yet: a private company, a non-US filer without us-gaap facts, or a JP company with no earnings summary since the extraction started."],
          ]}
        />
      </Section>

      <Section id="signals" title="signals (paid)">
        <Fields
          rows={[
            ["claim / direction", "One-line claim and its direction (bullish / bearish / structural)."],
            ["source / source_url / source_tier", "Where it came from: primary, secondary, opinion or leak."],
            ["verified", "false = not confirmed against a primary source. Kept, not used for selection."],
          ]}
        />
      </Section>

      <p className="text-xs text-slate-400">
        Informational only — not investment advice. No market prices are shown or used.
      </p>
    </div>
  );
}
