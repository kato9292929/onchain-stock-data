/**
 * /api/edinet/financials, normalized (docs/work-orders: 原本をそのまま返す → 加工したデータを返す): the same keys for
 * every company whatever its accounting standard (Japanese GAAP, IFRS, US GAAP), one row per key with the fiscal years
 * as columns, and ratios. Values come only from what placeOnPage confirmed on the report's pages; amounts are shown
 * in JPY millions (the filed yen value ÷ 1,000,000), per-share values in yen, ratios in percent.
 *
 * Which element goes to which key is fixed below (KEYS), by the element's local name: consolidated rows; the parent
 * company's only for a company without consolidated statements (and for dividends per share, shown only there). The element used is named in `source.mapping`.
 * A key the report does not carry (a bank has no net sales) is null.
 *
 * Ratios: the report's own value where it states one (ROE, equity ratio); otherwise computed from the values here,
 * marked `computed: true` with the formula. Nothing needing a share price (PER, PBR) is returned.
 */
import type { placeOnPage } from "./edinet-verify";
import { fyLabel } from "./edinet-financials-layout";

type Placed = ReturnType<typeof placeOnPage>["series"][number];
type Kind = "amount" | "per_share" | "percent" | "count";

/** Key → element local-name patterns, in order of preference. */
export const KEYS: { key: string; kind: Kind; label: string; patterns: RegExp[]; parentFallback?: boolean; parentAlways?: boolean }[] = [
  { key: "revenue", kind: "amount", label: "Revenue / net sales", patterns: [/^(NetSales|Revenue|Revenues|OperatingRevenues?|OperatingRevenue1|NetSalesAndOperatingRevenues?)(IFRS|USGAAP|JMIS)?(SummaryOfBusinessResults|KeyFinancialData)$/, /(Revenue|Revenues)(IFRS|USGAAP|JMIS)?(SummaryOfBusinessResults|KeyFinancialData)$/], parentFallback: true },
  { key: "operating_income", kind: "amount", label: "Operating income", patterns: [/^OperatingIncome(Loss)?(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)?$/, /^OperatingProfitLoss(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)?$/], parentFallback: true },
  { key: "ordinary_income", kind: "amount", label: "Ordinary income (Japanese GAAP only)", patterns: [/^OrdinaryIncomeLossSummaryOfBusinessResults$/], parentFallback: true },
  { key: "pretax_income", kind: "amount", label: "Income before income taxes", patterns: [/^(ProfitLossBeforeTax|IncomeLossBeforeIncomeTaxes|ProfitLossBeforeIncomeTaxes)(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/] },
  { key: "net_income_parent", kind: "amount", label: "Net income attributable to owners of the parent", patterns: [/^(ProfitLossAttributableToOwnersOfParent|NetIncomeLossAttributableToOwnersOfParent)(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/, /^NetIncomeLossSummaryOfBusinessResults$/], parentFallback: true },
  { key: "total_assets", kind: "amount", label: "Total assets", patterns: [/^TotalAssets(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/], parentFallback: true },
  { key: "equity", kind: "amount", label: "Equity attributable to owners of the parent where the report shows it; else total equity / net assets (including non-controlling interests) — see source.mapping", patterns: [/^EquityAttributableToOwnersOfParent(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/, /^NetAssetsSummaryOfBusinessResults$/, /^TotalEquity(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/, /^EquityIncludingPortionAttributableToNonControllingInterest(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/], parentFallback: true },
  { key: "operating_cf", kind: "amount", label: "Cash flows from operating activities", patterns: [/^(CashFlowsFromUsedInOperatingActivities|NetCashProvidedByUsedInOperatingActivities)(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/] },
  { key: "investing_cf", kind: "amount", label: "Cash flows from investing activities", patterns: [/^(CashFlowsFromUsedInInvestingActivities|NetCashProvidedByUsedInInvestingActivities)(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/] },
  { key: "financing_cf", kind: "amount", label: "Cash flows from financing activities", patterns: [/^(CashFlowsFromUsedInFinancingActivities|NetCashProvidedByUsedInFinancingActivities)(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/] },
  { key: "cash", kind: "amount", label: "Cash and cash equivalents", patterns: [/^CashAndCashEquivalents(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/] },
  { key: "eps", kind: "per_share", label: "Basic earnings per share", patterns: [/^BasicEarningsLossPerShare(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/], parentFallback: true },
  // IFRS: the taxonomy's EquityToAssetRatioIFRS… is 1株当たり親会社所有者帰属持分 (BPS), not the equity ratio.
  { key: "bps", kind: "per_share", label: "Equity (net assets) per share", patterns: [/^EquityToAssetRatioIFRS(SummaryOfBusinessResults|KeyFinancialData)$/, /^EquityAttributableToOwnersOfParentPerShare(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/, /^NetAssetsPerShareSummaryOfBusinessResults$/], parentFallback: true },
  { key: "dps", kind: "per_share", label: "Dividends per share (parent company's table)", patterns: [/^DividendPaidPerShareSummaryOfBusinessResults$/], parentFallback: true, parentAlways: true },
  { key: "employees", kind: "count", label: "Number of employees", patterns: [/^NumberOfEmployees(IFRS|USGAAP)?(SummaryOfBusinessResults)?$/], parentFallback: true },
];

/** The report's own ratios (used where present, else computed). */
const REPORTED = {
  roe: [/^RateOfReturnOnEquity(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/],
  equity_ratio: [/^RatioOfOwnersEquityToGrossAssets(IFRS|USGAAP)?(SummaryOfBusinessResults|KeyFinancialData)$/, /^EquityToAssetRatio(USGAAP)?SummaryOfBusinessResults$/],
  payout_ratio: [/^PayoutRatio(IFRS|USGAAP)?SummaryOfBusinessResults$/],
};

const local = (id: string) => id.split(":").pop() ?? id;

/**
 * What the report's own row heading must say for each key: a check that the element picked is the row it should be
 * (the heading is the report's, the element the taxonomy's). A mismatch is flagged in source.mapping. Pure.
 */
const HEADING: Record<string, { is: RegExp; not?: RegExp }> = {
  revenue: { is: /売上|収益|収入/, not: /1株当たり/ },
  operating_income: { is: /営業(利益|損失|損益)/ },
  ordinary_income: { is: /経常(利益|損失|損益)/ },
  pretax_income: { is: /税引前|税金等調整前/ },
  net_income_parent: { is: /利益|損失|損益/, not: /1株当たり|率/ },
  total_assets: { is: /総資産|資産合計/ },
  equity: { is: /純資産|持分|資本/, not: /1株当たり|比率|利益率/ },
  operating_cf: { is: /営業活動/ },
  investing_cf: { is: /投資活動/ },
  financing_cf: { is: /財務活動/ },
  cash: { is: /現金及び現金同等物/ },
  eps: { is: /1株当たり.*(利益|損失|損益)/ },
  bps: { is: /1株当たり.*(純資産|持分|資本)/ },
  dps: { is: /1株当たり配当/ },
  employees: { is: /従業員/ },
  roe: { is: /利益率|ROE/ },
  equity_ratio: { is: /(自己資本|持分)比率/, not: /1株当たり/ },
  payout_ratio: { is: /配当性向/ },
};

/** Whether a key's row heading says what the key is (null: no heading, nothing to check). Pure. */
export function headingFits(key: string, heading: string | null | undefined): boolean | null {
  const h = HEADING[key];
  if (!h || !heading) return null;
  const t = heading.normalize("NFKC").replace(/\s+/g, "");
  return h.is.test(t) && !(h.not && h.not.test(t));
}

/** The IFRS taxonomy names its 1株当たり親会社所有者帰属持分 element EquityToAssetRatioIFRS…, despite the English. */
const ELEMENT_NOTES: [RegExp, string][] = [
  [
    /^EquityToAssetRatioIFRS(SummaryOfBusinessResults|KeyFinancialData)$/,
    "In EDINET's IFRS taxonomy this element is 1株当たり親会社所有者帰属持分 (equity per share, JPY per share), despite its English name; the equity ratio is RatioOfOwnersEquityToGrossAssetsIFRS….",
  ],
];

type MappingEntry = { element_id: string; scope: string; row_heading: string | null; element_note?: string; heading_mismatch?: true };

/** One key's entry in source.mapping: the element, its row heading, and the checks above. Pure. */
export function mappingEntry(key: string, s: { element_id: string; scope: string; label_ja: string | null }): MappingEntry {
  const note = ELEMENT_NOTES.find(([r]) => r.test(local(s.element_id)))?.[1];
  return {
    element_id: s.element_id,
    scope: s.scope,
    row_heading: s.label_ja,
    ...(note ? { element_note: note } : {}),
    ...(headingFits(key, s.label_ja) === false ? { heading_mismatch: true as const } : {}),
  };
}

/** Pick the series for a key: the first pattern that matches, consolidated first. Pure. */
function pick(series: Placed[], patterns: RegExp[], parentFallback = true) {
  for (const scope of parentFallback ? ["consolidated", "non_consolidated"] : ["consolidated"]) {
    for (const p of patterns) {
      const s = series.find((x) => x.scope === scope && p.test(local(x.element_id)) && x.values.length);
      if (s) return s;
    }
  }
  return null;
}

/** A decimal string × 10^-6, exact, as a plain decimal string. Pure. */
export function toMillions(raw: string): string {
  const neg = raw.startsWith("-");
  const [int, frac = ""] = raw.replace(/^-/, "").split(".");
  const digits = (int + frac).replace(/^0+(?=\d)/, "");
  const point = int.replace(/^0+(?=\d)/, "").length - 6;
  const padded = point <= 0 ? "0".repeat(1 - point) + digits : digits;
  const at = point <= 0 ? 1 : point;
  const whole = padded.slice(0, at).replace(/^0+(?=\d)/, "") || "0";
  const f = padded.slice(at).replace(/0+$/, "");
  const v = f ? `${whole}.${f}` : whole;
  return neg && v !== "0" ? `-${v}` : v;
}

const r2 = (x: number) => (Math.round(x * 100) / 100).toFixed(2);

export interface Row {
  unit: string;
  scope: "Consolidated" | "Parent company";
  values: Record<string, string | null>;
}

export const SPLIT_REASON =
  "dps is the amount actually paid on the shares of that time, while eps is restated for later share splits; " +
  "in these years the two are not on the same share basis (the parent company's own dps / eps differs from its reported payout ratio, " +
  "or its issued shares changed 1.5x or more in or after the year), so dps / eps would be wrong";

/**
 * Years whose dividends per share are not on the same share basis as eps (a share split or consolidation): the parent
 * company's dps / its eps differs from its own reported payout ratio by more than 1 point, or the parent's issued
 * shares change by 1.5x or more from one year to the next (then the year of the change and every year before it). Pure.
 */
export function splitYears(series: Placed[], fys: string[], labels: string[]) {
  const parent = (re: RegExp) => series.find((x) => x.scope === "non_consolidated" && re.test(local(x.element_id)) && x.values.length);
  const val = (s: Placed | undefined, end: string) => {
    const v = s?.values.find((x) => x.period_end === end)?.value;
    return v == null ? null : Number(v);
  };
  const dps = parent(/^DividendPaidPerShareSummaryOfBusinessResults$/);
  // Basic eps; Sony's parent table shows diluted only.
  const eps = parent(/^BasicEarningsLossPerShareSummaryOfBusinessResults$/) ?? parent(/^DilutedEarnings(Loss)?PerShareSummaryOfBusinessResults$/);
  const payout = parent(/^PayoutRatioSummaryOfBusinessResults$/);
  const issued = parent(/^TotalNumberOfIssuedSharesSummaryOfBusinessResults$/);
  const bad = new Set<string>();
  fys.forEach((end, i) => {
    const d = val(dps, end), e = val(eps, end), p = val(payout, end);
    // The payout ratio is filed as a fraction (0.426) or in percent (42.6).
    if (d != null && e != null && e > 0 && p != null && p > 0) {
      const pct = p <= 5 ? p * 100 : p;
      if (Math.abs((d / e) * 100 - pct) > 1) bad.add(labels[i]);
    }
    const a = val(issued, end), b = i + 1 < fys.length ? val(issued, fys[i + 1]) : null;
    // The change falls in year i+1: its dividends may be part before, part after; every earlier year is before.
    if (a && b && (b / a >= 1.5 || a / b >= 1.5)) for (let j = 0; j <= i + 1; j++) bad.add(labels[j]);
  });
  return bad;
}

/** Normalize a report's confirmed series to the fixed keys and ratios. Pure. */
export function normalize(series: Placed[]) {
  const fys = [...new Set(series.flatMap((s) => s.values.map((v) => v.period_end)).filter((x): x is string => !!x))].sort().slice(-5);
  const labels = fys.map(fyLabel);
  const mapping: Record<string, MappingEntry | null> = {};
  const figures: Record<string, (Row & { label: string }) | null> = {};
  const num: Record<string, Record<string, number | null>> = {};
  // A company with consolidated statements: its parent-only rows are not mixed in (except dividends per share,
  // which the report shows only in the parent table). A company without: its parent-only rows are its figures.
  const consolidated = series.some((s) => s.scope === "consolidated" && s.values.length);
  for (const k of KEYS) {
    const s = pick(series, k.patterns, k.parentAlways || (!consolidated && (k.parentFallback ?? false)));
    mapping[k.key] = s ? mappingEntry(k.key, s) : null;
    if (!s) {
      figures[k.key] = null;
      continue;
    }
    const values: Record<string, string | null> = {};
    num[k.key] = {};
    fys.forEach((end, i) => {
      const v = s.values.find((x) => x.period_end === end)?.value ?? null;
      values[labels[i]] = v == null ? null : k.kind === "amount" ? toMillions(v) : v;
      num[k.key][labels[i]] = v == null ? null : Number(v);
    });
    figures[k.key] = {
      label: k.label,
      unit: k.kind === "amount" ? "JPY mn" : k.kind === "per_share" ? "JPY per share" : k.kind === "count" ? "persons" : "%",
      scope: s.scope === "consolidated" ? "Consolidated" : "Parent company",
      values,
    };
  }

  // Ratios.
  const ratios: Record<string, unknown> = {};
  const reported = (name: keyof typeof REPORTED) => {
    const s = pick(series, REPORTED[name], false);
    if (!s) return null;
    mapping[name] = mappingEntry(name, s);
    const values: Record<string, string | null> = {};
    fys.forEach((end, i) => {
      const v = s.values.find((x) => x.period_end === end);
      // As the report shows it (in percent).
      values[labels[i]] = v ? `${v.sign === "-" ? "-" : ""}${v.display}` : null;
    });
    return { unit: "%", scope: "Consolidated", computed: false, values };
  };
  const series2 = (f: (fy: string, i: number) => number | null) => Object.fromEntries(labels.map((fy, i) => {
    const x = f(fy, i);
    return [fy, x == null || !Number.isFinite(x) ? null : r2(x)];
  }));
  const n = (key: string, fy: string | undefined) => (fy ? num[key]?.[fy] ?? null : null);
  const avg = (key: string, i: number) => {
    const a = n(key, labels[i]);
    const b = n(key, labels[i - 1]);
    return a != null && b != null ? (a + b) / 2 : null;
  };
  const div = (a: number | null, b: number | null) => (a != null && b != null && b !== 0 ? (a / b) * 100 : null);

  ratios.roe = reported("roe") ?? {
    unit: "%", computed: true, formula: "net_income_parent / average of equity at the start and end of the year × 100",
    values: series2((fy, i) => div(n("net_income_parent", fy), avg("equity", i))),
  };
  ratios.roa = {
    unit: "%", computed: true, formula: "net_income_parent / average of total_assets at the start and end of the year × 100",
    values: series2((fy, i) => div(n("net_income_parent", fy), avg("total_assets", i))),
  };
  ratios.operating_margin = {
    unit: "%", computed: true, formula: "operating_income / revenue × 100",
    values: series2((fy) => div(n("operating_income", fy), n("revenue", fy))),
  };
  ratios.equity_ratio = reported("equity_ratio") ?? {
    unit: "%", computed: true, formula: "equity / total_assets × 100 (year end)",
    values: series2((fy) => div(n("equity", fy), n("total_assets", fy))),
  };
  ratios.payout_ratio = (() => {
    const r = reported("payout_ratio");
    if (r && Object.values(r.values).some((v) => v != null)) return r;
    const bad = splitYears(series, fys, labels);
    const values = series2((fy) => (bad.has(fy) || !((n("eps", fy) ?? 0) > 0) ? null : div(n("dps", fy), n("eps", fy))));
    return {
      unit: "%", computed: true, formula: "dps / eps × 100 (null when eps is zero or negative)", values,
      ...(bad.size ? { not_computed: [...bad].filter((fy) => labels.includes(fy)).sort(), not_computed_reason: SPLIT_REASON } : {}),
    };
  })();
  ratios.revenue_growth = {
    unit: "%", computed: true, formula: "revenue / previous year's revenue × 100 − 100",
    values: series2((fy, i) => (i > 0 && n("revenue", labels[i - 1]) ? (n("revenue", fy)! / n("revenue", labels[i - 1])!) * 100 - 100 : null)),
  };
  ratios.net_income_growth = {
    unit: "%", computed: true, formula: "net_income_parent / previous year's × 100 − 100 (null when the previous year is zero or negative)",
    values: series2((fy, i) => {
      const prev = n("net_income_parent", labels[i - 1]);
      const cur = n("net_income_parent", fy);
      return i > 0 && prev != null && cur != null && prev > 0 ? (cur / prev) * 100 - 100 : null;
    }),
  };
  const cagr = (key: string) => {
    const last = labels.at(-1);
    const first = labels.at(-4);
    const a = n(key, first);
    const b = n(key, last);
    return a != null && b != null && a > 0 && b > 0 ? r2((Math.pow(b / a, 1 / 3) - 1) * 100) : null;
  };
  ratios.revenue_cagr_3y = { unit: "%", computed: true, formula: `(revenue ${labels.at(-1)} / revenue ${labels.at(-4)})^(1/3) − 1, × 100`, value: cagr("revenue") };
  ratios.net_income_cagr_3y = { unit: "%", computed: true, formula: `(net_income_parent ${labels.at(-1)} / ${labels.at(-4)})^(1/3) − 1, × 100 (null if either is zero or negative)`, value: cagr("net_income_parent") };
  return { periods: labels, figures, ratios, mapping };
}
