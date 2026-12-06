/**
 * What an extraordinary report says, read mechanically from its reason section (the text block of one 号 of 開示府令
 * 19 条, table rows on lines, cells split by tabs): who replaced whom as representative director, each proposal's
 * result at a shareholders' meeting, a major shareholder's or parent's ratio before and after, the auditor change, and
 * a significant event's date and profit-and-loss impact. Names stay as written; titles are put in English by a fixed
 * table; free text (reasons, explanations) is returned as written. Pure; no model.
 */
const nfkc = (s: string) => s.normalize("NFKC");
const cellsOf = (line: string) => line.split("\t").map((c) => nfkc(c).replace(/\s+/g, " ").trim());
const lines = (text: string) => text.split("\n").map(cellsOf).filter((c) => c.some(Boolean));

/** 「2026年６月24日」 → 2026-06-24 (every date in order). */
export function dates(text: string): string[] {
  return [...nfkc(text).matchAll(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)].map((m) => `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`);
}
const num = (s: string | undefined) => {
  const m = /-?[\d,]+(\.\d+)?/.exec(nfkc(s ?? "").replace(/\s/g, ""));
  return m ? m[0].replace(/,/g, "") : null;
};
const pct = (s: string | undefined) => {
  const m = /(\d+(?:\.\d+)?)\s*%/.exec(nfkc(s ?? ""));
  return m ? m[1] : null;
};
/** The text after a heading such as 「(1) 当該事象の発生年月日」 up to the next numbered heading. */
function after(text: string, heading: RegExp): string | null {
  const t = nfkc(text);
  const m = heading.exec(t);
  if (!m) return null;
  const rest = t.slice(m.index + m[0].length);
  const end = rest.search(/\n\s*[(（]\s*\d+\s*[)）]/);
  return (end >= 0 ? rest.slice(0, end) : rest).trim();
}
/** A name spaced out for alignment (「伊 佐 真一郎」) closed up; 「南 昌宏」 (surname, given name) kept. Pure. */
export const personName = (s: string) => {
  const parts = s.trim().split(/\s+/);
  return parts.length > 2 && !/[A-Za-z]/.test(s) && parts.some((p) => p.length === 1) ? parts.join("") : parts.join(" ");
};
const clip = (s: string | null, n = 300) => (s == null ? null : s.replace(/\s+/g, " ").trim().slice(0, n) || null);

/** Japanese corporate titles in English by a fixed table (null when a part is not in it). Pure. */
const TITLE: [RegExp, string][] = [
  [/^代表取締役/, "Representative Director"],
  [/^代表執行役/, "Representative Executive Officer"],
  [/^取締役/, "Director"],
  [/^執行役員/, "Executive Officer"],
  [/^執行役/, "Executive Officer"],
  [/^監査等委員/, "Audit and Supervisory Committee Member"],
  [/^監査役/, "Audit & Supervisory Board Member"],
  [/^副社長/, "Executive Vice President"],
  [/^社長/, "President"],
  [/^副会長/, "Vice Chairman"],
  [/^会長/, "Chairman"],
  [/^専務/, "Senior Managing"],
  [/^常務/, "Managing"],
  [/^兼/, "and"],
  [/^(CEO|COO|CFO|CTO|CIO|CDO|CHRO)/, "$1"],
  [/^グループ/, "Group"],
  [/^[\s・、]+/, ""],
  [/^(なし|−|-|―)$/, "–"],
];
export function titleEn(ja: string | null | undefined): string | null {
  let t = nfkc(ja ?? "").trim();
  if (!t) return null;
  const out: string[] = [];
  while (t) {
    const hit = TITLE.find(([re]) => re.test(t));
    if (!hit) return null;
    const m = hit[0].exec(t)!;
    const en = m[0].replace(hit[0], hit[1]);
    if (en) out.push(en);
    t = t.slice(m[0].length);
  }
  // Roles separated by commas; 専務 / 常務 qualify the next word; 兼 joins with "and".
  let res = "";
  for (let k = 0; k < out.length; k++) {
    const w = out[k];
    const sep = !res ? "" : w === "and" || /^(Senior Managing|Managing)$/.test(out[k - 1]) || out[k - 1] === "and" || out[k - 1] === "Group" ? " " : ", ";
    res += sep + w;
  }
  return res || null;
}

