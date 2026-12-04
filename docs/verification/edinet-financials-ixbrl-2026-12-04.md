# /api/edinet/financials/{code} の照合結果（インライン XBRL、2026-12-04）

本番の `GET /api/edinet/financials/{code}?verify=ixbrl` を 24 社で買い（各 0.001 USDC）、CSV（type=5）から読んだ値の 1 つずつについて、同じ要素 ID・同じコンテキストの `ix:nonFraction` タグが、有報のインライン XBRL（閲覧画面の HTML）のどの表のどの行・列にあるかを取り、次の 4 つを機械的に確かめた。

- **値**：タグの値（表示 × 10^scale、符号つき）が CSV の値と同じ
- **期**：列の見出しに期末日の年月（西暦・和暦。IFRS の移行日の列は期末日の翌日）がある
- **範囲**：表の前の見出しが、連結なら「連結」、個別なら「提出会社」など
- **行**：行の見出しが CSV の項目名（タクソノミの冗長ラベル）と同じ言葉か

値・期・範囲の 3 つが合ったものだけを、本番の応答で返す。`label_ja` には行の見出し（原本の言葉）を、各値には列の見出し（`period_heading`）を付ける。合わなかったものは返さず、`not_verified` に並べる。

## 会社ごとの結果

| 証券コード | 会社 | 会計基準 | 書類 | 値・期・範囲が合った数／全体 | 行の見出しの言葉まで合った数 | 返さない（not_verified） |
|---|---|---|---|---|---|---|
| 7203 | トヨタ自動車 | IFRS | S100Y8NY | 194/196 | 174/196 | 2 |
| 7974 | 任天堂 | Japan GAAP | S100Y9NX | 174/174 | 169/174 | 0 |
| 6301 | 小松製作所 | US GAAP | S100YD25 | 197/197 | 187/197 | 0 |
| 8306 | 三菱UFJフィナンシャル・グループ | Japan GAAP | S100YJQO | 182/182 | 172/182 | 0 |
| 6758 | ソニーグループ | IFRS | S100YE2C | 177/177 | 128/177 | 0 |
| 9984 | ソフトバンクグループ | IFRS | S100YGH5 | 186/186 | 166/186 | 0 |
| 4502 | 武田薬品工業 | IFRS | S100YB5L | 188/188 | 168/188 | 0 |
| 8058 | 三菱商事 | IFRS | S100YDK3 | 192/192 | 170/192 | 0 |
| 2914 | 日本たばこ産業 | IFRS | S100XSSA | 199/199 | 182/199 | 0 |
| 9983 | ファーストリテイリング | IFRS | S100ZKET | 199/199 | 184/199 | 0 |
| 4063 | 信越化学工業 | Japan GAAP | S100YE9I | 184/184 | 179/184 | 0 |
| 6861 | キーエンス | Japan GAAP | S100YAHE | 174/174 | 169/174 | 0 |
| 9020 | 東日本旅客鉄道 | Japan GAAP | S100YC7N | 174/174 | 164/174 | 0 |
| 1925 | 大和ハウス工業 | Japan GAAP | S100YAZ5 | 184/184 | 179/184 | 0 |
| 8801 | 三井不動産 | Japan GAAP | S100YHUO | 194/194 | 189/194 | 0 |
| 9502 | 中部電力 | Japan GAAP | S100YDH0 | 175/175 | 170/175 | 0 |
| 4385 | メルカリ | IFRS | S100ZE0Q | 210/210 | 205/210 | 0 |
| 9101 | 日本郵船 | Japan GAAP | S100YBT6 | 184/184 | 179/184 | 0 |
| 7751 | キヤノン | US GAAP | S100XTLJ | 182/182 | 172/182 | 0 |
| 8604 | 野村ホールディングス | US GAAP | S100YC5C | 197/197 | 167/197 | 0 |
| 8591 | オリックス | US GAAP | S100YG5L | 182/182 | 162/182 | 0 |
| 8316 | 三井住友フィナンシャルグループ | Japan GAAP | S100ZHDM | 187/187 | 177/187 | 0 |
| 8766 | 東京海上ホールディングス | IFRS | S100YLS8 | 223/223 | 211/223 | 0 |
| 8750 | 第一生命ホールディングス | Japan GAAP | S100YC7A | 194/195 | 164/195 | 1 |

合計：値・期・範囲が合った 4532/4535。

## 値・期・範囲のどれかが合わなかった項目（返さない）

| 証券コード | 要素 ID | 範囲 | 期末日 | 返した値 | HTML の値 | HTML の行の見出し | HTML の列の見出し | 合わなかったもの |
|---|---|---|---|---|---|---|---|---|
| 7203 | jpcrp_cor:NumberOfEmployees | consolidated | 2026-03-31 | 390927 | 390927 | 合計 | 従業員数(人) | 期 |
| 7203 | jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2026-03-31 | 99032 | 99032 | 合計 | 従業員数(人) | 期 |
| 8750 | jpcrp_cor:NumberOfEmployees | non_consolidated | 2026-03-31 | 702 | 702 | 第一生命ホールディングス株式会社 | 従業員数 | 期 |

## 行の見出しの言葉だけが合わなかった項目（値・期・範囲は合っている。応答の label_ja は原本の行の見出し）

全件を目で確かめ、タグが意味の違う行に置かれているものはなかった。会社ごとの言い方の違い（例：「連結経常収益」「当社株主に帰属する資本」「(比較指標:配当込みTOPIX)」）。

### 7203 トヨタ自動車（20 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp030000-asr_E02144-000:OperatingRevenuesIFRSKeyFinancialData | consolidated | 2022-03-31 | 31379507000000 |  | 営業収益 (百万円) | 第118期 2022年3月 |
| jpcrp030000-asr_E02144-000:OperatingRevenuesIFRSKeyFinancialData | consolidated | 2023-03-31 | 37154298000000 |  | 営業収益 (百万円) | 第119期 2023年3月 |
| jpcrp030000-asr_E02144-000:OperatingRevenuesIFRSKeyFinancialData | consolidated | 2024-03-31 | 45095325000000 |  | 営業収益 (百万円) | 第120期 2024年3月 |
| jpcrp030000-asr_E02144-000:OperatingRevenuesIFRSKeyFinancialData | consolidated | 2025-03-31 | 48036704000000 |  | 営業収益 (百万円) | 第121期 2025年3月 |
| jpcrp030000-asr_E02144-000:OperatingRevenuesIFRSKeyFinancialData | consolidated | 2026-03-31 | 50684952000000 |  | 営業収益 (百万円) | 第122期 2026年3月 |
| jpcrp030000-asr_E02144-000:NumberOfEmployeesIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 372817 |  | 従業員数 [外、平均臨時雇用人員] (人) | 第118期 2022年3月 |
| jpcrp030000-asr_E02144-000:NumberOfEmployeesIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 375235 |  | 従業員数 [外、平均臨時雇用人員] (人) | 第119期 2023年3月 |
| jpcrp030000-asr_E02144-000:NumberOfEmployeesIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 380793 |  | 従業員数 [外、平均臨時雇用人員] (人) | 第120期 2024年3月 |
| jpcrp030000-asr_E02144-000:NumberOfEmployeesIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 383853 |  | 従業員数 [外、平均臨時雇用人員] (人) | 第121期 2025年3月 |
| jpcrp030000-asr_E02144-000:NumberOfEmployeesIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 390927 |  | 従業員数 [外、平均臨時雇用人員] (人) | 第122期 2026年3月 |
| jpcrp030000-asr_E02144-000:AverageNumberOfTemporaryWorkersIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 87120 |  | 従業員数 [外、平均臨時雇用人員] (人) | 第118期 2022年3月 |
| jpcrp030000-asr_E02144-000:AverageNumberOfTemporaryWorkersIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 94974 |  | 従業員数 [外、平均臨時雇用人員] (人) | 第119期 2023年3月 |
| jpcrp030000-asr_E02144-000:AverageNumberOfTemporaryWorkersIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 96482 |  | 従業員数 [外、平均臨時雇用人員] (人) | 第120期 2024年3月 |
| jpcrp030000-asr_E02144-000:AverageNumberOfTemporaryWorkersIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 95530 |  | 従業員数 [外、平均臨時雇用人員] (人) | 第121期 2025年3月 |
| jpcrp030000-asr_E02144-000:AverageNumberOfTemporaryWorkersIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 99032 |  | 従業員数 [外、平均臨時雇用人員] (人) | 第122期 2026年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第118期 2022年3月期 ※ |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第119期 2023年3月期 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第120期 2024年3月期 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第121期 2025年3月期 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第122期 2026年3月期 |

