"""
Build lib/edinet-form-elements.json from the FSA's EDINET taxonomy element list (1e_ElementList.xlsx, 2026 taxonomy,
https://www.fsa.go.jp/search/20251111.html): every non-abstract element of the forms below, with its standard
Japanese and English labels and its type. Nothing is hand-picked or translated.

  sheet 15  臨時報告書 (jpcrp050300-esr)            sheet 27  自己株券買付状況報告書 (jpcrp170000-sbr)
  sheet 61-63  発行者による公開買付 (jptoi)         sheet 64-68  発行者以外の者による公開買付 (jptoo)

Usage: python3 -I scripts/taxonomy/build-form-elements.py <dir with 1e_ElementList.xlsx> > lib/edinet-form-elements.json
"""
import json, os, sys, openpyxl

wb = openpyxl.load_workbook(os.path.join(sys.argv[1], "1e_ElementList.xlsx"), read_only=True)
sheets = {"15": "esr", "27": "sbr", "61": "toi-ton", "62": "toi-wto", "63": "toi-tor",
          "64": "too-ton", "65": "too-pst", "66": "too-wto", "67": "too-tor", "68": "too-toa"}
out = {}
for sh, form in sheets.items():
    for r in list(wb[sh].iter_rows(values_only=True))[2:]:
        if not r or r[13] != "false" or not r[7] or not r[8]:
            continue
        key = f"{r[7]}:{r[8]}"
        e = out.setdefault(key, {"label_ja": r[1] or r[0], "label_en": r[3], "type": str(r[9]).split(":")[-1], "forms": []})
        if form not in e["forms"]:
            e["forms"].append(form)
json.dump({"source": "EDINET taxonomy 2026 (FSA, 2025-11-11): 1e_ElementList.xlsx sheets 15, 27, 61-68", "elements": out},
          sys.stdout, ensure_ascii=False, indent=0)
