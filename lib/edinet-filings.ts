/**
 * One EDINET day, every document, by kind (docs/work-orders/edinet-percall.md #1). Built from the day's document
 * list only (documents.json type=2); nothing is read from the documents themselves. Pure apart from the list fetch.
 */
import type { EdinetDoc } from "./edinet";
import { nameEn, type CodeList } from "./edinet-codelist";

/** 書類種別コード → 名称, as EDINET API 仕様書 Version 2 (4-1 参考資料) lists them. */
export const DOC_TYPE_NAMES: Record<string, string> = {
  "010": "有価証券通知書",
  "020": "変更通知書（有価証券通知書）",
  "030": "有価証券届出書",
  "040": "訂正有価証券届出書",
  "050": "届出の取下げ願い",
  "060": "発行登録通知書",
  "070": "変更通知書（発行登録通知書）",
  "080": "発行登録書",
  "090": "訂正発行登録書",
  "100": "発行登録追補書類",
  "110": "発行登録取下届出書",
  "120": "有価証券報告書",
  "130": "訂正有価証券報告書",
  "135": "確認書",
  "136": "訂正確認書",
  "140": "四半期報告書",
  "150": "訂正四半期報告書",
  "160": "半期報告書",
  "170": "訂正半期報告書",
  "180": "臨時報告書",
  "190": "訂正臨時報告書",
  "200": "親会社等状況報告書",
  "210": "訂正親会社等状況報告書",
  "220": "自己株券買付状況報告書",
  "230": "訂正自己株券買付状況報告書",
  "235": "内部統制報告書",
  "236": "訂正内部統制報告書",
  "240": "公開買付届出書",
  "250": "訂正公開買付届出書",
  "260": "公開買付撤回届出書",
  "270": "公開買付報告書",
  "280": "訂正公開買付報告書",
  "290": "意見表明報告書",
  "300": "訂正意見表明報告書",
  "310": "対質問回答報告書",
  "320": "訂正対質問回答報告書",
  "330": "別途買付け禁止の特例を受けるための申出書",
  "340": "訂正別途買付け禁止の特例を受けるための申出書",
  "350": "大量保有報告書",
  "360": "訂正大量保有報告書",
  "370": "基準日の届出書",
  "380": "変更の届出書",
};

/** The groups a buyer looks for, each with the codes in it. A code in none of them is "other". */
export const FILING_GROUPS: { key: string; name: string; codes: string[] }[] = [
  { key: "annual_semiannual", name: "有価証券報告書・半期報告書", codes: ["120", "130", "160", "170"] },
  { key: "extraordinary", name: "臨時報告書", codes: ["180", "190"] },
  { key: "buybacks", name: "自己株券買付状況報告書", codes: ["220", "230"] },
  { key: "tender_offers", name: "公開買付", codes: ["240", "250", "260", "270", "280", "290", "300", "310", "320", "330", "340"] },
  { key: "large_holdings", name: "大量保有報告書", codes: ["350", "360"] },
  { key: "securities_registration", name: "有価証券届出書・発行登録", codes: ["030", "040", "050", "060", "070", "080", "090", "100", "110"] },
  { key: "internal_control", name: "内部統制報告書・確認書", codes: ["135", "136", "235", "236"] },
];
const groupOf = (code: string | null) => FILING_GROUPS.find((g) => code && g.codes.includes(code))?.key ?? "other";

/**
 * Where each kind can be read in full on OSD. Only endpoints that are live are listed: the rest come as they ship
 * (docs/work-orders/edinet-percall.md).
 */
export const LIVE_DETAIL: Record<string, (d: EdinetDoc, date: string, code: string | null) => string | null> = {
  large_holdings: (_d, date) => `/api/edinet/signals?date=${date}`,
};

const tse = (sec: string | null | undefined) => (sec ? sec.replace(/^(\d{3}[0-9A-Z])0$/, "$1") : null);

export function filingOut(d: EdinetDoc, date: string, names: CodeList | null) {
  const code = tse(d.sec_code);
  const group = groupOf(d.doc_type_code);
  // On a 大量保有報告書 the filer is the holder; the company is the issuer.
  const issuer = d.issuer_edinet_code ? names?.entries?.get(d.issuer_edinet_code) ?? null : null;
  return {
    code,
    company_name: d.filer_name,
    company_name_en: nameEn(names, d.filer_name, d.edinet_code),
    edinet_code: d.edinet_code,
    ...(d.issuer_edinet_code
      ? {
          subject_company: {
            edinet_code: d.issuer_edinet_code,
            code: issuer?.code ?? null,
            name: issuer?.name ?? null,
            name_en: issuer?.name_en ?? null,
          },
        }
      : {}),
    doc_type_code: d.doc_type_code,
    doc_type_name: d.doc_type_code ? DOC_TYPE_NAMES[d.doc_type_code] ?? null : null,
    group,
    doc_description: d.doc_description,
    submit_datetime: d.submit_datetime,
    doc_id: d.doc_id,
    parent_doc_id: d.parent_doc_id ?? null,
    pdf_api_url: `https://api.edinet-fsa.go.jp/api/v2/documents/${encodeURIComponent(d.doc_id)}?type=2`,
    csv_flag: d.csv_flag ?? false,
    detail_url: LIVE_DETAIL[group]?.(d, date, code) ?? null,
  };
}

/** The day's documents (withdrawn and duplicates left out), counted by kind, newest first. Pure. */
export function classifyFilings(date: string, docs: EdinetDoc[], names: CodeList | null) {
  const seen = new Set<string>();
  const kept = docs.filter((d) => {
    if (d.withdrawn || !d.doc_id || seen.has(d.doc_id)) return false;
    seen.add(d.doc_id);
    return true;
  });
  const filings = kept.map((d) => filingOut(d, date, names)).sort((a, b) => (b.submit_datetime ?? "").localeCompare(a.submit_datetime ?? ""));
  const byType = new Map<string, number>();
  for (const f of filings) byType.set(f.doc_type_code ?? "", (byType.get(f.doc_type_code ?? "") ?? 0) + 1);
  return {
    date,
    total: filings.length,
    by_group: [...FILING_GROUPS.map((g) => g.key), "other"].map((key) => ({
      group: key,
      name: FILING_GROUPS.find((g) => g.key === key)?.name ?? "その他",
      count: filings.filter((f) => f.group === key).length,
    })),
    by_type: [...byType.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([code, count]) => ({ doc_type_code: code || null, doc_type_name: DOC_TYPE_NAMES[code] ?? null, count })),
    filings,
  };
}
