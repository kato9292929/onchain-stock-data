import { A, JA_PREVAILS, LEGAL_ENACTED_EN, LegalDoc, Ol, Section, X402_JSON } from "../components/legal-doc";

export const metadata = {
  title: "Terms of Service — Onchain Stock Data",
  description: "Terms of Service of Onchain Stock Data, including EDINET402.",
};

/** English translation of /ja/terms; the Japanese version prevails. */
export default function TermsPage() {
  return (
    <LegalDoc title="Terms of Service" enacted={LEGAL_ENACTED_EN} other={{ href: "/ja/terms", label: "Japanese version (prevails)" }}>
      <p className="text-[13px] text-slate-500">{JA_PREVAILS}</p>

      <Section title="Article 1 (Scope)">
        <p>
          These Terms apply to the use of Onchain Stock Data and EDINET402, which is part of it (together, the &ldquo;Service&rdquo;), provided by x402 Inc.
          (&ldquo;we&rdquo;). The Commercial Disclosure and the Privacy Policy form part of these Terms.
        </p>
      </Section>

      <Section title="Article 2 (Definitions)">
        <Ol
          items={[
            "“Data” means the data the Service returns.",
            "“User” means an individual or entity that sends requests to the Service, and any program acting on their instructions (including AI agents).",
            "“x402” means the method of stating payment terms in an HTTP 402 (Payment Required) response and settling each request in crypto assets.",
          ]}
        />
      </Section>

      <Section title="Article 3 (The Service)">
        <Ol
          items={[
            "The Service provides data that we edit and process from disclosure documents published on EDINET of the Financial Services Agency of Japan, and other data, for a fee per request through x402, or free of charge.",
            "No account registration is required.",
            "EDINET402 is an alpha version. The items provided, the companies covered, prices and accepted means of payment may change without notice.",
          ]}
        />
      </Section>

      <Section title="Article 4 (Fees and payment)">
        <Ol
          items={[
            <>The fee for a paid API is the amount shown in its 402 response and at <A href={X402_JSON} />.</>,
            "Payments are signed by the User with the User's own wallet and made on a blockchain. We do not hold the User's private keys or funds.",
            "Payments are verified and executed through payment services (facilitators): PayAI for USDC on Solana, and Coinbase Developer Platform for USDC on Base and Polygon and JPYC on Polygon. Lightning (L402) payments are made directly to our Lightning address, with no facilitator.",
            "A payment completed on a blockchain cannot be cancelled or refunded. However, a request that fails before the data is delivered is not charged.",
            "Blockchain fees, wallet management and wallet security are the User's responsibility.",
          ]}
        />
      </Section>

      <Section title="Article 5 (Source and handling of the Data)">
        <Ol
          items={[
            "Data derived from EDINET is information published under the Public Data License, Version 1.0 (PDL1.0), edited and processed by us. Each response states the source and that we edited and processed it.",
            "The Service is not affiliated with the Financial Services Agency, and the Agency does not guarantee its contents.",
            "The Data is read mechanically from fixed fields of the documents; we do not guarantee its accuracy, completeness or timeliness. Items given in English are replaced using fixed translation tables; the Japanese original prevails.",
            "When the User provides the Data to a third party, the User must state the source in accordance with PDL1.0.",
          ]}
        />
      </Section>

      <Section title="Article 6 (No investment advice)">
        <p>
          The Service is for information only. It does not recommend buying or selling any security or tendering into any tender offer, and it does not
          provide investment advice. We are not registered as an investment advisory or agency business under the Financial Instruments and Exchange Act.
          Users make investment decisions at their own responsibility, after checking the original documents.
        </p>
      </Section>

      <Section title="Article 7 (Prohibited acts)">
        <p>Users must not:</p>
        <Ol
          items={[
            "act against laws or public order and morals;",
            "circumvent the Service's payments or rate limits;",
            "place an excessive load on the Service or on EDINET;",
            "access the Service without authorization or interfere with its operation;",
            "provide the Data to a third party without stating its source, or as if it were unprocessed information created by the government;",
            "do anything else we reasonably consider inappropriate.",
          ]}
        />
      </Section>

      <Section title="Article 8 (Restriction of use)">
        <p>
          If we determine that a User has violated these Terms, or may do so, we may refuse that User&apos;s requests or restrict their use without prior
          notice.
        </p>
      </Section>

      <Section title="Article 9 (Change, suspension and termination)">
        <p>
          We may change, suspend or terminate all or part of the Service without prior notice for maintenance, failures, outages of EDINET, payment services
          or blockchains, or other unavoidable reasons.
        </p>
      </Section>

      <Section title="Article 10 (Disclaimer of warranties and limitation of liability)">
        <Ol
          items={[
            "The Service is provided as is. We do not warrant its fitness for a particular purpose, its continuity or its accuracy.",
            "We are not liable for damage caused by failures of third-party services, including payment services, wallets, blockchains, EDINET and AI assistants.",
            "If a User suffers damage for a reason attributable to us, our liability, except in cases of intent or gross negligence, is limited to the amount the User paid for the request that caused the damage. This does not apply where the Consumer Contract Act or other laws do not permit such a limitation.",
          ]}
        />
      </Section>

      <Section title="Article 11 (Intellectual property)">
        <p>
          Rights in the Service&apos;s programs, site and methods of editing and processing belong to us or their rightful holders. Information derived from
          EDINET is handled in accordance with PDL1.0.
        </p>
      </Section>

      <Section title="Article 12 (Personal information)">
        <p>We handle Users&apos; information in accordance with the Privacy Policy.</p>
      </Section>

      <Section title="Article 13 (Changes to these Terms)">
        <p>
          We may change these Terms. The changed Terms take effect when posted on the Service&apos;s site. We will announce important changes on the site in
          advance.
        </p>
      </Section>

      <Section title="Article 14 (Exclusion of anti-social forces)">
        <p>Users represent and warrant that they are not, and have no relationship with, organized crime groups or other anti-social forces.</p>
      </Section>

      <Section title="Article 15 (Governing law and jurisdiction)">
        <p>
          These Terms are governed by the laws of Japan. The Tokyo District Court has exclusive jurisdiction of first instance over any dispute relating to
          the Service.
        </p>
      </Section>
    </LegalDoc>
  );
}