### 7974 任天堂（5 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | 株主総利回り (比較指標:配当込みTOPIX) (%) | 第82期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | 株主総利回り (比較指標:配当込みTOPIX) (%) | 第83期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | 株主総利回り (比較指標:配当込みTOPIX) (%) | 第84期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | 株主総利回り (比較指標:配当込みTOPIX) (%) | 第85期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | 株主総利回り (比較指標:配当込みTOPIX) (%) | 第86期 2026年3月 |

### 6301 小松製作所（10 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2022-03-31 | 0.109 | 株主資本利益率（US GAAP）、経営指標等 | 株主資本 当社株主に帰属する 当期純利益率 (%) | 第 153 期 2022年3月 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2023-03-31 | 0.137 | 株主資本利益率（US GAAP）、経営指標等 | 株主資本 当社株主に帰属する 当期純利益率 (%) | 第 154 期 2023年3月 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2024-03-31 | 0.141 | 株主資本利益率（US GAAP）、経営指標等 | 株主資本 当社株主に帰属する 当期純利益率 (%) | 第 155 期 2024年3月 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2025-03-31 | 0.142 | 株主資本利益率（US GAAP）、経営指標等 | 株主資本 当社株主に帰属する 当期純利益率 (%) | 第 156 期 2025年3月 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2026-03-31 | 0.113 | 株主資本利益率（US GAAP）、経営指標等 | 株主資本 当社株主に帰属する 当期純利益率 (%) | 第 157 期 2026年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 0.962 | 株価指数における総利回り | (比較指標:配当込みTOPIX機械指数) (%) | 第 153 期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.045 | 株価指数における総利回り | (比較指標:配当込みTOPIX機械指数) (%) | 第 154 期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.528 | 株価指数における総利回り | (比較指標:配当込みTOPIX機械指数) (%) | 第 155 期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.462 | 株価指数における総利回り | (比較指標:配当込みTOPIX機械指数) (%) | 第 156 期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.192 | 株価指数における総利回り | (比較指標:配当込みTOPIX機械指数) (%) | 第 157 期 2026年3月 |

### 8306 三菱UFJフィナンシャル・グループ（10 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2022-03-31 | 23600 | 平均臨時雇用人員 | 従業員数(外、平均臨時従業員数) 人 | 2021年度 (自 2021年 4月 1日至 2022年 3月31日) |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2023-03-31 | 22900 | 平均臨時雇用人員 | 従業員数(外、平均臨時従業員数) 人 | 2022年度 (自 2022年 4月 1日至 2023年 3月31日) |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2024-03-31 | 22900 | 平均臨時雇用人員 | 従業員数(外、平均臨時従業員数) 人 | 2023年度 (自 2023年 4月 1日至 2024年 3月31日) |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2025-03-31 | 22700 | 平均臨時雇用人員 | 従業員数(外、平均臨時従業員数) 人 | 2024年度 (自 2024年 4月 1日至 2025年 3月31日) |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2026-03-31 | 22200 | 平均臨時雇用人員 | 従業員数(外、平均臨時従業員数) 人 | 2025年度 (自 2025年 4月 1日至 2026年 3月31日) |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第17期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第18期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第19期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第20期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第21期 2026年3月 |

