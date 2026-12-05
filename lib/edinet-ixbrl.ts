/**
 * Where each number of an inline XBRL report (EDINET *_ixbrl.htm) sits on the page: the table, the row heading
 * and the column heading of the cell that holds its ix:nonFraction tag, and the text just before the table (its
 * section heading). Used to check that a value returned by /api/edinet/financials is the one the report shows in
 * the row and period it claims. Pure; a small tokenizer for EDINET's XHTML, no dependency.
 */

export interface IxFact {
  name: string;
  contextRef: string;
  unitRef: string | null;
  scale: number;
  decimals: string | null;
  sign: "-" | null;
  /** The number as displayed (e.g. "231,282"). */
  display: string;
  /** display × 10^scale with the sign, as a plain decimal string. */
  value: string | null;
  table: number;
  row_heading: string;
  /** The heading of the nearest row above with no number in it (e.g. 「1株当たり配当額」 over 「普通株式」). */
  row_group: string;
  column_heading: string;
  /** Text before the table (the end of it): the section heading the table is under. */
  preceding: string;
  file: string;
}

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()] ?? m,
  );
const attr = (a: string, n: string) => new RegExp(`\\b${n}="([^"]*)"`).exec(a)?.[1] ?? null;
const clean = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim();

interface Cell {
  text: string;
  colspan: number;
  rowspan: number;
  facts: Omit<IxFact, "table" | "row_heading" | "row_group" | "column_heading" | "preceding" | "file">[];
}

/** display × 10^scale with the sign, as a decimal string; null when not a number. Pure. */
export function ixValue(display: string, scale: number, sign: string | null, format: string | null = null): string | null {
  let t = display.normalize("NFKC").replace(/[,\s]/g, "");
  // ixt:numunitdecimal: the decimals after a unit, as in 「1,601円45銭」 (1601.45).
  if (format && /numunitdecimal/i.test(format)) {
    const parts = t.match(/\d+/g) ?? [];
    t = parts.length >= 2 ? `${parts[0]}.${parts[1]}` : parts[0] ?? "";
  }
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [int, frac = ""] = t.split(".");
  let digits = int + frac;
  let point = int.length + scale;
  if (point > digits.length) digits = digits.padEnd(point, "0");
  if (point < 0) {
    digits = "0".repeat(-point) + digits;
    point = 0;
  }
  let whole = digits.slice(0, point).replace(/^0+(?=\d)/, "") || "0";
  let fraction = digits.slice(point).replace(/0+$/, "");
  const v = fraction ? `${whole}.${fraction}` : whole;
  return sign === "-" && v !== "0" ? `-${v}` : v;
}

