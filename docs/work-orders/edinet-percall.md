# 作業指示書：OSD EDINET の per-call エンドポイント拡充（2026-12-02）

本人から受け取った指示書。「着手前の照合」は CC が書き足したもの。

## 目的

osd.x402jp.com の EDINET を、大量保有報告書だけでなく「1社・1日単位で買う価値があるもの」に広げる。作業は既存リポジトリ kato9292929/onchain-stock-data の中で行う。新しいリポジトリやサービスは作らない。既存の `/api/edinet/signals` と `/api/edinet/{code}` は残し、同じ作りに乗せる。

## per-call に載せるものと選んだ理由

EDINET の書類だけから作れて、次のどちらかに当たるものを選んだ。

- 1 回の購入で答えが完結する（1 社分、または 1 日分）
- buyer が自分で作ると手間がかかる（XBRL の会計基準ごとの読み分け、様式ごとの抽出など）

EDINET 以外が出所のもの（IR 資料、法人番号、GLEIF、SEC）は対象外。

| # | エンドポイント | 価格 (USDC) | 元の書類（書類種別コード） |
|---|---|---|---|
| 1 | `GET /api/edinet/filings?date=YYYY-MM-DD` | 0.005 | 書類一覧 API（その日の全書類） |
| 2 | `GET /api/edinet/financials/{code}` | 0.002 | 有価証券報告書 120／訂正 130、半期報告書 160（訂正 170） |
| 3 | `GET /api/edinet/tender-offers?date=` | 0.01 | 公開買付届出書 240（訂正 250）、公開買付撤回届出書 260、公開買付報告書 270（訂正 280）、意見表明報告書 290（訂正 300）、対質問回答報告書 310（訂正 320） |
| 4 | `GET /api/edinet/buybacks?date=` | 0.005 | 自己株券買付状況報告書 220（訂正 230） |
| 5 | `GET /api/edinet/extraordinary?date=` | 0.005 | 臨時報告書 180（訂正 190） |
| 6 | `GET /api/edinet/text/{code}?section=` | 0.002 | 有価証券報告書の本文（事業等のリスク、経営者による分析など） |
| 既存 | `GET /api/edinet/signals?date=` | 0.01 | 大量保有報告書 350／訂正 360 |
| 既存 | `GET /api/edinet/{code}` | 0.001 | 同上（銘柄ごと直近 180 日） |

四半期報告書は制度改正で提出されなくなっているため対象に入れない。

### 着手前の照合（EDINET API 仕様書 Version 2、4-1 参考資料のコード表、CC 記入）

受け取った指示書と仕様書で違っていたのは 1 か所。上の表は仕様書に合わせて直してある。

- 指示書では「対質問回答報告書 300」だったが、仕様書では **300 は訂正意見表明報告書** で、**対質問回答報告書は 310**（訂正 320）。
- 訂正のコードを書き足した：訂正半期報告書 170、訂正臨時報告書 190、訂正自己株券買付状況報告書 230、訂正公開買付届出書 250、訂正公開買付報告書 280。
- そのほか（120、130、160、180、220、240、260、270、290、350、360）は仕様書と同じ。

## 各エンドポイントの中身

### 1. filings（その日の全書類の分類つき一覧）

- その日に提出された全書類を、上の書類種別ごとに分類して返す。項目は code、company_name、company_name_en、doc_type_code、doc_type_name、submit_datetime、doc_id、parent_doc_id、pdf_api_url、csv_flag。
- 他のエンドポイント（2〜6、signals）で詳しく読めるものには、その URL を `detail_url` として付ける。

### 2. financials（財務三表の時系列）

- 書類取得 API の `type=5`（XBRL を公式に変換した CSV。UTF-16、タブ区切り）を使う。読めない場合は `type=1`（XBRL 原本 ZIP）にする。
- 会計基準（J-GAAP／IFRS／US-GAAP）で要素 ID が違うため、同じ項目にそろえる対応表を持つ。例：営業利益は `jppfs_cor:OperatingIncome`／`jpigp_cor:OperatingProfitLossIFRS`／`jpcrp_cor:OperatingIncomeUS`。
- 返す項目：決算期ごとの売上高、営業利益、経常利益（J-GAAP のみ）、当期純利益、総資産、純資産、自己資本比率、営業 CF、投資 CF、財務 CF、EPS、ROE、発行済株式数、会計基準、元の doc_id。
- 対象は取れる範囲で最大 6 期分。読めない値は null にし、推計しない（signals と同じ方針）。
- リポジトリの過去のメモに「EDINET の財務は取得できない（抽出を無効化）」とある。type=5 で取れるかを最初に実物の書類（例：トヨタ自動車 7203 の直近の有報）で確かめ、取れない場合はその理由を本人への報告に書く。