### 6758 ソニーグループ（49 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp030000-asr_E01777-000:SalesAndFinancialServicesRevenueIFRSKeyFinancialData | consolidated | 2022-03-31 | 9921513000000 |  | 売上高及び金融ビジネス収入 百万円 | 2021年度 2022年3月 |
| jpcrp030000-asr_E01777-000:SalesAndFinancialServicesRevenueIFRSKeyFinancialData | consolidated | 2023-03-31 | 10974373000000 |  | 売上高及び金融ビジネス収入 百万円 | 2022年度 2023年3月 |
| jpcrp030000-asr_E01777-000:SalesAndFinancialServicesRevenueIFRSKeyFinancialData | consolidated | 2024-03-31 | 11260037000000 |  | 売上高及び金融ビジネス収入 百万円 | 2023年度 2024年3月 |
| jpcrp030000-asr_E01777-000:SalesAndFinancialServicesRevenueIFRSKeyFinancialData | consolidated | 2025-03-31 | 12034917000000 |  | 売上高及び金融ビジネス収入 百万円 | 2024年度 2025年3月 |
| jpcrp030000-asr_E01777-000:SalesAndFinancialServicesRevenueIFRSKeyFinancialData | consolidated | 2026-03-31 | 12479620000000 |  | 売上高及び金融ビジネス収入 百万円 | 2025年度 2026年3月 |
| jpcrp030000-asr_E01777-000:OperatingProfitLossIFRSKeyFinancialData | consolidated | 2022-03-31 | 1202339000000 |  | 営業利益 百万円 | 2021年度 2022年3月 |
| jpcrp030000-asr_E01777-000:OperatingProfitLossIFRSKeyFinancialData | consolidated | 2023-03-31 | 1302389000000 |  | 営業利益 百万円 | 2022年度 2023年3月 |
| jpcrp030000-asr_E01777-000:OperatingProfitLossIFRSKeyFinancialData | consolidated | 2024-03-31 | 1035255000000 |  | 営業利益 百万円 | 2023年度 2024年3月 |
| jpcrp030000-asr_E01777-000:OperatingProfitLossIFRSKeyFinancialData | consolidated | 2025-03-31 | 1276635000000 |  | 営業利益 百万円 | 2024年度 2025年3月 |
| jpcrp030000-asr_E01777-000:OperatingProfitLossIFRSKeyFinancialData | consolidated | 2026-03-31 | 1447507000000 |  | 営業利益 百万円 | 2025年度 2026年3月 |
| jpcrp_cor:ProfitLossAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 882178000000 | 当期利益又は当期損失（△）：親会社の所有者に帰属（IFRS）、経営指標等 | 当社株主に帰属する当期純利益(損失) 百万円 | 2021年度 2022年3月 |
| jpcrp_cor:ProfitLossAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 1005277000000 | 当期利益又は当期損失（△）：親会社の所有者に帰属（IFRS）、経営指標等 | 当社株主に帰属する当期純利益(損失) 百万円 | 2022年度 2023年3月 |
| jpcrp_cor:ProfitLossAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 970573000000 | 当期利益又は当期損失（△）：親会社の所有者に帰属（IFRS）、経営指標等 | 当社株主に帰属する当期純利益(損失) 百万円 | 2023年度 2024年3月 |
| jpcrp_cor:ProfitLossAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 1141600000000 | 当期利益又は当期損失（△）：親会社の所有者に帰属（IFRS）、経営指標等 | 当社株主に帰属する当期純利益(損失) 百万円 | 2024年度 2025年3月 |
| jpcrp_cor:ProfitLossAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | -326865000000 | 当期利益又は当期損失（△）：親会社の所有者に帰属（IFRS）、経営指標等 | 当社株主に帰属する当期純利益(損失) 百万円 | 2025年度 2026年3月 |
| jpcrp_cor:ComprehensiveIncomeAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 623678000000 | 当期包括利益：親会社の所有者に帰属（IFRS）、経営指標等 | 当社株主に帰属する包括利益 百万円 | 2021年度 2022年3月 |
| jpcrp_cor:ComprehensiveIncomeAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 1087289000000 | 当期包括利益：親会社の所有者に帰属（IFRS）、経営指標等 | 当社株主に帰属する包括利益 百万円 | 2022年度 2023年3月 |
| jpcrp_cor:ComprehensiveIncomeAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 1247301000000 | 当期包括利益：親会社の所有者に帰属（IFRS）、経営指標等 | 当社株主に帰属する包括利益 百万円 | 2023年度 2024年3月 |
| jpcrp_cor:ComprehensiveIncomeAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 941030000000 | 当期包括利益：親会社の所有者に帰属（IFRS）、経営指標等 | 当社株主に帰属する包括利益 百万円 | 2024年度 2025年3月 |
| jpcrp_cor:ComprehensiveIncomeAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 1497997000000 | 当期包括利益：親会社の所有者に帰属（IFRS）、経営指標等 | 当社株主に帰属する包括利益 百万円 | 2025年度 2026年3月 |
| jpcrp_cor:EquityAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 7144471000000 | 親会社の所有者に帰属する持分（IFRS）、経営指標等 | 当社株主に帰属する資本 百万円 | 2021年度 2022年3月 |
| jpcrp_cor:EquityAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 6598537000000 | 親会社の所有者に帰属する持分（IFRS）、経営指標等 | 当社株主に帰属する資本 百万円 | 2022年度 2023年3月 |
| jpcrp_cor:EquityAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 7587177000000 | 親会社の所有者に帰属する持分（IFRS）、経営指標等 | 当社株主に帰属する資本 百万円 | 2023年度 2024年3月 |
| jpcrp_cor:EquityAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 8179745000000 | 親会社の所有者に帰属する持分（IFRS）、経営指標等 | 当社株主に帰属する資本 百万円 | 2024年度 2025年3月 |
| jpcrp_cor:EquityAttributableToOwnersOfParentIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 8119011000000 | 親会社の所有者に帰属する持分（IFRS）、経営指標等 | 当社株主に帰属する資本 百万円 | 2025年度 2026年3月 |
| jpcrp_cor:EquityToAssetRatioIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 1155.13 | １株当たり親会社所有者帰属持分（IFRS）、経営指標等 | 1株当たり当社株主に帰属する資本 円 | 2021年度 2022年3月 |
| jpcrp_cor:EquityToAssetRatioIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 1069.02 | １株当たり親会社所有者帰属持分（IFRS）、経営指標等 | 1株当たり当社株主に帰属する資本 円 | 2022年度 2023年3月 |
| jpcrp_cor:EquityToAssetRatioIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 1242.32 | １株当たり親会社所有者帰属持分（IFRS）、経営指標等 | 1株当たり当社株主に帰属する資本 円 | 2023年度 2024年3月 |
| jpcrp_cor:EquityToAssetRatioIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 1357.63 | １株当たり親会社所有者帰属持分（IFRS）、経営指標等 | 1株当たり当社株主に帰属する資本 円 | 2024年度 2025年3月 |
| jpcrp_cor:EquityToAssetRatioIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 1374.32 | １株当たり親会社所有者帰属持分（IFRS）、経営指標等 | 1株当たり当社株主に帰属する資本 円 | 2025年度 2026年3月 |
| jpcrp_cor:BasicEarningsLossPerShareIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 142.37 | 基本的１株当たり利益又は損失（△）（IFRS）、経営指標等 | 基本的1株当たり当社株主に帰属する当期純利益(損失) 円 | 2021年度 2022年3月 |
| jpcrp_cor:BasicEarningsLossPerShareIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 162.71 | 基本的１株当たり利益又は損失（△）（IFRS）、経営指標等 | 基本的1株当たり当社株主に帰属する当期純利益(損失) 円 | 2022年度 2023年3月 |
| jpcrp_cor:BasicEarningsLossPerShareIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 157.66 | 基本的１株当たり利益又は損失（△）（IFRS）、経営指標等 | 基本的1株当たり当社株主に帰属する当期純利益(損失) 円 | 2023年度 2024年3月 |
| jpcrp_cor:BasicEarningsLossPerShareIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 188.71 | 基本的１株当たり利益又は損失（△）（IFRS）、経営指標等 | 基本的1株当たり当社株主に帰属する当期純利益(損失) 円 | 2024年度 2025年3月 |
| jpcrp_cor:BasicEarningsLossPerShareIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | -54.70 | 基本的１株当たり利益又は損失（△）（IFRS）、経営指標等 | 基本的1株当たり当社株主に帰属する当期純利益(損失) 円 | 2025年度 2026年3月 |
| jpcrp_cor:RatioOfOwnersEquityToGrossAssetsIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 0.234 | 親会社所有者帰属持分比率（IFRS）、経営指標等 | 株主資本比率 % | 2021年度 2022年3月 |
| jpcrp_cor:RatioOfOwnersEquityToGrossAssetsIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 0.212 | 親会社所有者帰属持分比率（IFRS）、経営指標等 | 株主資本比率 % | 2022年度 2023年3月 |
| jpcrp_cor:RatioOfOwnersEquityToGrossAssetsIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 0.222 | 親会社所有者帰属持分比率（IFRS）、経営指標等 | 株主資本比率 % | 2023年度 2024年3月 |
| jpcrp_cor:RatioOfOwnersEquityToGrossAssetsIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 0.232 | 親会社所有者帰属持分比率（IFRS）、経営指標等 | 株主資本比率 % | 2024年度 2025年3月 |
| jpcrp_cor:RatioOfOwnersEquityToGrossAssetsIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 0.518 | 親会社所有者帰属持分比率（IFRS）、経営指標等 | 株主資本比率 % | 2025年度 2026年3月 |
| jpcrp_cor:RateOfReturnOnEquityIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 0.128 | 親会社所有者帰属持分利益率（IFRS）、経営指標等 | 株主資本利益率 % | 2021年度 2022年3月 |
| jpcrp_cor:RateOfReturnOnEquityIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 0.164 | 親会社所有者帰属持分利益率（IFRS）、経営指標等 | 株主資本利益率 % | 2022年度 2023年3月 |
| jpcrp_cor:RateOfReturnOnEquityIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 0.137 | 親会社所有者帰属持分利益率（IFRS）、経営指標等 | 株主資本利益率 % | 2023年度 2024年3月 |
| jpcrp_cor:RateOfReturnOnEquityIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 0.145 | 親会社所有者帰属持分利益率（IFRS）、経営指標等 | 株主資本利益率 % | 2024年度 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 2021年度 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 2022年度 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 2023年度 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 2024年度 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 2025年度 2026年3月 |

### 9984 ソフトバンクグループ（20 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:RevenueIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 6221534000000 | 売上収益（IFRS）、経営指標等 | 会計期間 ／ 売上高 (百万円) | 2022年3月 31日に終了 した1年間 自2021年 4月1日 至2022年 3月31日 |
| jpcrp_cor:RevenueIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 6570439000000 | 売上収益（IFRS）、経営指標等 | 売上高 (百万円) | 2023年3月 31日に終了 した1年間 自2022年 4月1日 至2023年 3月31日 |
| jpcrp_cor:RevenueIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 6756500000000 | 売上収益（IFRS）、経営指標等 | 売上高 (百万円) | 2024年3月 31日に終了 した1年間 自2023年 4月1日 至2024年 3月31日 |
| jpcrp_cor:RevenueIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 7243752000000 | 売上収益（IFRS）、経営指標等 | 売上高 (百万円) | 2025年3月 31日に終了 した1年間 自2024年 4月1日 至2025年 3月31日 |
| jpcrp_cor:RevenueIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 7798650000000 | 売上収益（IFRS）、経営指標等 | 売上高 (百万円) | 2026年3月 31日に終了 した1年間 自2025年 4月1日 至2026年 3月31日 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2022-03-31 | 22435 | 平均臨時雇用人員 | 従業員数 (名) | 2022年3月 31日に終了 した1年間 自2021年 4月1日 至2022年 3月31日 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2023-03-31 | 22684 | 平均臨時雇用人員 | 従業員数 (名) | 2023年3月 31日に終了 した1年間 自2022年 4月1日 至2023年 3月31日 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2024-03-31 | 24474 | 平均臨時雇用人員 | 従業員数 (名) | 2024年3月 31日に終了 した1年間 自2023年 4月1日 至2024年 3月31日 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2025-03-31 | 27106 | 平均臨時雇用人員 | 従業員数 (名) | 2025年3月 31日に終了 した1年間 自2024年 4月1日 至2025年 3月31日 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2026-03-31 | 26957 | 平均臨時雇用人員 | 従業員数 (名) | 2026年3月 31日に終了 した1年間 自2025年 4月1日 至2026年 3月31日 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | non_consolidated | 2022-03-31 | 26 | 平均臨時雇用人員 | 従業員数 (名) | 2021年度 2022年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | non_consolidated | 2023-03-31 | 26 | 平均臨時雇用人員 | 従業員数 (名) | 2022年度 2023年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | non_consolidated | 2024-03-31 | 26 | 平均臨時雇用人員 | 従業員数 (名) | 2023年度 2024年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | non_consolidated | 2025-03-31 | 30 | 平均臨時雇用人員 | 従業員数 (名) | 2024年度 2025年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | non_consolidated | 2026-03-31 | 31 | 平均臨時雇用人員 | 従業員数 (名) | 2025年度 2026年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 0.953 | 株価指数における総利回り | (比較指標:日経平均 株価) (%) | 2021年度 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 0.961 | 株価指数における総利回り | (比較指標:日経平均 株価) (%) | 2022年度 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.384 | 株価指数における総利回り | (比較指標:日経平均 株価) (%) | 2023年度 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.221 | 株価指数における総利回り | (比較指標:日経平均 株価) (%) | 2024年度 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 1.750 | 株価指数における総利回り | (比較指標:日経平均 株価) (%) | 2025年度 2026年3月 |

