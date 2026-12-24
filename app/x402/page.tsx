import Link from "next/link";
import { BASE, CLIENTS, DECODED_402, FETCH_EXAMPLE, PAYMENT_ROWS } from "@/lib/edinet-doc-pages";
import { PER_CALL_PRICE_JPYC, US_PRICE } from "@/lib/x402";
import { A, Code, Pre, Section, Table, Toc, json } from "../components/docs-ui";

export const metadata = {
  title: "x402 payments — Onchain Stock Data",
  description: "No account, no API key: pay per call with x402. The 402 response, the decoded payment requirements, the retry with payment, client libraries, prices and discovery.",
};

const TOC = [
  { id: "flow", label: "How it works" },
  { id: "decoded", label: "The 402, decoded" },
  { id: "retry", label: "Pay and retry" },
  { id: "clients", label: "Client libraries" },
  { id: "prices", label: "Prices" },
  { id: "discovery", label: "Discovery" },
  { id: "refunds", label: "Failed calls" },
];

export default function X402Page() {
  return (
    <div className="font-inter space-y-8">
      <header className="space-y-3">
        <h1 className="font-outfit text-3xl font-semibold text-[#0a1b33] sm:text-4xl">No account. No API key. Pay per call.</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-slate-600">
          The paid endpoints use x402: an HTTP 402 answer says what to pay, your client pays from its own wallet in stablecoins, and the same request is
          sent again with the payment. Every paid endpoint takes USDC on Solana, Base or Polygon, or JPYC on Polygon (1 USDC = 150 JPYC), and bitcoin over Lightning (L402).
          The EDINET endpoints can also be paid in bitcoin over Lightning (L402) where a sats price is listed: see{" "}
          <a href="/docs/edinet#lightning" className="text-sky-700 hover:underline">EDINET402 docs</a>.
        </p>
        <Toc items={TOC} />
      </header>

      <Section id="flow" title="How it works">
        <ol className="list-decimal space-y-1 pl-5">
          <li>Request the endpoint. Without a payment it answers <b>402 Payment Required</b> with a <Code>PAYMENT-REQUIRED</Code> header.</li>
          <li>Your client decodes the header (base64 JSON), picks one of the listed options and signs a payment with its wallet.</li>
          <li>It sends the same request again with the signed payment in a <Code>PAYMENT-SIGNATURE</Code> header.</li>
          <li>The server checks the payment with the payment service (facilitator), builds the answer, and settles only if the answer is a 2xx. You get 200, the data, and a <Code>PAYMENT-RESPONSE</Code> header with the settlement.</li>
        </ol>
        <Pre label="1. Request">{`curl -i ${BASE}/api/edinet/company/7203`}</Pre>
        <Pre label="Response (headers, shortened)">{`HTTP/2 402
content-type: application/json
payment-required: eyJ4NDAyVmVyc2lvbiI6Miwi…   (base64 JSON)`}</Pre>
      </Section>

      <Section id="decoded" title="The 402, decoded">
        <Pre label="Decode the header">{`curl -si ${BASE}/api/edinet/company/7203 | grep -i '^payment-required:' | cut -d' ' -f2 | tr -d '\\r' | base64 -d`}</Pre>
        <Pre label="Decoded (production, 2026-12-08)">{json(DECODED_402)}</Pre>
        <Table
          head={["Field", "Meaning"]}
          rows={[
            [<Code key="s">scheme</Code>, "exact: pay exactly amount."],
            [<Code key="n">network</Code>, "CAIP-2 id: solana:5eykt4… is Solana mainnet; eip155:137 is Polygon."],
            [<Code key="a">amount</Code>, "In the asset's smallest unit: 5000 = 0.005 USDC (6 decimals); 750000000000000000 = 0.75 JPYC (18 decimals)."],
            [<Code key="as">asset</Code>, "The token: the USDC mint on Solana, the JPYC contract on Polygon."],
            [<Code key="p">payTo</Code>, "The seller's receiving address on that network."],
            [<Code key="m">maxTimeoutSeconds</Code>, "How long the signed payment stays valid."],
            [<Code key="e">extra</Code>, "Solana: the fee payer (the facilitator pays the network fee). Polygon: the token's EIP-712 name and version for an EIP-3009 authorization."],
          ]}
        />
      </Section>

      <Section id="retry" title="Pay and retry">
        <p>
          With <Code>@x402/fetch</Code>, the 402, the signature and the retry happen inside one call. A wallet with USDC on Solana, Base or Polygon, or JPYC on Polygon, is
          enough; on Solana the network fee is paid by the facilitator, on Polygon the JPYC transfer is an EIP-3009 authorization (no gas from you).
        </p>
        <Pre label="TypeScript">{FETCH_EXAMPLE}</Pre>
        <p>
          With an AI assistant: the AgentPay402 MCP server buys for you one request at a time and gives you an approval link to sign in your own wallet.
          Ask, for example, <i>&ldquo;Buy Toyota&apos;s (7203) EDINET company data from osd.x402jp.com and pay in JPYC.&rdquo;</i>
        </p>
        <p>
          Paid twice by mistake, or lost the answer? Send <Code>X-Payment-Refetch</Code> with the payment&apos;s id to the same URL within 7 days, signed by
          the wallet that paid (<Code>X-Refetch-Signature</Code>, see <a href="/docs#payment">/docs</a>), to get the same body again without paying.
        </p>
      </Section>

      <Section id="clients" title="Client libraries">
        <Table head={["Package", "Language", "What it does"]} rows={CLIENTS.map((c) => [<Code key="n">{c.name}</Code>, c.lang, c.note])} />
        <p>
          Protocol and other languages: <A href="https://x402.org">x402.org</A>.
        </p>
      </Section>

      <Section id="prices" title="Prices">
        <Table
          head={["Endpoint", "USDC (Solana)", "JPYC (Polygon)", "When there is nothing"]}
          rows={[
            ...PAYMENT_ROWS().map((r) => [<Code key="p">GET {r.path}</Code>, r.usdc, r.jpyc ?? "—", r.when_empty]),
            [<Code key="p">GET /api/solana-stocks/{"{ticker}"}?view=full</Code>, US_PRICE.stock.usdc, US_PRICE.stock.jpyc, "Not found, or no tender offer / 13D / 13G / 8-K filed: 404, not charged"],
            [<Code key="p">GET /api/solana-stocks/signals?date=</Code>, US_PRICE.signals.usdc, US_PRICE.signals.jpyc, "No off-hours filing kept that date: 200, empty, not charged"],
            [<Code key="p">GET /api/neocloud/{"{ticker}"}?view=full</Code>, "0.001", PER_CALL_PRICE_JPYC, "Not one of the 23 companies: 404, not charged"],
            [<Code key="p">GET /api/neocloud/digest?view=full</Code>, "0.001", PER_CALL_PRICE_JPYC, "—"],
          ]}
        />
        <p>
          What each returns, with examples: <Link href="/docs/edinet#pricing" className="text-sky-700 hover:underline">EDINET402 docs</Link>.
        </p>
      </Section>

      <Section id="discovery" title="Discovery">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <A href="/.well-known/x402.json">/.well-known/x402.json</A> lists every paid endpoint with its price, networks, description and search keywords.
          </li>
          <li>
            Each 402 carries a Bazaar discovery declaration (<Code>extensions.bazaar</Code>): the input (code or date), an output example and its schema.
            Endpoints paid through Coinbase Developer Platform (JPYC on Polygon) appear in the x402 Bazaar after their first sale; search it
            through CDP&apos;s discovery API (<Code>GET https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources</Code>).
          </li>
          <li>
            Find a company&apos;s code for free: <Code>{`GET ${BASE}/api/edinet/search?q=toyota`}</Code>.
          </li>
        </ul>
      </Section>

      <Section id="refunds" title="Failed calls are not charged">
        <p>
          The payment is settled only after the answer is ready and only for a 2xx. A call that finds nothing (404), cannot reach EDINET (502), or fails in
          this service (500) is answered without settling: your signed payment is never used. See the{" "}
          <Link href="/docs/edinet#errors" className="text-sky-700 hover:underline">errors table</Link>.
        </p>
      </Section>
    </div>
  );
}
