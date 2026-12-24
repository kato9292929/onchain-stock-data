import { A, LegalDoc, X402_JSON } from "../components/legal-doc";

export const metadata = {
  title: "Notice under the Act on Specified Commercial Transactions — Onchain Stock Data",
  description: "特定商取引法に基づく表記 / Notice under the Act on Specified Commercial Transactions for Onchain Stock Data, including EDINET402.",
};

/** Japanese (required by Japanese law) beside English. Each row: [item ja, item en, content ja, content en]. */
const ROWS: [string, string, React.ReactNode, React.ReactNode][] = [
  ["販売事業者", "Seller", "x402株式会社（x402 Inc.）", "x402 Inc."],
  ["運営統括責任者", "Person responsible", "代表取締役 加藤雅人", "Masato Kato, Representative Director"],
  ["所在地", "Address", "東京都港区浜松町二丁目2番15号 浜松町ダイヤビル2F", "Hamamatsucho Diamond Building 2F, 2-2-15 Hamamatsucho, Minato-ku, Tokyo, Japan"],
  [
    "電話番号",
    "Phone",
    "ご請求があった場合、遅滞なく開示いたします。お問い合わせはメールでお願いいたします。",
    "Disclosed without delay on request. Please contact us by email.",
  ],
  ["メールアドレス", "Email", <A key="m" href="mailto:hello@x402jp.com">hello@x402jp.com</A>, <A key="m2" href="mailto:hello@x402jp.com">hello@x402jp.com</A>],
  ["法人番号", "Corporate number", "7010401194879", "7010401194879"],
  ["サービス名", "Service", "Onchain Stock Data（EDINET402を含む）", "Onchain Stock Data (including EDINET402)"],
  [
    "販売価格",
    "Price",
    <>
      各APIの1回あたりの価格は、HTTPの402の応答と <A href={X402_JSON} /> に表示しています（例：/api/edinet/company/{"{証券コード}"} は1回0.005 USDCまたは0.75 JPYC）。
    </>,
    <>
      The price per call of each API is shown in its HTTP 402 response and at <A href={X402_JSON} /> (e.g. /api/edinet/company/{"{code}"}: 0.005 USDC or 0.75 JPYC
      per call).
    </>,
  ],
  [
    "商品代金以外の必要料金",
    "Other charges",
    "ブロックチェーンの手数料（決済サービスが負担しない場合）、インターネット接続にかかる通信費",
    "Blockchain fees (where the payment service does not bear them) and your internet connection charges.",
  ],
  [
    "支払方法",
    "Payment method",
    "x402による暗号資産（ステーブルコイン）での支払い：Solana・Base・Polygon上のUSDC、Polygon上のJPYC。Lightning（L402）でのビットコイン",
    "Crypto assets (stablecoins) through x402: USDC on Solana, Base or Polygon, JPYC on Polygon; bitcoin over Lightning (L402).",
  ],
  ["支払時期", "Time of payment", "APIへのリクエストごとに、データの提供と同時に決済されます。", "Each API request is settled at the time the data is provided."],
  ["役務の提供時期", "Time of delivery", "決済の完了後、同じ応答でただちにデータを提供します。", "The data is provided immediately, in the same response, once payment is complete."],
  [
    "返品・キャンセル",
    "Returns and cancellation",
    "デジタルデータの性質上、決済の完了後の返品・キャンセル・返金はお受けできません。データをお届けする前に失敗したリクエスト（当社の障害、EDINETの停止、対象の書類がない場合など）には課金しません。",
    "Because the product is digital data, returns, cancellations and refunds are not accepted after payment is complete. Requests that fail before the data is delivered (our failure, an EDINET outage, no document for the request, etc.) are not charged.",
  ],
  [
    "動作環境",
    "Requirements",
    "x402に対応したHTTPクライアント、またはx402に対応したウォレットを使うAIエージェント（例：AgentPay402 MCP）",
    "An HTTP client that supports x402, or an AI agent using an x402-capable wallet (e.g. the AgentPay402 MCP server).",
  ],
];

export default function LegalPage() {
  return (
    <LegalDoc title="Notice under the Act on Specified Commercial Transactions">
      <p className="text-[13px] text-slate-500">
        Japanese law requires this notice in Japanese; the English beside it is a translation. <span lang="ja" data-ja-legal="">特定商取引法に基づく表記</span>
      </p>
      <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
        {ROWS.map(([kj, ke, vj, ve]) => (
          <div key={ke} className="grid gap-2 px-3 py-3 text-[13px] md:grid-cols-[180px_1fr_1fr] md:gap-4">
            <div className="font-medium text-slate-600">
              <span lang="ja" data-ja-legal="" className="block">{kj}</span>
              <span className="block text-[12px] text-slate-500">{ke}</span>
            </div>
            <div lang="ja" data-ja-legal="">{vj}</div>
            <div>{ve}</div>
          </div>
        ))}
      </div>
    </LegalDoc>
  );
}