### 4502 武田薬品工業（20 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:ProfitLossBeforeTaxIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 302571000000 | 税引前利益又は税引前損失（△）（IFRS）、経営指標等 | 税引前当期利益(△は損失) 百万円 | 第145期 2022年3月 |
| jpcrp_cor:ProfitLossBeforeTaxIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 375090000000 | 税引前利益又は税引前損失（△）（IFRS）、経営指標等 | 税引前当期利益(△は損失) 百万円 | 第146期 2023年3月 |
| jpcrp_cor:ProfitLossBeforeTaxIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 52791000000 | 税引前利益又は税引前損失（△）（IFRS）、経営指標等 | 税引前当期利益(△は損失) 百万円 | 第147期 2024年3月 |
| jpcrp_cor:ProfitLossBeforeTaxIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 175084000000 | 税引前利益又は税引前損失（△）（IFRS）、経営指標等 | 税引前当期利益(△は損失) 百万円 | 第148期 2025年3月 |
| jpcrp_cor:ProfitLossBeforeTaxIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | -142355000000 | 税引前利益又は税引前損失（△）（IFRS）、経営指標等 | 税引前当期利益(△は損失) 百万円 | 第149期 2026年3月 |
| jpcrp030000-asr_E00919-000:TotalEquityIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 5683523000000 |  | 資本合計 百万円 | 第145期 2022年3月 |
| jpcrp030000-asr_E00919-000:TotalEquityIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 6354672000000 |  | 資本合計 百万円 | 第146期 2023年3月 |
| jpcrp030000-asr_E00919-000:TotalEquityIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 7274005000000 |  | 資本合計 百万円 | 第147期 2024年3月 |
| jpcrp030000-asr_E00919-000:TotalEquityIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 6935979000000 |  | 資本合計 百万円 | 第148期 2025年3月 |
| jpcrp030000-asr_E00919-000:TotalEquityIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 7430649000000 |  | 資本合計 百万円 | 第149期 2026年3月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 13178018000000 | 総資産額（IFRS）、経営指標等 | 資産合計 百万円 | 第145期 2022年3月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 13957750000000 | 総資産額（IFRS）、経営指標等 | 資産合計 百万円 | 第146期 2023年3月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 15108792000000 | 総資産額（IFRS）、経営指標等 | 資産合計 百万円 | 第147期 2024年3月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 14248344000000 | 総資産額（IFRS）、経営指標等 | 資産合計 百万円 | 第148期 2025年3月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 15511506000000 | 総資産額（IFRS）、経営指標等 | 資産合計 百万円 | 第149期 2026年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第145期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第146期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第147期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第148期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第149期 2026年3月 |

### 8058 三菱商事（22 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:RevenueIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 17264828000000 | 売上収益（IFRS）、経営指標等 | 収益 百万円 | 2021年度 2022年3月 |
| jpcrp_cor:RevenueIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 21571973000000 | 売上収益（IFRS）、経営指標等 | 収益 百万円 | 2022年度 2023年3月 |
| jpcrp_cor:RevenueIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 19567601000000 | 売上収益（IFRS）、経営指標等 | 収益 百万円 | 2023年度 2024年3月 |
| jpcrp_cor:RevenueIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 18617601000000 | 売上収益（IFRS）、経営指標等 | 収益 百万円 | 2024年度 2025年3月 |
| jpcrp_cor:RevenueIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 18915995000000 | 売上収益（IFRS）、経営指標等 | 収益 百万円 | 2025年度 2026年3月 |
| jpcrp030000-asr_E02529-000:GrossProfitIFRSSummaryOfBusinessResults | consolidated | 2022-03-31 | 2150764000000 |  | 売上総利益 〃 | 2021年度 2022年3月 |
| jpcrp030000-asr_E02529-000:GrossProfitIFRSSummaryOfBusinessResults | consolidated | 2023-03-31 | 2559962000000 |  | 売上総利益 〃 | 2022年度 2023年3月 |
| jpcrp030000-asr_E02529-000:GrossProfitIFRSSummaryOfBusinessResults | consolidated | 2024-03-31 | 2359709000000 |  | 売上総利益 〃 | 2023年度 2024年3月 |
| jpcrp030000-asr_E02529-000:GrossProfitIFRSSummaryOfBusinessResults | consolidated | 2025-03-31 | 1836394000000 |  | 売上総利益 〃 | 2024年度 2025年3月 |
| jpcrp030000-asr_E02529-000:GrossProfitIFRSSummaryOfBusinessResults | consolidated | 2026-03-31 | 1655074000000 |  | 売上総利益 〃 | 2025年度 2026年3月 |
| jpcrp030000-asr_E02529-000:RevenuesSummaryOfBusinessResults | non_consolidated | 2022-03-31 | 2017310000000 |  | 収益 百万円 | 2021年度 2022年3月 |
| jpcrp030000-asr_E02529-000:RevenuesSummaryOfBusinessResults | non_consolidated | 2023-03-31 | 2410802000000 |  | 収益 百万円 | 2022年度 2023年3月 |
| jpcrp030000-asr_E02529-000:RevenuesSummaryOfBusinessResults | non_consolidated | 2024-03-31 | 2232852000000 |  | 収益 百万円 | 2023年度 2024年3月 |
| jpcrp030000-asr_E02529-000:RevenuesSummaryOfBusinessResults | non_consolidated | 2025-03-31 | 2123803000000 |  | 収益 百万円 | 2024年度 2025年3月 |
| jpcrp030000-asr_E02529-000:RevenuesSummaryOfBusinessResults | non_consolidated | 2026-03-31 | 1802498000000 |  | 収益 百万円 | 2025年度 2026年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 0.996 | 株価指数における総利回り | (比較指標:TOPIX) % | 2021年度 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.025 | 株価指数における総利回り | (比較指標:TOPIX) % | 2022年度 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.417 | 株価指数における総利回り | (比較指標:TOPIX) % | 2023年度 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.361 | 株価指数における総利回り | (比較指標:TOPIX) % | 2024年度 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 1.790 | 株価指数における総利回り | (比較指標:TOPIX) % | 2025年度 2026年3月 |
| jppfs_cor:OperatingIncome | non_consolidated | 2025-03-31 | -187155000000 | 営業利益又は営業損失（△） | 営業損失(△) | 2024年度(自 2024年4月1日 至 2025年3月31日) |
| jppfs_cor:OperatingIncome | non_consolidated | 2026-03-31 | -187482000000 | 営業利益又は営業損失（△） | 営業損失(△) | (単位:百万円) 2025年度(自 2025年4月1日 至 2026年3月31日) |

