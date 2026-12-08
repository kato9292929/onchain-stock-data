import { A, LegalDoc, X402_JSON } from "../components/legal-doc";

export const metadata = {
  title: "特定商取引法に基づく表記 — Onchain Stock Data",
  description: "Onchain Stock Data（EDINET402を含む）の特定商取引法に基づく表記。",
};

const ROWS: [string, React.ReactNode][] = [
  ["販売事業者", "x402株式会社（x402 Inc.）"],
  ["運営統括責任者", "代表取締役 加藤雅人"],
  ["所在地", "東京都港区浜松町二丁目2番15号 浜松町ダイヤビル2F"],
  ["電話番号", "ご請求があった場合、遅滞なく開示いたします。お問い合わせはメールでお願いいたします。"],
  ["メールアドレス", <A key="m" href="mailto:hello@x402jp.com">hello@x402jp.com</A>],
  ["法人番号", "7010401194879"],
  ["サービス名", "Onchain Stock Data（EDINET402を含む）"],
  [
    "販売価格",
    <>
      各APIの1回あたりの価格は、HTTPの402の応答と <A href={X402_JSON} /> に表示しています（例：/api/edinet/company/
      {"{証券コード}"} は1回0.005 USDCまたは0.75 JPYC）。
    </>,
  ],
  ["商品代金以外の必要料金", "ブロックチェーンの手数料（決済サービスが負担しない場合）、インターネット接続にかかる通信費"],
  ["支払方法", "x402による暗号資産（ステーブルコイン）での支払い：Solana上のUSDC、Polygon上のJPYC"],
  ["支払時期", "APIへのリクエストごとに、データの提供と同時に決済されます。"],
  ["役務の提供時期", "決済の完了後、同じ応答でただちにデータを提供します。"],
  [
    "返品・キャンセル",
    "デジタルデータの性質上、決済の完了後の返品・キャンセル・返金はお受けできません。データをお届けする前に失敗したリクエスト（当社の障害、EDINETの停止、対象の書類がない場合など）には課金しません。",
  ],
  ["動作環境", "x402に対応したHTTPクライアント、またはx402に対応したウォレットを使うAIエージェント（例：AgentPay402 MCP）"],
];

export default function LegalPage() {
  return (
    <LegalDoc title="特定商取引法に基づく表記">
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-[13px]">
          <tbody>
            {ROWS.map(([k, v]) => (
              <tr key={k} className="border-b border-slate-100 last:border-0 align-top">
                <th className="w-36 whitespace-nowrap bg-slate-50 px-3 py-2 font-medium text-slate-600 sm:w-48">{k}</th>
                <td className="px-3 py-2">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </LegalDoc>
  );
}
