import { LEGAL_ENACTED, LegalDoc, Ol, Section } from "../../components/legal-doc";

export const metadata = {
  title: "プライバシーポリシー — Onchain Stock Data",
  description: "Onchain Stock Data（EDINET402を含む）のプライバシーポリシー。",
};

// The facts below follow the code: lib/ip-limit.ts (per-instance memory, one-minute windows), lib/receipts.ts and
// @x402jp/delivery-receipt-seller (Upstash Redis, receipt:*, 7-day refetch window + 1 day), lib/payer-blocklist.ts
// (x402:blocked:<address>, no expiry), lib/x402.ts (PayAI for Solana, CDP for EVM). No cookie is set anywhere.
export default function PrivacyPage() {
  return (
    <LegalDoc title="プライバシーポリシー" enacted={LEGAL_ENACTED} lang="ja" other={{ href: "/privacy", label: "English" }}>
      <p>
        x402株式会社（以下「当社」）は、Onchain Stock Data（EDINET402を含む、以下「本サービス」）における利用者の情報を、次のとおり取り扱います。
      </p>

      <Section title="1. 取得する情報">
        <p>
          本サービスにアカウントの登録はなく、当社は氏名・メールアドレスなどの個人情報を本サービスで取得しません。本サービスの提供にあたり、次の情報を取り扱います。
        </p>
        <Ol
          items={[
            "IPアドレス：回数制限と不正利用の防止のため、一時的に取り扱います。サーバーのメモリ上で1分ごとの回数を数えるだけで、データベースやファイルには保存しません。",
            "決済の記録：有料のリクエストで、データを納品したことを確かめ、同じ支払いでの再取得に応じるため、決済の記録（取引ID、ネットワーク、支払元（Polygonではウォレットアドレス、Solanaでは支払いの取引の署名）、リクエストしたURL、お届けしたデータ、日時）を保存します。保存期間は8日間で、その後自動で消えます。支払いの金額・資産・送り先が当社の示した条件と合わなかった支払元のウォレットアドレスは、以後の支払いを断るために、期限を定めず保存します。",
            "アクセスログ：ホスティング事業者（Vercel）の運用ログとして、日時・URL・IPアドレスなどが記録されます。保存期間は1日です（VercelのProプランのランタイムログ）。",
            "Cookie：本サービスのAPIとサイトはCookieを使いません。",
          ]}
        />
        <p>ウォレットアドレスと決済の記録は、公開のブロックチェーンに記録され、当社以外の誰でも見ることができます。</p>
      </Section>

      <Section title="2. 利用目的">
        <Ol
          items={[
            "本サービスの提供と、データの納品の確認",
            "回数制限、不正利用の防止、セキュリティの確保",
            "障害の調査と対応",
            "お問い合わせへの対応",
            "法令にもとづく対応",
          ]}
        />
      </Section>

      <Section title="3. 外部のサービス">
        <p>本サービスは、次の外部のサービスを使います。各サービスでの情報の取扱いは、各社の方針に従います。</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>ホスティング：Vercel</li>
          <li>決済の記録の保存：Upstash（Redis）</li>
          <li>決済の確認・実行：PayAI（Solana上のUSDC）、Coinbase Developer Platform（Base・Polygon上のUSDC、Polygon上のJPYC）</li>
          <li>決済の照合：Helius（SolanaのノードRPC。支払いの取引IDを送ります）</li>
          <li>データの取得元：金融庁 EDINET（利用者の情報は送りません）</li>
          <li>ブロックチェーン：Solana、Polygon</li>
        </ul>
        <p>一部のサービスは日本国外のサーバーで情報を処理します。</p>
      </Section>

      <Section title="4. 第三者への提供">
        <p>当社は、法令にもとづく場合を除き、取得した情報を本人の同意なく第三者に提供しません。情報を販売することはありません。</p>
      </Section>

      <Section title="5. 安全管理">
        <p>当社は、通信の暗号化（HTTPS）、アクセス権限の管理など、情報の漏えいを防ぐための措置を講じます。</p>
      </Section>

      <Section title="6. 開示・訂正・削除の請求">
        <p>
          当社が保有する情報について、開示・訂正・利用停止・削除をご希望の場合は、下記の窓口までご連絡ください。ブロックチェーン上の記録は、当社が削除・変更することはできません。
        </p>
      </Section>

      <Section title="7. 改定">
        <p>当社は、本ポリシーを改定することがあります。改定後のポリシーは、本サービスのサイトに掲載した時点から効力を生じます。</p>
      </Section>

      <Section title="8. お問い合わせ">
        <p>
          x402株式会社
          <br />
          東京都港区浜松町二丁目2番15号 浜松町ダイヤビル2F
          <br />
          <a href="mailto:hello@x402jp.com" className="text-sky-700 hover:underline">
            hello@x402jp.com
          </a>
        </p>
      </Section>
    </LegalDoc>
  );
}