### 2914 日本たばこ産業（17 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp030000-asr_E00492-000:TotalEquityIFRSSummaryOfBusinessResults | consolidated | 2021-12-31 | 2886081000000 |  | 資本合計 (百万円) | 第37期 2021年12月 |
| jpcrp030000-asr_E00492-000:TotalEquityIFRSSummaryOfBusinessResults | consolidated | 2022-12-31 | 3616761000000 |  | 資本合計 (百万円) | 第38期 2022年12月 |
| jpcrp030000-asr_E00492-000:TotalEquityIFRSSummaryOfBusinessResults | consolidated | 2023-12-31 | 3912491000000 |  | 資本合計 (百万円) | 第39期 2023年12月 |
| jpcrp030000-asr_E00492-000:TotalEquityIFRSSummaryOfBusinessResults | consolidated | 2024-12-31 | 3848727000000 |  | 資本合計 (百万円) | 第40期 2024年12月 |
| jpcrp030000-asr_E00492-000:TotalEquityIFRSSummaryOfBusinessResults | consolidated | 2025-12-31 | 4115389000000 |  | 資本合計 (百万円) | 第41期 2025年12月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2021-12-31 | 5774209000000 | 総資産額（IFRS）、経営指標等 | 資産合計 (百万円) | 第37期 2021年12月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2022-12-31 | 6548078000000 | 総資産額（IFRS）、経営指標等 | 資産合計 (百万円) | 第38期 2022年12月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2023-12-31 | 7282097000000 | 総資産額（IFRS）、経営指標等 | 資産合計 (百万円) | 第39期 2023年12月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2024-12-31 | 8370732000000 | 総資産額（IFRS）、経営指標等 | 資産合計 (百万円) | 第40期 2024年12月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2025-12-31 | 8419240000000 | 総資産額（IFRS）、経営指標等 | 資産合計 (百万円) | 第41期 2025年12月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2021-12-31 | 1.127 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第37期 2021年12月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-12-31 | 1.100 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第38期 2022年12月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-12-31 | 1.411 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第39期 2023年12月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-12-31 | 1.699 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第40期 2024年12月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-12-31 | 2.132 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第41期 2025年12月 |
| jppfs_cor:OperatingIncome | non_consolidated | 2024-12-31 | -6076000000 | 営業利益又は営業損失（△） | 営業損失(△) | 前事業年度 (自 2024年1月1日 至 2024年12月31日) |
| jppfs_cor:OperatingIncome | non_consolidated | 2025-12-31 | -6090000000 | 営業利益又は営業損失（△） | 営業損失(△) | (単位:百万円) 当事業年度 (自 2025年1月1日 至 2025年12月31日) |

### 9983 ファーストリテイリング（15 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp030000-asr_E03217-000:OperatingIncomeIFRSSummaryOfBusinessResults | consolidated | 2022-08-31 | 297325000000 |  | 営業利益 (百万円) | 第61期 2022年8月 |
| jpcrp030000-asr_E03217-000:OperatingIncomeIFRSSummaryOfBusinessResults | consolidated | 2023-08-31 | 381090000000 |  | 営業利益 (百万円) | 第62期 2023年8月 |
| jpcrp030000-asr_E03217-000:OperatingIncomeIFRSSummaryOfBusinessResults | consolidated | 2024-08-31 | 500904000000 |  | 営業利益 (百万円) | 第63期 2024年8月 |
| jpcrp030000-asr_E03217-000:OperatingIncomeIFRSSummaryOfBusinessResults | consolidated | 2025-08-31 | 564265000000 |  | 営業利益 (百万円) | 第64期 2025年8月 |
| jpcrp030000-asr_E03217-000:OperatingIncomeIFRSSummaryOfBusinessResults | consolidated | 2026-08-31 | 743128000000 |  | 営業利益 (百万円) | 第65期 2026年8月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2022-08-31 | 3183762000000 | 総資産額（IFRS）、経営指標等 | 資産合計 (百万円) | 第61期 2022年8月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2023-08-31 | 3303694000000 | 総資産額（IFRS）、経営指標等 | 資産合計 (百万円) | 第62期 2023年8月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2024-08-31 | 3587565000000 | 総資産額（IFRS）、経営指標等 | 資産合計 (百万円) | 第63期 2024年8月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2025-08-31 | 3859353000000 | 総資産額（IFRS）、経営指標等 | 資産合計 (百万円) | 第64期 2025年8月 |
| jpcrp_cor:TotalAssetsIFRSSummaryOfBusinessResults | consolidated | 2026-08-31 | 4549464000000 | 総資産額（IFRS）、経営指標等 | 資産合計 (百万円) | 第65期 2026年8月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-08-31 | 1.025 | 株価指数における総利回り | (比較指標:配当込み TOPIX) (%) | 第61期 2022年8月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-08-31 | 1.252 | 株価指数における総利回り | (比較指標:配当込み TOPIX) (%) | 第62期 2023年8月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-08-31 | 1.489 | 株価指数における総利回り | (比較指標:配当込み TOPIX) (%) | 第63期 2024年8月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-08-31 | 1.731 | 株価指数における総利回り | (比較指標:配当込み TOPIX) (%) | 第64期 2025年8月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-08-31 | 2.393 | 株価指数における総利回り | (比較指標:配当込み TOPIX) (%) | 第65期 2026年8月 |

### 4063 信越化学工業（5 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第145期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第146期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第147期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第148期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第149期 2026年3月 |

### 6861 キーエンス（5 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-20 | 0.969 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第53期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-20 | 1.006 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第54期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-20 | 1.471 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第55期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-20 | 1.530 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第56期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-20 | 2.024 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第57期 2026年3月 |

### 9020 東日本旅客鉄道（10 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2022-03-31 | 25076 | 平均臨時雇用人員 | [ほか、臨時従業員数] (人) | 第35期 2022年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2023-03-31 | 24190 | 平均臨時雇用人員 | [ほか、臨時従業員数] (人) | 第36期 2023年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2024-03-31 | 23304 | 平均臨時雇用人員 | [ほか、臨時従業員数] (人) | 第37期 2024年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2025-03-31 | 21775 | 平均臨時雇用人員 | [ほか、臨時従業員数] (人) | 第38期 2025年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2026-03-31 | 20629 | 平均臨時雇用人員 | [ほか、臨時従業員数] (人) | 第39期 2026年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第35期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第36期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第37期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第38期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第39期 2026年3月 |

### 1925 大和ハウス工業（5 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第83期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第84期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第85期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第86期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第87期 2026年3月 |

### 8801 三井不動産（5 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第110期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第111期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第112期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第113期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第114期 2026年3月 |

### 9502 中部電力（5 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | 株主総利回り(比較指標:TOPIX(配当込み)) (%) | 第98期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | 株主総利回り(比較指標:TOPIX(配当込み)) (%) | 第99期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | 株主総利回り(比較指標:TOPIX(配当込み)) (%) | 第100期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | 株主総利回り(比較指標:TOPIX(配当込み)) (%) | 第101期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | 株主総利回り(比較指標:TOPIX(配当込み)) (%) | 第102期 2026年3月 |

### 4385 メルカリ（5 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-06-30 | 0.986 | 株価指数における総利回り | (比較指標:TOPIX) (%) | 第10期 2022年6月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-06-30 | 1.239 | 株価指数における総利回り | (比較指標:TOPIX) (%) | 第11期 2023年6月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-06-30 | 1.556 | 株価指数における総利回り | (比較指標:TOPIX) (%) | 第12期 2024年6月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-06-30 | 1.620 | 株価指数における総利回り | (比較指標:TOPIX) (%) | 第13期 2025年6月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-06-30 | 2.321 | 株価指数における総利回り | (比較指標:TOPIX) (%) | 第14期 2026年6月 |

### 9101 日本郵船（5 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第135期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第136期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第137期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第138期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:配当込みTOPIX) (%) | 第139期 2026年3月 |