### 3. tender-offers（公開買付）

- その日の公開買付関係の書類を返す。項目は対象会社、買付者、買付価格、買付期間、買付予定数の上限と下限、買付後の所有割合、意見表明（賛同／応募推奨／中立／反対）、撤回の有無。
- 読めない項目は null。

### 4. buybacks（自己株式の取得状況）

- 自己株券買付状況報告書から、取締役会決議の取得枠（株数・金額）、報告月の取得株数・金額、累計と進捗率を返す。

### 5. extraordinary（臨時報告書）

- 臨時報告書から、提出事由（企業内容等の開示に関する内閣府令 19 条 2 項の号）と、その号の名前（代表取締役の異動、主要株主の異動、特別損失の発生など）を返す。本文の要点は原文の該当欄をそのまま入れ、要約や翻訳はしない。

### 6. text（有報の本文）

- 有価証券報告書の本文を節ごとに返す。section は `business_risks`、`md_and_a`、`business_overview`、`governance` から選ぶ。原文のままで、要約や翻訳はしない。

## 全エンドポイント共通

- 応答の形は signals に合わせる（`source`、`processed_by`、`pipeline`、`date`、読めない値は null、`names_en_source`）。英字名は #94 と同じく EDINET コードリストの英字名を使い、訳はしない。保有目的や本文の英訳もしない。
- EDINET API は応答に数秒かかるため、購入時に EDINET へ取りに行かない。既存の「直近 3 日の書類一覧を 10 分ごとに取り直す」処理（#92）を広げ、対象の書類を前もって読み込んで保存しておく。保存先は、リポジトリですでに使っているものを使う。
- x402 の設定は既存のもの（v2、exact、USDC on Solana、facilitator PayAI、payTo `4s8XQC2WzRfgH8Xiep7ybnCW11VKRCMwxQF6jknx3VPf`）を流用する。
- 各エンドポイントの説明文（Bazaar や 402 応答に出る description）は、signals と同じく「何の書類から何を返すか」を書く。
- 出典表記は EDINET 利用規約（PDL1.0）の記載例に合わせ、「EDINET 閲覧サイト（URL）をもとに作成」の形にする。https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/WZEK0030.html

## 既存の不具合（12/1・12/2 の応答で見つかったもの）

- holders に共同保有者が入っていない：川上塗料（合計 17.68% に対しサイブリッジ 12.99% の 1 件のみ）、マブチモーター 2026-12-02（合計 7.02%・10.86% に対し、各提出者の 3.84%・3.17% のみ）
- holders[].name_en があるのに holder_name_en が null：マクセル（GMO）、リログループ（ダルトン）、関西ペイント（シルチェスター）、プレミアグループ（ダルトン、12/2）
- `en_note` に「Claude Haiku 5.5 で機械翻訳」の説明が残っている（英訳なしの決定と合わない）

## 確認と報告

- 各エンドポイントを本番に出したら、それぞれ 1 日分または 1 銘柄で応答を出し、JSON をそのまま本人に見せる（検証は本人が AgentPay402 で買って行う）。
- 本人の操作が必要なもの（キーの発行、ログインが要る設定など）が出た場合は、作業の最後に 1 回にまとめて依頼する。EDINET API キーは既存のものを使う。

## 参照

- EDINET API v2（type=5 で CSV）：https://disclosure2dl.edinet-fsa.go.jp/guide/EFT013/230501K0001/2/説明会資料.pdf
- EDINET API 仕様書（Version 2）：https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/download/ESE140206.pdf
- 会計基準ごとの要素 ID の違い：https://edinetdb.jp/blog/xbrl-japan-securities-reports-structuring
