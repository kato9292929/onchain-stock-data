"""
Build lib/edinet-summary-elements.json from the FSA's EDINET taxonomy element lists (2026 taxonomy, published
2025-11-11 at https://www.fsa.go.jp/search/20251111.html):

  1e_ElementList.xlsx      sheet "9" = 第三号様式 有価証券報告書: every element under 主要な経営指標等の推移
                           (SummaryOfBusinessResultsHeading … up to 沿革), with the standard Japanese and English labels.
  1f_AccountList.xlsx      jppfs_cor:OperatingIncome (J-GAAP 営業利益)
  1g_IFRS_ElementList.xlsx jpigp_cor:OperatingProfitLossIFRS (IFRS 営業利益)

Usage: python3 -I scripts/taxonomy/build-summary-elements.py <dir with the three xlsx> > lib/edinet-summary-elements.json
Nothing is hand-picked: the summary set is the taxonomy's own section, and every label is the taxonomy's.
"""
import json, sys, os, openpyxl

d = sys.argv[1]
wb = openpyxl.load_workbook(os.path.join(d, "1e_ElementList.xlsx"), read_only=True)
rows = list(wb["9"].iter_rows(values_only=True))
i0 = next(i for i, r in enumerate(rows) if r[8] == "SummaryOfBusinessResultsHeading")
summary = {}
for r in rows[i0 + 1:]:
    if r[0] and r[13] == "true" and str(r[8]).endswith("Heading") and not any(k in r[0] for k in ["経営指標", "連結", "提出会社"]):
        break  # next section (沿革)
    if r[0] or r[13] != "false":
        continue
    key = f"{r[7]}:{r[8]}"
    summary.setdefault(key, {
        "element_id": key, "label_ja": r[1], "label_en": r[3],
        "item_type": str(r[9]).split(":")[-1], "period_type": r[11],
    })

def find(path, prefix, name):
    w = openpyxl.load_workbook(path, read_only=True)
    for ws in w.worksheets:
        for r in ws.iter_rows(values_only=True):
            if r and prefix in r and name in r:
                i = r.index(name)
                # columns: … 標準ラベル（日本語）, 冗長ラベル（日本語）, 標準ラベル（英語）, 冗長ラベル（英語）, 用途…, 用途…(英), prefix, name, type
                p = r.index(prefix)
                return {"element_id": f"{prefix}:{name}", "label_ja": r[p - 6], "label_en": r[p - 4],
                        "item_type": str(r[i + 1]).split(":")[-1], "period_type": "duration"}
    raise SystemExit(f"not found: {prefix}:{name}")

operating = [
    find(os.path.join(d, "1f_AccountList.xlsx"), "jppfs_cor", "OperatingIncome"),
    find(os.path.join(d, "1g_IFRS_ElementList.xlsx"), "jpigp_cor", "OperatingProfitLossIFRS"),
]
json.dump({
    "source": "EDINET taxonomy 2026 (FSA, 2025-11-11): 1e_ElementList.xlsx sheet 9, 1f_AccountList.xlsx, 1g_IFRS_ElementList.xlsx",
    "summary_of_business_results": list(summary.values()),
    "operating_income": operating,
}, sys.stdout, ensure_ascii=False, indent=1)