### 7751 キヤノン（10 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2021-12-31 | 0.079 | 株主資本利益率（US GAAP）、経営指標等 | 株主資本 当社株主に帰属する 当期純利益率 (%) | 第121期 2021年12月 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2022-12-31 | 0.081 | 株主資本利益率（US GAAP）、経営指標等 | 株主資本 当社株主に帰属する 当期純利益率 (%) | 第122期 2022年12月 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2023-12-31 | 0.082 | 株主資本利益率（US GAAP）、経営指標等 | 株主資本 当社株主に帰属する 当期純利益率 (%) | 第123期 2023年12月 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2024-12-31 | 0.048 | 株主資本利益率（US GAAP）、経営指標等 | 株主資本 当社株主に帰属する 当期純利益率 (%) | 第124期 2024年12月 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2025-12-31 | 0.097 | 株主資本利益率（US GAAP）、経営指標等 | 株主資本 当社株主に帰属する 当期純利益率 (%) | 第125期 2025年12月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2021-12-31 | 1.126 | 株価指数における総利回り | (比較指標: 配当込みTOPIX) (%) | 第121期 2021年12月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-12-31 | 1.097 | 株価指数における総利回り | (比較指標: 配当込みTOPIX) (%) | 第122期 2022年12月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-12-31 | 1.389 | 株価指数における総利回り | (比較指標: 配当込みTOPIX) (%) | 第123期 2023年12月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-12-31 | 1.655 | 株価指数における総利回り | (比較指標: 配当込みTOPIX) (%) | 第124期 2024年12月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-12-31 | 2.038 | 株価指数における総利回り | (比較指標: 配当込みTOPIX) (%) | 第125期 2025年12月 |

