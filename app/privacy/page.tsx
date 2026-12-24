import { JA_PREVAILS, LEGAL_ENACTED_EN, LegalDoc, Ol, Section } from "../components/legal-doc";

export const metadata = {
  title: "Privacy Policy — Onchain Stock Data",
  description: "Privacy Policy of Onchain Stock Data, including EDINET402.",
};

// English translation of /ja/privacy; the Japanese version prevails. The facts follow the code: lib/ip-limit.ts
// (per-instance memory, one-minute windows), lib/receipts.ts and @x402jp/delivery-receipt-seller (Upstash Redis,
// receipt:*, 7-day refetch window + 1 day), lib/payer-blocklist.ts (x402:blocked:<address>, no expiry), lib/x402.ts
// (PayAI for Solana, CDP for EVM). No cookie is set anywhere.
export default function PrivacyPage() {
  return (
    <LegalDoc title="Privacy Policy" enacted={LEGAL_ENACTED_EN} other={{ href: "/ja/privacy", label: "Japanese version (prevails)" }}>
      <p className="text-[13px] text-slate-500">{JA_PREVAILS}</p>
      <p>x402 Inc. (&ldquo;we&rdquo;) handles Users&apos; information in Onchain Stock Data, including EDINET402 (the &ldquo;Service&rdquo;), as follows.</p>

      <Section title="1. Information we handle">
        <p>
          The Service has no account registration, and we do not collect personal information such as names or email addresses through it. To provide the
          Service, we handle the following:
        </p>
        <Ol
          items={[
            "IP addresses: handled temporarily for rate limiting and abuse prevention. They are only counted per minute in server memory and are not stored in a database or file.",
            "Payment records: for paid requests, to confirm delivery and to serve a refetch under the same payment, we store a record of the payment (transaction ID, network, payer — on Polygon the wallet address, on Solana the signature of the payment transaction — the requested URL, the data delivered, and the time). Records are kept for 8 days and then deleted automatically. The wallet address of a payer whose payment did not match the amount, asset or recipient we stated is kept without a time limit, to refuse that payer's later payments.",
            "Access logs: date and time, URL, IP address and the like are recorded in the hosting provider's (Vercel) operational logs. They are kept for 1 day (runtime logs on Vercel's Pro plan).",
            "Cookies: the Service's API and site do not use cookies.",
          ]}
        />
        <p>Wallet addresses and payment records are recorded on public blockchains and can be seen by anyone, not only us.</p>
      </Section>

      <Section title="2. Purposes of use">
        <Ol
          items={[
            "Providing the Service and confirming delivery of data",
            "Rate limiting, abuse prevention and security",
            "Investigating and responding to failures",
            "Responding to inquiries",
            "Complying with laws and regulations",
          ]}
        />
      </Section>

      <Section title="3. External services">
        <p>The Service uses the following external services. Each handles information under its own policy.</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>Hosting: Vercel</li>
          <li>Storage of payment records: Upstash (Redis)</li>
          <li>Payment verification and execution: PayAI (USDC on Solana), Coinbase Developer Platform (USDC on Base and Polygon, JPYC on Polygon)</li>
          <li>Payment checks: Helius, a Solana node (RPC) provider (we send it the payment&apos;s transaction ID)</li>
          <li>Data source: EDINET, Financial Services Agency of Japan (no User information is sent)</li>
          <li>Blockchains: Solana, Polygon</li>
        </ul>
        <p>Some of these services process information on servers outside Japan.</p>
      </Section>

      <Section title="4. Provision to third parties">
        <p>Except as required by law, we do not provide the information we hold to third parties without the person&apos;s consent. We never sell it.</p>
      </Section>

      <Section title="5. Security">
        <p>We take measures to prevent leaks, including encrypted connections (HTTPS) and access control.</p>
      </Section>

      <Section title="6. Requests for disclosure, correction or deletion">
        <p>
          To request disclosure, correction, suspension of use or deletion of information we hold, contact us at the address below. We cannot delete or
          change records on a blockchain.
        </p>
      </Section>

      <Section title="7. Changes">
        <p>We may revise this Policy. The revised Policy takes effect when posted on the Service&apos;s site.</p>
      </Section>

      <Section title="8. Contact">
        <p>
          x402 Inc.
          <br />
          Hamamatsucho Diamond Building 2F, 2-2-15 Hamamatsucho, Minato-ku, Tokyo, Japan
          <br />
          <a href="mailto:hello@x402jp.com" className="text-sky-700 hover:underline">
            hello@x402jp.com
          </a>
        </p>
      </Section>
    </LegalDoc>
  );
}