/** 代表取締役（代表執行役）の異動: one row per person. */
export function representativeChanges(text: string) {
  const out: { change: string | null; name_ja: string; title_before_ja: string | null; title_before_en: string | null; title_after_ja: string | null; title_after_en: string | null; date: string | null }[] = [];
  let change: string | null = null;
  let head: string[] | null = null;
  const t = nfkc(text);
  for (const c of lines(text)) {
    const j = c.join(" ");
    if (c.length <= 2 && /(就任|退任|異動|辞任|昇格|新任|降格)/.test(j) && !/年\s*\d+\s*月/.test(j)) {
      change = /退任|辞任/.test(j) ? "left" : /就任|新任|昇格/.test(j) ? "joined" : "changed";
      head = null;
      continue;
    }
    if (c.some((x) => /氏名/.test(x)) && c.some((x) => /新役職|旧役職|役職/.test(x))) {
      head = c;
      continue;
    }
    if (!head || c.length < 3) continue;
    const col = (re: RegExp) => head!.findIndex((x) => re.test(x));
    const name = personName((c[col(/氏名/)] ?? "").replace(/[(（].*$/, ""));
    if (!name || /生年月日/.test(name)) continue;
    const before = c[col(/旧役職/)] ?? null;
    const afterT = c[col(/新役職/)] ?? null;
    const dIdx = col(/異動年月日|就任年月日|退任年月日/);
    out.push({
      change,
      name_ja: name,
      title_before_ja: before || null,
      title_before_en: titleEn(before),
      title_after_ja: afterT || null,
      title_after_en: titleEn(afterT),
      date: dates(dIdx >= 0 ? c[dIdx] ?? "" : c.join(" "))[0] ?? null,
    });
  }
  return out.length ? { changes: out } : { changes: [], as_written: clip(t, 300) };
}

/** Proposal titles in English by a fixed table (null when not in it). */
const PROPOSAL: [RegExp, (m: RegExpExecArray) => string][] = [
  [/剰余金の(処分|配当)/, () => "Appropriation of surplus"],
  [/定款.*変更/, () => "Amendment to the articles of incorporation"],
  [/監査等委員である取締役\s*(\d+)?\s*名?選任/, (m) => `Election of ${m[1] ?? ""} directors who are audit and supervisory committee members`.replace("  ", " ")],
  [/補欠.*監査役.*選任/, () => "Election of a substitute audit & supervisory board member"],
  [/監査役\s*(\d+)?\s*名?選任/, (m) => `Election of ${m[1] ?? ""} audit & supervisory board members`.replace("  ", " ")],
  [/取締役\s*(\d+)?\s*名?選任/, (m) => `Election of ${m[1] ?? ""} directors`.replace("  ", " ")],
  [/会計監査人.*選任/, () => "Election of the accounting auditor"],
  [/株式併合/, () => "Share consolidation"],
  [/報酬/, () => "Remuneration of officers"],
  [/買収防衛|大規模買付/, () => "Takeover defense measures"],
];
export const proposalEn = (ja: string | null) => {
  if (!ja) return null;
  for (const [re, f] of PROPOSAL) {
    const m = re.exec(nfkc(ja));
    if (m) return f(m);
  }
  return null;
};

/** 株主総会における決議: the meeting date and each item's votes, result and approval %. */
export function meetingResults(text: string) {
  const t = nfkc(text);
  const meetingDate = dates(after(t, /株主総会が開催された年月日/) ?? "")[0] ?? dates(t)[0] ?? null;
  const items: { proposal_ja: string | null; proposal_en: string | null; item_ja: string; for: string | null; against: string | null; abstain: string | null; approval_pct: string | null; approval_computed?: true; result: "passed" | "rejected" }[] = [];
  let proposal: string | null = null;
  for (const c of lines(text)) {
    const j = c.join(" ");
    const res = c.find((x) => /^(可決|否決)/.test(x)) ?? (/(可決|否決)\s*$/.test(j) ? (/否決\s*$/.test(j) ? "否決" : "可決") : null);
    if (!res) {
      const p = /^(第\s*\d+\s*号議案|議案)\s*(.*)$/.exec(c[0] ?? "");
      if (p && c.length <= 2 && !/賛成/.test(j)) proposal = (p[1] === "議案" ? p[2] || c[1] || "" : `${p[1]} ${p[2] || c[1] || ""}`).trim() || null;
      continue;
    }
    const n = c.slice(1).map((x) => (/%/.test(x) ? null : num(x)));
    const [f = null, a = null, ab = null] = n.filter((x): x is string => x != null);
    let approval = pct(j);
    let computed = false;
    if (!approval && f && a) {
      const tot = Number(f) + Number(a) + Number(ab ?? 0);
      approval = tot ? ((Number(f) / tot) * 100).toFixed(2) : null;
      computed = !!approval;
    }
    const first = personName(c[0] ?? "");
    const isProposal = /議案/.test(first);
    items.push({
      proposal_ja: isProposal ? first : proposal,
      proposal_en: proposalEn(isProposal ? first : proposal),
      item_ja: first,
      for: f,
      against: a,
      abstain: ab,
      approval_pct: approval,
      ...(computed ? { approval_computed: true as const } : {}),
      result: /否決/.test(res) ? "rejected" : "passed",
    });
  }
  if (!proposal && !items.some((i) => i.proposal_ja)) {
    const content = after(t, /決議事項の内容/);
    const p = content ? /議案\s*(\S+)/.exec(content) : null;
    if (p) for (const i of items) { i.proposal_ja = p[1]; i.proposal_en = proposalEn(p[1]); }
  }
  return { meeting_date: meetingDate, items };
}

/** 主要株主（親会社）の異動: name, voting-rights ratio before and after, date. */
export function holderChange(text: string) {
  const t = nfkc(text);
  const nameText = after(t, /(主要株主|親会社|特定子会社)の名称[^\n]*/) ?? "";
  const name = nameText.split("\n").map((s) => s.replace(/^[\s:：]*(名称|氏名又は名称)[\s:：]*/, "").trim()).find((s) => s && !/^[(（]/.test(s)) ?? null;
  let before: string | null = null;
  let afterPct: string | null = null;
  for (const c of lines(text)) {
    const j = c.join(" ");
    if (/^異動前/.test(c[0] ?? "")) before = pct(j) ?? before;
    if (/^異動後/.test(c[0] ?? "")) afterPct = pct(j) ?? afterPct;
  }
  const date = dates(after(t, /異動(の)?年月日/) ?? "")[0] ?? null;
  return { name_ja: name, ratio_before_pct: before, ratio_after_pct: afterPct, date };
}

/** 監査公認会計士等の異動: previous and new auditor, date; the reason as written. */
export function auditorChange(text: string) {
  const t = nfkc(text);
  const pick = (re: RegExp) => {
    const s = after(t, re);
    return s ? s.split("\n").map((x) => x.replace(/^[\s:：]*(名称|名称又は氏名)[\s:：]*/, "").trim()).find((x) => x && !/^(所在地|[(（])/.test(x)) ?? null : null;
  };
  return {
    new_ja: pick(/(選任|就任)する(監査公認会計士等|会計監査人)[^\n]*/),
    previous_ja: pick(/(退任|辞任)する(監査公認会計士等|会計監査人)[^\n]*/),
    date: dates(after(t, /異動の年月日/) ?? "")[0] ?? null,
    reason_ja: clip(after(t, /異動の決定又は異動に至った理由及び経緯/)),
  };
}

/** 億円 / 百万円 / 千円 amounts in yen (computed from the unit as written). */
function yen(s: string) {
  const m = /(約|概算)?\s*(-?[\d,]+(?:\.\d+)?)\s*(兆|億|百万|千万|万|千)?\s*円/.exec(nfkc(s));
  if (!m) return null;
  const mult: Record<string, number> = { 兆: 1e12, 億: 1e8, 千万: 1e7, 百万: 1e6, 万: 1e4, 千: 1e3 };
  const v = Number(m[2].replace(/,/g, "")) * (m[3] ? mult[m[3]] : 1);
  return { jpy: String(Math.round(v)), approximate: !!m[1], as_written: m[0].trim(), ...(m[3] ? { computed: true as const } : {}) };
}

/** 財政状態…に著しい影響を与える事象: date, profit-and-loss impact, the explanation as written (first 300 characters). */
export function significantEvent(text: string) {
  const t = nfkc(text);
  const impactText = after(t, /損益(及び連結損益)?に与える影響額/) ?? after(t, /影響額/);
  // The statement line first (特別利益 …), then the item (売却益 …).
  const kind = impactText ? (/(特別利益|特別損失|営業外収益|営業外費用)/.exec(impactText) ?? /(売却益|売却損|評価損|減損損失)/.exec(impactText))?.[1] ?? null : null;
  const KIND_EN: Record<string, string> = { 特別利益: "extraordinary income", 特別損失: "extraordinary loss", 営業外収益: "non-operating income", 営業外費用: "non-operating expenses", 売却益: "gain on sale", 売却損: "loss on sale", 評価損: "valuation loss", 減損損失: "impairment loss" };
  return {
    date: dates(after(t, /発生(した)?年月日/) ?? "")[0] ?? null,
    impact: impactText ? { ...(yen(impactText) ?? { jpy: null }), kind: kind ? KIND_EN[kind] : null, text_ja: clip(impactText) } : null,
    explanation_ja: clip(after(t, /当該事象の内容/)),
  };
}

/** The contents of one reason section, by its element's local name. */
export function reasonContents(local: string, text: string): Record<string, unknown> | null {
  if (/ChangesInRepresentativeDirectors/.test(local)) return representativeChanges(text);
  if (/ResolutionOfShareholdersMeeting|AmendmentOrRejectionByShareholdersMeeting/.test(local)) return meetingResults(text);
  if (/ChangesInMajorShareholder|ChangesInParentCompanies/.test(local)) return holderChange(text);
  if (/ChangeInIndependentAuditors/.test(local)) return auditorChange(text);
  if (/EventWithSignificantEffects/.test(local)) return significantEvent(text);
  return null;
}

/** One line of English for the events list (null when nothing was read). Pure. */
export function contentsLine(c: Record<string, unknown> | null): string | null {
  if (!c) return null;
  if (Array.isArray(c.changes)) {
    const ch = c.changes as ReturnType<typeof representativeChanges>["changes"];
    if (!ch.length) return null;
    return ch.map((x) => `${x.name_ja} ${x.change === "left" ? "leaves" : "becomes"} ${(x.change === "left" ? x.title_before_en ?? x.title_before_ja : x.title_after_en ?? x.title_after_ja) ?? "–"}${x.change !== "left" && x.title_before_ja ? ` (was ${x.title_before_en ?? x.title_before_ja})` : ""}${x.date ? ` on ${x.date}` : ""}`).join("; ");
  }
  if (Array.isArray(c.items)) {
    const it = c.items as ReturnType<typeof meetingResults>["items"];
    if (!it.length) return null;
    const rejected = it.filter((i) => i.result === "rejected");
    const low = [...it].filter((i) => i.approval_pct).sort((a, b) => Number(a.approval_pct) - Number(b.approval_pct))[0];
    return `meeting ${c.meeting_date ?? "–"}: ${it.length} item${it.length === 1 ? "" : "s"}, ${rejected.length ? `${rejected.length} rejected (${rejected.map((i) => i.item_ja).join(", ")})` : "all passed"}${low ? `; lowest approval ${low.approval_pct}%${low.approval_computed ? " (computed)" : ""} (${low.item_ja})` : ""}`;
  }
  if ("ratio_before_pct" in c) return `${c.name_ja ?? "–"}: ${c.ratio_before_pct ?? "–"}% → ${c.ratio_after_pct ?? "–"}% of voting rights${c.date ? ` on ${c.date}` : ""}`;
  if ("new_ja" in c) return `${c.previous_ja ?? "–"} → ${c.new_ja ?? "–"}${c.date ? ` on ${c.date}` : ""}`;
  if ("explanation_ja" in c) {
    const i = c.impact as { jpy: string | null; approximate?: boolean; kind: string | null } | null;
    return `${c.date ? `occurred ${c.date}` : "date not read"}${i?.jpy ? `; impact ${i.approximate ? "about " : ""}JPY ${Number(i.jpy).toLocaleString("en-US")}${i.kind ? ` (${i.kind})` : ""}` : ""}`;
  }
  return null;
}