### 8604 野村ホールディングス（30 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults | consolidated | 2022-03-31 | 1593999000000 | 売上高（US GAAP）、経営指標等 | 収益合計 (百万円) | 第118期 2022年3月 |
| jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults | consolidated | 2023-03-31 | 2486726000000 | 売上高（US GAAP）、経営指標等 | 収益合計 (百万円) | 第119期 2023年3月 |
| jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults | consolidated | 2024-03-31 | 4157294000000 | 売上高（US GAAP）、経営指標等 | 収益合計 (百万円) | 第120期 2024年3月 |
| jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults | consolidated | 2025-03-31 | 4736743000000 | 売上高（US GAAP）、経営指標等 | 収益合計 (百万円) | 第121期 2025年3月 |
| jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults | consolidated | 2026-03-31 | 4758486000000 | 売上高（US GAAP）、経営指標等 | 収益合計 (百万円) | 第122期 2026年3月 |
| jpcrp030000-asr_E03752-000:NetRevenueSummaryOfBusinessResults | consolidated | 2022-03-31 | 1363890000000 |  | 収益合計 (金融費用控除後) (百万円) | 第118期 2022年3月 |
| jpcrp030000-asr_E03752-000:NetRevenueSummaryOfBusinessResults | consolidated | 2023-03-31 | 1335577000000 |  | 収益合計 (金融費用控除後) (百万円) | 第119期 2023年3月 |
| jpcrp030000-asr_E03752-000:NetRevenueSummaryOfBusinessResults | consolidated | 2024-03-31 | 1562000000000 |  | 収益合計 (金融費用控除後) (百万円) | 第120期 2024年3月 |
| jpcrp030000-asr_E03752-000:NetRevenueSummaryOfBusinessResults | consolidated | 2025-03-31 | 1892485000000 |  | 収益合計 (金融費用控除後) (百万円) | 第121期 2025年3月 |
| jpcrp030000-asr_E03752-000:NetRevenueSummaryOfBusinessResults | consolidated | 2026-03-31 | 2167713000000 |  | 収益合計 (金融費用控除後) (百万円) | 第122期 2026年3月 |
| jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults | consolidated | 2022-03-31 | 3316408000000 | 現金及び現金同等物（US GAAP）、経営指標等 | 現金、現金同等物、制限付き現金および制限付き現金同等物の期末残高 (百万円) | 第118期 2022年3月 |
| jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults | consolidated | 2023-03-31 | 3820852000000 | 現金及び現金同等物（US GAAP）、経営指標等 | 現金、現金同等物、制限付き現金および制限付き現金同等物の期末残高 (百万円) | 第119期 2023年3月 |
| jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults | consolidated | 2024-03-31 | 4299022000000 | 現金及び現金同等物（US GAAP）、経営指標等 | 現金、現金同等物、制限付き現金および制限付き現金同等物の期末残高 (百万円) | 第120期 2024年3月 |
| jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults | consolidated | 2025-03-31 | 4425441000000 | 現金及び現金同等物（US GAAP）、経営指標等 | 現金、現金同等物、制限付き現金および制限付き現金同等物の期末残高 (百万円) | 第121期 2025年3月 |
| jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults | consolidated | 2026-03-31 | 4318722000000 | 現金及び現金同等物（US GAAP）、経営指標等 | 現金、現金同等物、制限付き現金および制限付き現金同等物の期末残高 (百万円) | 第122期 2026年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2022-03-31 | 4339 | 平均臨時雇用人員 | [外、平均臨時従業員数] (人) [ | 第118期 2022年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2023-03-31 | 4420 | 平均臨時雇用人員 | [外、平均臨時従業員数] (人) [ | 第119期 2023年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2024-03-31 | 4234 | 平均臨時雇用人員 | [外、平均臨時従業員数] (人) [ | 第120期 2024年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2025-03-31 | 4268 | 平均臨時雇用人員 | [外、平均臨時従業員数] (人) [ | 第121期 2025年3月 |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2026-03-31 | 4105 | 平均臨時雇用人員 | [外、平均臨時従業員数] (人) [ | 第122期 2026年3月 |
| jpcrp030000-asr_E03752-000:DividendOnShareholdersEquitySummaryOfBusinessResults | non_consolidated | 2022-03-31 | 0.0264 |  | 自己資本配当率 (%) | 第118期 2022年3月 |
| jpcrp030000-asr_E03752-000:DividendOnShareholdersEquitySummaryOfBusinessResults | non_consolidated | 2023-03-31 | 0.0198 |  | 自己資本配当率 (%) | 第119期 2023年3月 |
| jpcrp030000-asr_E03752-000:DividendOnShareholdersEquitySummaryOfBusinessResults | non_consolidated | 2024-03-31 | 0.0270 |  | 自己資本配当率 (%) | 第120期 2024年3月 |
| jpcrp030000-asr_E03752-000:DividendOnShareholdersEquitySummaryOfBusinessResults | non_consolidated | 2025-03-31 | 0.0654 |  | 自己資本配当率 (%) | 第121期 2025年3月 |
| jpcrp030000-asr_E03752-000:DividendOnShareholdersEquitySummaryOfBusinessResults | non_consolidated | 2026-03-31 | 0.0600 |  | 自己資本配当率 (%) | 第122期 2026年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | [外、平均臨時従業員数] (人) [ ／ (比較指標:配当込みTOPIX) (%) ( | 第118期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | [外、平均臨時従業員数] (人) [ - ] [ ／ (比較指標:配当込みTOPIX) (%) ( | 第119期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | [外、平均臨時従業員数] (人) [ - ] [ - ] [ ／ (比較指標:配当込みTOPIX) (%) ( | 第120期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | [外、平均臨時従業員数] (人) [ - ] [ - ] [ - ] [ ／ (比較指標:配当込みTOPIX) (%) ( | 第121期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | [外、平均臨時従業員数] (人) [ - ] [ - ] [ - ] [ - ] [ ／ (比較指標:配当込みTOPIX) (%) ( | 第122期 2026年3月 |

### 8591 オリックス（20 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults | consolidated | 2022-03-31 | 2508043000000 | 売上高（US GAAP）、経営指標等 | 営業収益 (百万円) | 第59期 2022年3月期 |
| jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults | consolidated | 2023-03-31 | 2663659000000 | 売上高（US GAAP）、経営指標等 | 営業収益 (百万円) | 第60期 2023年3月期 |
| jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults | consolidated | 2024-03-31 | 2814361000000 | 売上高（US GAAP）、経営指標等 | 営業収益 (百万円) | 第61期 2024年3月期 |
| jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults | consolidated | 2025-03-31 | 2874821000000 | 売上高（US GAAP）、経営指標等 | 営業収益 (百万円) | 第62期 2025年3月期 |
| jpcrp_cor:RevenuesUSGAAPSummaryOfBusinessResults | consolidated | 2026-03-31 | 3330831000000 | 売上高（US GAAP）、経営指標等 | 営業収益 (百万円) | 第63期 2026年3月期 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2022-03-31 | 0.100 | 株主資本利益率（US GAAP）、経営指標等 | 当社株主資本・当社株主に 帰属する当期純利益率 (%) | 第59期 2022年3月期 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2023-03-31 | 0.085 | 株主資本利益率（US GAAP）、経営指標等 | 当社株主資本・当社株主に 帰属する当期純利益率 (%) | 第60期 2023年3月期 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2024-03-31 | 0.092 | 株主資本利益率（US GAAP）、経営指標等 | 当社株主資本・当社株主に 帰属する当期純利益率 (%) | 第61期 2024年3月期 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2025-03-31 | 0.088 | 株主資本利益率（US GAAP）、経営指標等 | 当社株主資本・当社株主に 帰属する当期純利益率 (%) | 第62期 2025年3月期 |
| jpcrp_cor:RateOfReturnOnEquityUSGAAPSummaryOfBusinessResults | consolidated | 2026-03-31 | 0.104 | 株主資本利益率（US GAAP）、経営指標等 | 当社株主資本・当社株主に 帰属する当期純利益率 (%) | 第63期 2026年3月期 |
| jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults | consolidated | 2022-03-31 | 1091812000000 | 現金及び現金同等物（US GAAP）、経営指標等 | 現金、現金等価物および 使途制限付現金期末残高 (百万円) | 第59期 2022年3月期 |
| jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults | consolidated | 2023-03-31 | 1366908000000 | 現金及び現金同等物（US GAAP）、経営指標等 | 現金、現金等価物および 使途制限付現金期末残高 (百万円) | 第60期 2023年3月期 |
| jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults | consolidated | 2024-03-31 | 1185307000000 | 現金及び現金同等物（US GAAP）、経営指標等 | 現金、現金等価物および 使途制限付現金期末残高 (百万円) | 第61期 2024年3月期 |
| jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults | consolidated | 2025-03-31 | 1321983000000 | 現金及び現金同等物（US GAAP）、経営指標等 | 現金、現金等価物および 使途制限付現金期末残高 (百万円) | 第62期 2025年3月期 |
| jpcrp_cor:CashAndCashEquivalentsUSGAAPSummaryOfBusinessResults | consolidated | 2026-03-31 | 1451099000000 | 現金及び現金同等物（US GAAP）、経営指標等 | 現金、現金等価物および 使途制限付現金期末残高 (百万円) | 第63期 2026年3月期 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第59期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第60期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第61期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第62期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第63期 2026年3月 |

### 8316 三井住友フィナンシャルグループ（10 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2022-03-31 | 10635 | 平均臨時雇用人員 | 従業員数 [外、平均臨時従業員数] 人 | 2021年度 (自2021年4月1日至2022年3月31日) |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2023-03-31 | 9793 | 平均臨時雇用人員 | 従業員数 [外、平均臨時従業員数] 人 | 2022年度 (自2022年4月1日至2023年3月31日) |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2024-03-31 | 9647 | 平均臨時雇用人員 | 従業員数 [外、平均臨時従業員数] 人 | 2023年度 (自2023年4月1日至2024年3月31日) |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2025-03-31 | 9002 | 平均臨時雇用人員 | 従業員数 [外、平均臨時従業員数] 人 | 2024年度 (自2024年4月1日至2025年3月31日) |
| jpcrp_cor:AverageNumberOfTemporaryWorkers | consolidated | 2026-03-31 | 8096 | 平均臨時雇用人員 | 従業員数 [外、平均臨時従業員数] 人 | 2025年度 (自2025年4月1日至2026年3月31日) |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.0199 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第20期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.0792 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第21期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.5253 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第22期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.5017 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第23期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.0220 | 株価指数における総利回り | (比較指標:配当込みTOPIX) % | 第24期 2026年3月 |

### 8766 東京海上ホールディングス（12 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp030000-asr_E03847-000:InsuranceRevenueIFRSKeyFinancialData | consolidated | 2025-03-31 | 7396221000000 |  | 保険収益 (百万円) - | 国際財務報告基準 第23期 2025年3月 |
| jpcrp030000-asr_E03847-000:InsuranceRevenueIFRSKeyFinancialData | consolidated | 2026-03-31 | 7693560000000 |  | 保険収益 (百万円) - | 国際財務報告基準 第24期 2026年3月 |
| jpcrp030000-asr_E03847-000:NumberOfEmployeesJapanGAAPKeyFinancialData | consolidated | 2022-03-31 | 43048 |  | 従業員数 (人) | 日本基準 第20期 2022年3月 |
| jpcrp030000-asr_E03847-000:NumberOfEmployeesJapanGAAPKeyFinancialData | consolidated | 2023-03-31 | 43217 |  | 従業員数 (人) | 日本基準 第21期 2023年3月 |
| jpcrp030000-asr_E03847-000:NumberOfEmployeesJapanGAAPKeyFinancialData | consolidated | 2024-03-31 | 43870 |  | 従業員数 (人) | 日本基準 第22期 2024年3月 |
| jpcrp030000-asr_E03847-000:NumberOfEmployeesJapanGAAPKeyFinancialData | consolidated | 2025-03-31 | 51436 |  | 従業員数 (人) | 日本基準 第23期 2025年3月 |
| jpcrp030000-asr_E03847-000:NumberOfEmployeesJapanGAAPKeyFinancialData | consolidated | 2026-03-31 | 51717 |  | 従業員数 (人) | 日本基準 第24期 2026年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.02 | 株価指数における総利回り | (比較指標:TOPIX(配当込)) (%) (%) | 第20期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.08 | 株価指数における総利回り | (比較指標:TOPIX(配当込)) (%) (%) | 第21期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.53 | 株価指数における総利回り | (比較指標:TOPIX(配当込)) (%) (%) | 第22期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.50 | 株価指数における総利回り | (比較指標:TOPIX(配当込)) (%) (%) | 第23期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.02 | 株価指数における総利回り | (比較指標:TOPIX(配当込)) (%) (%) | 第24期 2026年3月 |

### 8750 第一生命ホールディングス（30 件）

| 要素 ID | 範囲 | 期末日 | 値 | CSV の項目名 | HTML の行の見出し | HTML の列の見出し |
|---|---|---|---|---|---|---|
| jpcrp030000-asr_E06141-000:PremiumAndOtherIncomeSummaryOfBusinessResults | consolidated | 2022-03-31 | 5291973000000 |  | 保険料等収入 (百万円) | 第120期 2022年3月 |
| jpcrp030000-asr_E06141-000:PremiumAndOtherIncomeSummaryOfBusinessResults | consolidated | 2023-03-31 | 6654426000000 |  | 保険料等収入 (百万円) | 第121期 2023年3月 |
| jpcrp030000-asr_E06141-000:PremiumAndOtherIncomeSummaryOfBusinessResults | consolidated | 2024-03-31 | 7526357000000 |  | 保険料等収入 (百万円) | 第122期 2024年3月 |
| jpcrp030000-asr_E06141-000:PremiumAndOtherIncomeSummaryOfBusinessResults | consolidated | 2025-03-31 | 6799366000000 |  | 保険料等収入 (百万円) | 第123期 2025年3月 |
| jpcrp030000-asr_E06141-000:PremiumAndOtherIncomeSummaryOfBusinessResults | consolidated | 2026-03-31 | 6944066000000 |  | 保険料等収入 (百万円) | 第124期 2026年3月 |
| jpcrp030000-asr_E06141-000:InvestmentIncomeSummaryOfBusinessResults | consolidated | 2022-03-31 | 2551112000000 |  | 資産運用収益 (百万円) | 第120期 2022年3月 |
| jpcrp030000-asr_E06141-000:InvestmentIncomeSummaryOfBusinessResults | consolidated | 2023-03-31 | 2280869000000 |  | 資産運用収益 (百万円) | 第121期 2023年3月 |
| jpcrp030000-asr_E06141-000:InvestmentIncomeSummaryOfBusinessResults | consolidated | 2024-03-31 | 3033982000000 |  | 資産運用収益 (百万円) | 第122期 2024年3月 |
| jpcrp030000-asr_E06141-000:InvestmentIncomeSummaryOfBusinessResults | consolidated | 2025-03-31 | 2528416000000 |  | 資産運用収益 (百万円) | 第123期 2025年3月 |
| jpcrp030000-asr_E06141-000:InvestmentIncomeSummaryOfBusinessResults | consolidated | 2026-03-31 | 3735313000000 |  | 資産運用収益 (百万円) | 第124期 2026年3月 |
| jpcrp030000-asr_E06141-000:BenefitsAndClaimsSummaryOfBusinessResults | consolidated | 2022-03-31 | 5855703000000 |  | 保険金等支払金 (百万円) | 第120期 2022年3月 |
| jpcrp030000-asr_E06141-000:BenefitsAndClaimsSummaryOfBusinessResults | consolidated | 2023-03-31 | 6548179000000 |  | 保険金等支払金 (百万円) | 第121期 2023年3月 |
| jpcrp030000-asr_E06141-000:BenefitsAndClaimsSummaryOfBusinessResults | consolidated | 2024-03-31 | 6756863000000 |  | 保険金等支払金 (百万円) | 第122期 2024年3月 |
| jpcrp030000-asr_E06141-000:BenefitsAndClaimsSummaryOfBusinessResults | consolidated | 2025-03-31 | 6581327000000 |  | 保険金等支払金 (百万円) | 第123期 2025年3月 |
| jpcrp030000-asr_E06141-000:BenefitsAndClaimsSummaryOfBusinessResults | consolidated | 2026-03-31 | 6447114000000 |  | 保険金等支払金 (百万円) | 第124期 2026年3月 |
| jpcrp030000-asr_E06141-000:ProvisionForReserveForPolicyholderDividendsSummaryOfBusinessResults | consolidated | 2022-03-31 | 87500000000 |  | 契約者配当準備金繰入額 (百万円) | 第120期 2022年3月 |
| jpcrp030000-asr_E06141-000:ProvisionForReserveForPolicyholderDividendsSummaryOfBusinessResults | consolidated | 2023-03-31 | 95000000000 |  | 契約者配当準備金繰入額 (百万円) | 第121期 2023年3月 |
| jpcrp030000-asr_E06141-000:ProvisionForReserveForPolicyholderDividendsSummaryOfBusinessResults | consolidated | 2024-03-31 | 87500000000 |  | 契約者配当準備金繰入額 (百万円) | 第122期 2024年3月 |
| jpcrp030000-asr_E06141-000:ProvisionForReserveForPolicyholderDividendsSummaryOfBusinessResults | consolidated | 2025-03-31 | 100000000000 |  | 契約者配当準備金繰入額 (百万円) | 第123期 2025年3月 |
| jpcrp030000-asr_E06141-000:ProvisionForReserveForPolicyholderDividendsSummaryOfBusinessResults | consolidated | 2026-03-31 | 107500000000 |  | 契約者配当準備金繰入額 (百万円) | 第124期 2026年3月 |
| jpcrp030000-asr_E06141-000:NumberOfEmployeeOfficeStaffSummaryOfBusinessResults | non_consolidated | 2022-03-31 | 801 |  | 従業員数 (名) | 第120期 2022年3月 |
| jpcrp030000-asr_E06141-000:NumberOfEmployeeOfficeStaffSummaryOfBusinessResults | non_consolidated | 2023-03-31 | 801 |  | 従業員数 (名) | 第121期 2023年3月 |
| jpcrp030000-asr_E06141-000:NumberOfEmployeeOfficeStaffSummaryOfBusinessResults | non_consolidated | 2024-03-31 | 895 |  | 従業員数 (名) | 第122期 2024年3月 |
| jpcrp030000-asr_E06141-000:NumberOfEmployeeOfficeStaffSummaryOfBusinessResults | non_consolidated | 2025-03-31 | 490 |  | 従業員数 (名) | 第123期 2025年3月 |
| jpcrp030000-asr_E06141-000:NumberOfEmployeeOfficeStaffSummaryOfBusinessResults | non_consolidated | 2026-03-31 | 702 |  | 従業員数 (名) | 第124期 2026年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2022-03-31 | 1.020 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第120期 2022年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2023-03-31 | 1.079 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第121期 2023年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2024-03-31 | 1.525 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第122期 2024年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2025-03-31 | 1.502 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第123期 2025年3月 |
| jpcrp_cor:TotalReturnOnSharePriceIndex | non_consolidated | 2026-03-31 | 2.022 | 株価指数における総利回り | (比較指標:TOPIX(配当込み)) (%) | 第124期 2026年3月 |

## 会社独自の要素の英語ラベル（提出者別タクソノミの _lab-en.xml から）

| 証券コード | 要素 ID | label_en |
|---|---|---|
| 7203 | jpcrp030000-asr_E02144-000:OperatingRevenuesIFRSKeyFinancialData | Operating revenues |
| 7203 | jpcrp030000-asr_E02144-000:NumberOfEmployeesIFRSSummaryOfBusinessResults | Number of employees |
| 7203 | jpcrp030000-asr_E02144-000:AverageNumberOfTemporaryWorkersIFRSSummaryOfBusinessResults | Average number of temporary workers |
| 6758 | jpcrp030000-asr_E01777-000:SalesAndFinancialServicesRevenueIFRSKeyFinancialData | Sales and financial services revenue |
| 6758 | jpcrp030000-asr_E01777-000:OperatingProfitLossIFRSKeyFinancialData | Operating profit (loss) |
| 4502 | jpcrp030000-asr_E00919-000:TotalEquityIFRSSummaryOfBusinessResults | Total equity |
| 8058 | jpcrp030000-asr_E02529-000:GrossProfitIFRSSummaryOfBusinessResults | Gross profit |
| 8058 | jpcrp030000-asr_E02529-000:RevenuesSummaryOfBusinessResults | Revenues |
| 2914 | jpcrp030000-asr_E00492-000:TotalEquityIFRSSummaryOfBusinessResults | Total equity |
| 9983 | jpcrp030000-asr_E03217-000:OperatingIncomeIFRSSummaryOfBusinessResults | Operating income |
| 8604 | jpcrp030000-asr_E03752-000:NetRevenueSummaryOfBusinessResults | Net Revenue |
| 8604 | jpcrp030000-asr_E03752-000:DividendOnShareholdersEquitySummaryOfBusinessResults | Dividend on shareholders' equity |
| 8766 | jpcrp030000-asr_E03847-000:InsuranceRevenueIFRSKeyFinancialData | Insurance revenue |
| 8766 | jpcrp030000-asr_E03847-000:NumberOfEmployeesJapanGAAPKeyFinancialData | Number of employees |
| 8750 | jpcrp030000-asr_E06141-000:PremiumAndOtherIncomeSummaryOfBusinessResults | Premium and other income |
| 8750 | jpcrp030000-asr_E06141-000:InvestmentIncomeSummaryOfBusinessResults | Investment income |
| 8750 | jpcrp030000-asr_E06141-000:BenefitsAndClaimsSummaryOfBusinessResults | Benefits and claims |
| 8750 | jpcrp030000-asr_E06141-000:ProvisionForReserveForPolicyholderDividendsSummaryOfBusinessResults | Provision for reserve for policyholder dividends |
| 8750 | jpcrp030000-asr_E06141-000:NumberOfEmployeeOfficeStaffSummaryOfBusinessResults | Number of employee (office staff) |