export function parseIxbrl(html: string, file = ""): IxFact[] {
  const out: IxFact[] = [];
  const tokens = html.matchAll(/<(\/?)([a-zA-Z][\w:.-]*)([^>]*?)(\/?)>|([^<]+)/g);
  type Table = { rows: Cell[][]; preceding: string };
  const tables: Table[] = [];
  let outside = ""; // text outside any table since the last table ended
  let cell: Cell | null = null;
  let hidden = 0;
  let fact: { attrs: string; text: string } | null = null;
  let tableNo = 0;

  const finishTable = (t: Table) => {
    // Lay the rows on a grid (colspan / rowspan), then give each fact its row and column headings.
    const grid: (Cell | null)[][] = [];
    const pos = new Map<Cell, { r: number; c: number }>();
    t.rows.forEach((row, r) => {
      grid[r] ??= [];
      let c = 0;
      for (const x of row) {
        while (grid[r][c]) c++;
        pos.set(x, { r, c });
        for (let dr = 0; dr < x.rowspan; dr++) for (let dc = 0; dc < x.colspan; dc++) (grid[r + dr] ??= [])[c + dc] = x;
        c += x.colspan;
      }
    });
    const n = tableNo++;
    for (const [x, { r, c }] of pos) {
      if (!x.facts.length) continue;
      // The row heading: cells left of the row's first number (not the brackets and dashes between numbers).
      const firstNumber = grid[r].findIndex((y) => y && y.facts.length);
      const left = new Set<Cell>();
      for (let k = 0; k < (firstNumber < 0 ? c : Math.min(c, firstNumber)); k++) {
        const y = grid[r][k];
        if (y && !y.facts.length) left.add(y);
      }
      const above: Cell[] = [];
      for (let k = 0; k < r; k++) {
        const y = grid[k]?.[c];
        // A heading, not a dash or a number left in an earlier row.
        if (y && !y.facts.length && !above.includes(y) && !/^[\s\-－―‐−—.,0-9()（）%％]*$/.test(clean(y.text))) above.push(y);
      }
      let group = "";
      for (let k = r - 1; k >= Math.max(0, r - 3); k--) {
        const row = grid[k] ?? [];
        if (row.some((y) => y && y.facts.length)) continue;
        const head = [...new Set(row.slice(0, c).filter((y): y is Cell => !!y))].map((y) => y.text).join(" ");
        if (clean(head)) {
          group = clean(head);
          break;
        }
      }
      for (const f of x.facts) {
        out.push({
          ...f,
          table: n,
          row_heading: clean([...left].map((y) => y.text).join(" ")),
          row_group: group,
          column_heading: clean(above.map((y) => y.text).join(" ")),
          preceding: clean(t.preceding).slice(-300),
          file,
        });
      }
    }
  };

  for (const m of tokens) {
    const [, close, rawTag, attrs, selfClose, text] = m;
    if (text !== undefined) {
      const t = decode(text);
      if (fact) fact.text += t;
      if (cell) cell.text += t;
      else if (!tables.length) outside = (outside + t).slice(-1200);
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (tag === "ix:hidden") {
      hidden += close ? -1 : 1;
      continue;
    }
    if (tag === "table") {
      if (!close) {
        tables.push({ rows: [], preceding: outside });
      } else {
        const t = tables.pop();
        if (t && !tables.length) {
          finishTable(t);
          outside = "";
        }
      }
      continue;
    }
    const t = tables[tables.length - 1];
    if (!t) continue;
    if (tag === "tr" && !close && tables.length === 1) t.rows.push([]);
    else if ((tag === "td" || tag === "th") && tables.length === 1) {
      if (!close) {
        cell = { text: "", colspan: Number(attr(attrs, "colspan")) || 1, rowspan: Number(attr(attrs, "rowspan")) || 1, facts: [] };
        (t.rows[t.rows.length - 1] ?? t.rows[t.rows.push([]) - 1]).push(cell);
        if (selfClose) cell = null;
      } else cell = null;
    } else if (tag === "br" && cell) cell.text += " ";
    else if (tag === "ix:nonfraction" && !hidden) {
      if (!close) fact = { attrs, text: "" };
      else if (fact) {
        const a = fact.attrs;
        const scale = Number(attr(a, "scale") ?? 0);
        const sign = attr(a, "sign") === "-" ? "-" : null;
        const nil = /xsi:nil="true"/.test(a);
        const f = {
          name: attr(a, "name") ?? "",
          contextRef: attr(a, "contextRef") ?? "",
          unitRef: attr(a, "unitRef"),
          scale,
          decimals: attr(a, "decimals"),
          sign: sign as "-" | null,
          display: clean(fact.text),
          value: nil ? null : ixValue(fact.text, scale, sign, attr(a, "format")),
        };
        if (cell) cell.facts.push(f);
        fact = null;
      }
    }
  }
  return out;
}

/** An ix:nonNumeric of a report: its element, context and content as plain text (tables as tab-separated lines). */
export interface IxText {
  name: string;
  contextRef: string;
  text: string;
  file: string;
}

/** HTML to plain text, keeping the shape: block ends and <br> become line breaks, table cells tabs. Pure. */
export function htmlToText(html: string): string {
  // Inside a table cell, paragraphs and line breaks stay on the cell's line (a cell is one tab-separated field).
  // Line breaks in the HTML source are spaces, as a browser shows them; lines come from the markup only.
  const cells = html.replace(/\s+/g, " ").replace(/<(t[dh])\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, tag: string, inner: string) =>
    `<${tag}>${inner.replace(/<br\s*\/?>|<\/(p|div|h\d|li)>/gi, " ")}</${tag}>`,
  );
  return decode(
    cells
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|h\d|li|table|caption)>/gi, "\n")
      .replace(/<\/t[dh]>/gi, "\t")
      .replace(/<[^>]+>/g, ""),
  )
    .split("\n")
    .map((l) => l.replace(/[ 　 ]+/g, " ").replace(/ ?\t ?/g, "\t").replace(/\t+$/, "").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Every ix:nonNumeric (text, dates, text blocks) with its content as plain text. Nested ones are read too. Pure. */
export function parseIxText(html: string, file = ""): IxText[] {
  const out: IxText[] = [];
  // ix:continuation: a long text goes on elsewhere in the file (continuedAt → id, chained).
  const cont = new Map<string, { html: string; next: string | null }>();
  for (const m of html.matchAll(/<ix:continuation\b([^>]*)>([\s\S]*?)<\/ix:continuation>/gi)) {
    const id = attr(m[1], "id");
    if (id) cont.set(id, { html: m[2], next: attr(m[1], "continuedAt") });
  }
  const continued = (first: string | null) => {
    let extra = "";
    const seen = new Set<string>();
    for (let id = first; id && cont.has(id) && !seen.has(id); id = cont.get(id)!.next) {
      seen.add(id);
      extra += cont.get(id)!.html;
    }
    return extra;
  };
  const open: { name: string; contextRef: string; start: number; next: string | null }[] = [];
  const rx = /<(\/?)ix:nonNumeric\b([^>]*?)(\/?)>/gi;
  for (const m of html.matchAll(rx)) {
    if (!m[1]) {
      if (m[3]) {
        out.push({ name: attr(m[2], "name") ?? "", contextRef: attr(m[2], "contextRef") ?? "", text: "", file });
        continue;
      }
      open.push({ name: attr(m[2], "name") ?? "", contextRef: attr(m[2], "contextRef") ?? "", start: m.index! + m[0].length, next: attr(m[2], "continuedAt") });
    } else {
      const o = open.pop();
      if (o) out.push({ name: o.name, contextRef: o.contextRef, text: htmlToText(html.slice(o.start, m.index) + continued(o.next)), file });
    }
  }
  return out;
}
