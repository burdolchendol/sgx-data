// Reads the group (consolidated) primary statements out of an annual report's text pages
// and returns one extraction per fiscal year column (the current year and the comparative).
import { parseRows, findHeader } from './layout.js';
import { toUnits, centsToUnits, detectUnits, parseFigure } from '../units.js';

const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8,
  september: 9, october: 10, november: 11, december: 12 };

const top = (page, n = 14) => page.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, n).join(' ');

/** Which primary statement a page is, from its heading. Notes and summaries are not statements. */
// side-tab navigation printed above the title on every page ("Financial & | Sustainability  Corporate |
// Contents  Overview ..." in Frasers Property's reports): lines made only of such words are skipped
const NAV = /^(?:(?:financial\s*&|sustainability|corporate|contents|overview|organisational|business|report|governance|additional|information|\d{1,3})(?:\s+|$))+$/i;

export function classifyPage(page) {
  const head = top(page.split('\n').filter((l) => !NAV.test(l.trim())).join('\n'), 7).replace(/\s+/g, ' ');
  // some PDFs space out heading letters ("C O N S O LI DATED  IN C O M E STATEM ENT"): match without spaces too
  const flat = head.replace(/\s+/g, '').toLowerCase();
  // ("highlights" alone can be a side tab: "Financial & highlights" over Frasers' statements)
  if (/notes to the|summary|five-year|ten-year|\b(financial|operating|performance|key|year) highlights|^highlights\b/i.test(head) || /notestothe|summary|five-year|ten-year/.test(flat)) return null;
  // a business trust's report also prints its trustee-manager's own accounts ("NetLink NBN Management Pte. Ltd.")
  if (/\bmanage(ment|r)\b[\w\s.()-]{0,40}\bpte\.?\s*l(td|imited)\b/i.test(head)) return null;
  // side tabs ("Overview") can land inside a heading that wraps over two lines
  if (/statements?\b.{0,40}\bof cash flows|cash flow statements?/i.test(head) || /statements?of(\w{0,30})?cashflows|cashflowstatement/.test(flat)) return 'cf';
  if (/statements? of\b.{0,40}\bfinancial (as at [\w ,]{1,30})?position|balance sheets?/i.test(head) || /statements?of(\w{0,30})?financialposition|balancesheets?(?!d)/.test(flat)) return 'bs';
  // (a stapled group titles its page "Statements of Total Return of ... H-REIT / Statement of Comprehensive Income of ... H-BT")
  if (/comprehensive income/i.test(head) && !/income statements?|profit or loss|statements? of total return/i.test(head.replace(/comprehensive income/ig, ''))) return null;
  if (/comprehensiveincome/.test(flat) && !/incomestatements?|profitorloss|statements?oftotalreturn/.test(flat.replace(/comprehensiveincome/g, ''))) return null;
  if (/income statements?|statements? of profit (or|and) loss|profit (or|and|&) loss (account|statement)|statements? of total return|statements? of income\b(?! and comprehensive)|^(consolidated )?profit statements?\b|\bconsolidated profit\b.{0,20}\bstatements?\b|\bconsolidated profit or loss (for the|year ended)/i.test(head) || /incomestatements?|statements?ofprofit(or|and)loss|profit(or|and|&)loss(account|statement)|statements?oftotalreturn|statements?ofincome(?!andcomprehensive)|consolidatedprofitstatements?/.test(flat)) return 'is';
  return null;
}

/**
 * A single "statement of comprehensive income" that also carries profit or loss (some groups print
 * no separate income statement). Used only when a report has no income statement page.
 */
export function isCombinedIncomeStatement(page) {
  const head = top(page, 7).replace(/\s+/g, ' ');
  if (/notes to the|summary|five-year|ten-year|highlights/i.test(head)) return false;
  if (!/statements? of\b.{0,40}\bcomprehensive income/i.test(head) && !/statements?of(\w{0,30})?comprehensiveincome/.test(head.replace(/\s+/g, '').toLowerCase())) return false;
  return /revenue|total income|net interest income/i.test(page) && /(profit|loss|net income)[^\n]{0,40}before (income )?tax/i.test(page);
}

/** "For the financial year ended 31 March 2026" / "As at 31 December 2024" -> "2026-03-31". */
export function periodEndFrom(page) {
  const head = top(page, 20);
  let m = head.match(/(?:year ended|as at|as of|\bat)\s+(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+((?:19|20)\d{2})/i)
    ?? head.replace(/\s+/g, '').match(/(?:yearended|asat|asof)(\d{1,2})(?:st|nd|rd|th)?([A-Za-z]+?)((?:19|20)\d{2})/i);
  if (m && !MONTHS[m[2].toLowerCase()]) m = null;
  // a bare date under the title: "STATEMENTS OF FINANCIAL POSITION / 31 December 2025" (Venture)
  if (!m) {
    const b = page.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8).join('\n').match(/^(\d{1,2})\s+([A-Za-z]+)\s+((?:19|20)\d{2})$/m);
    if (b && MONTHS[b[2].toLowerCase()]) m = b;
  }
  if (!m) {
    // US order: "As at December 31, 2023" (Sembcorp)
    let u = head.match(/(?:year ended|as at|as of|\bat)\s+([A-Za-z]+)\s+(\d{1,2}),?\s+((?:19|20)\d{2})/i);
    if (!u || !MONTHS[u[1].toLowerCase()]) {
      // a bare US-order date under the title: "December 31, 2021" (Yanlord)
      const bu = page.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8).join('\n').match(/^([A-Za-z]+)\s+(\d{1,2}),\s*((?:19|20)\d{2})$/m);
      if (bu && MONTHS[bu[1].toLowerCase()]) u = bu;
    }
    if (!u || !MONTHS[u[1].toLowerCase()]) {
      // "Year ended 30 September" over the year columns (ThaiBev): the latest column's year
      const d = head.match(/(?:year ended|as at|as of)\s+(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\b/i);
      const years = d && MONTHS[d[2].toLowerCase()] ? findHeader(page.split('\n'))?.years : null;
      if (!years?.length) return null;
      return `${Math.max(...years)}-${String(MONTHS[d[2].toLowerCase()]).padStart(2, '0')}-${String(Number(d[1])).padStart(2, '0')}`;
    }
    return `${u[3]}-${String(MONTHS[u[1].toLowerCase()]).padStart(2, '0')}-${String(Number(u[2])).padStart(2, '0')}`;
  }
  const mo = MONTHS[m[2].toLowerCase()];
  if (!mo) return null;
  return `${m[3]}-${String(mo).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`;
}

const saysFinancialYear = (page) => /financial year ended|year ended/i.test(top(page, 20));

/** The day after the same date one year earlier: a 12-month period ending on periodEnd. */
export function yearStart(periodEnd) {
  const d = new Date(`${periodEnd}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function shiftYears(periodEnd, years) {
  const d = new Date(`${periodEnd}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

/** Group columns come first in Singapore reports; refuse pages that put "Company" first. */
function groupFirst(page, headerLine) {
  const above = page.split('\n').slice(0, headerLine).join(' ');
  const g = above.search(/\bGroup\b/);
  const c = above.search(/\bCompany\b(?!\s*(\(|of|'s))/);
  return !(c !== -1 && g !== -1 && c < g);
}

// Field rules: statement, label pattern, and how to combine matches.
const RULES = [
  { field: 'revenue', st: 'is', re: /^(total )?(operating )?revenue$|^turnover$|^sales$|^total income$|^income before operating expenses$|^total operating income$|^gross revenue$|^revenue from contracts with customers$|^(gross |total )?property income$/i },
  { field: 'netIncome', st: 'is', re: /^((net )?(profit|loss|income|profit\s*\/\s*\(loss\)|\(loss\)\s*\/\s*profit)( for the (year|period))?,?)?\s*(attributable to:?\s*)?(owners|shareholders|equity holders|equity shareholders|ordinary shareholders|unitholders|stapled securityholders)( of the (company|bank|trust|reit|parent)| of [\w&'’., -]{1,40} trust)?$|^(total return (for the (year|period) )?(attributable to:?\s*)?)?unitholders( of [\w&'’., -]+)?( and cppu holders?)?$|^profit for the (financial )?year\s*\/\s*comprehensive income attributable to (owners|equity holders|shareholders) of the company$/i, after: /attributable to/i },
  // a REIT's total return, or a company's profit for the year, when nothing is attributed to anyone else
  // (Parkway Life, Frasers Centrepoint, Food Empire, Bukit Sembawang)
  { field: 'totalReturn', st: 'is', re: /^total return(\s*\/\s*\(loss\))? (for the (financial )?(year|period)|after (income )?tax)( after income tax)?( before distribution)?$|^(net )?profit(\s*\/\s*\(loss\))? for the (financial )?year(,? net of tax)?( representing total comprehensive income for the year)?$/i },
  { field: 'epsDilutedCents', st: 'is', re: /^[-–]?\s*(basic and )?diluted( earnings per (ordinary )?(share|unit)( attributable to (owners|equity holders|shareholders|ordinary shareholders) of the (company|parent))?)?(\s*\(([^)]*)\))?$/i, cents: true },
  { field: 'epsBasicCents', st: 'is', re: /^[-–]?\s*basic( earnings per (ordinary )?(share|unit))?(\s*\(([^)]*)\))?$|^earnings(\s*\/\s*\(loss\))? per unit attributable to unitholders of [\w&'’., -]{1,40} trust$/i, cents: true },
  { field: 'totalAssets', st: 'bs', re: /^total assets$/i },
  { field: 'totalLiabilities', st: 'bs', re: /^total liabilities$/i },
  { field: 'currentAssets', st: 'bs', re: /^(total )?current assets$/i },
  { field: 'currentLiabilities', st: 'bs', re: /^(total )?current liabilities$/i, abs: true },
  { field: 'equity', st: 'bs', re: /^(total )?equity attributable to (owners|shareholders|equity holders|ordinary shareholders)( of the (company|bank|parent|group))?$|^(total )?shareholders['’]? funds?$|^shareholders['’]? equity$|^share capital (&|and) reserves$|^(total )?unitholders['’]? funds$/i },
  // preferred over "Unitholders' funds", which can be one line above a hedging reserve (Mapletree Industrial 2010),
  // unless perpetual securities are part of it (Mapletree Industrial 2022)
  { field: 'netAssetsToUnitholders', st: 'bs', re: /^net assets attributable to unitholders( of [\w&'’., -]+)?$/i },
  { field: 'totalEquity', st: 'bs', re: /^total (equity|deficit|capital deficiency)$/i },
  { field: 'nonControllingInterests', st: 'bs', re: /^(non[-–—]\s?controlling|minority) interests?$/i },
  { field: 'subsidiaryEquityInstruments', st: 'bs', re: /^(other equity instruments|perpetual (capital )?securities) issued by (a )?subsidiar(y|ies)$/i },
  { field: 'perpetualSecurities', st: 'bs', re: /^perpetual (capital )?securities( holders(['’]? funds)?)?$|^other equity instruments$|^convertible perpetual preferred units( \(.{1,8}\))?( holder['’]?s['’]? funds)?$/i },
  { field: 'cash', st: 'bs', re: /^(cash and (cash equivalents|bank balances|short-term deposits)|bank balances,? (and )?(other liquid funds|deposits and cash|cash)|cash and fixed deposits|bank balances)$/i },
  { field: 'cashAtYearEnd', st: 'cf', re: /^cash and cash equivalents,? at (31(st)? (december|march|june|september)|(the )?end of (the )?(financial )?(year|period))$/i },
  { field: 'goodwill', st: 'bs', re: /^goodwill$/i },
  { field: 'intangibles', st: 'bs', re: /^(other )?intangible assets( excluding goodwill)?$/i, combined: true },
  { field: 'operatingCashFlow', st: 'cf', re: /^net cash (flows? )?(from|generated from|inflows? from|provided by|used in|(from|generated from|provided by|inflow from)\s*\/\s*\(?used in\)?|\(?used in\)?\s*\/\s*(generated from|from|provided by))( from| by)? operating activities( carried forward)?$|^cash flows? (from|generated from|\(?used in\)?) operating activities$/i },
  { field: 'capex', st: 'cf', re: /^capital expenditure$|^(payments? for |purchases? of |acquisitions? of |additions? to |payments? for (the )?(purchase|acquisition) of )(property, plant (and|&) equipment|property and equipment|properties and other fixed assets|fixed assets|tangible assets|vehicles, premises and equipment)( and (software|intangible assets))?$/i, abs: true },
  { field: 'dividendsPaid', st: 'cf', re: /^(final |interim |special )?(one-tier tax[- ]exempt )?dividends? paid (to (owners|shareholders|equity holders|ordinary shareholders)( of the (company|bank))?|on ordinary shares|by the company)(,? net of scrip dividends?)?$|^dividends paid$|^distributions? paid to unitholders$|^distributions to unitholders$/i, sum: true, abs: true },
];

const BORROWING = /borrowings|loans|bonds|notes|debt securities|debentures/i;
const NOT_DEBT = /lease|receivable|payable to|derivative/i;

/**
 * pages: array of page texts (1-based page = index + 1). url: document link stored in src.
 * pageRef(i): { url, page } for page index i, when the report is split across several PDFs.
 * Returns { extractions: [{ periodStart, periodEnd, values, src }], notes: string[] }.
 */
export function extractStatements(pages, { url, pageRef = (i) => ({ url, page: i + 1 }) } = {}) {
  const notes = [];
  const found = { is: [], bs: [], cf: [] };
  pages.forEach((p, i) => {
    const k = classifyPage(p);
    if (k && findHeader(p.split('\n'))) found[k].push(i); // contents pages have no year header
  });
  // no separate income statement: read profit or loss from a combined comprehensive income statement
  if (!found.is.length) {
    pages.forEach((p, i) => { if (isCombinedIncomeStatement(p) && findHeader(p.split('\n'))) found.is.push(i); });
  }
  for (const k of ['is', 'bs', 'cf']) if (!found[k].length) notes.push(`no ${k} page found`);

  // group consecutive pages into runs. A run is usable when it has a period date, table units and
  // a key line (highlights and review pages often have the first two). The income statement is the
  // first usable run; the balance sheet and cash-flow runs are the usable ones closest after it,
  // since the primary statements are printed together.
  const KEY = { is: /revenue|total (operating )?income|profit before (income )?tax|^total return.*before (income )?tax/i, bs: /^(total (assets|liabilities|equity)|net assets|net current (assets|liabilities)|shareholders['’] funds)$/i, cf: /operating activities/i };
  const ok = (k, g) => periodEndFrom(pages[g[0]])
    && findHeader(pages[g[0]].split('\n'))?.units.scale
    && g.some((i) => parseRows(pages[i]).rows.some((r) => KEY[k].test(r.label)));
  const groupsOf = (idx, k) => {
    const groups = [];
    for (const i of idx) {
      const last = groups.at(-1);
      // the entity's own statement right after the consolidated one ("Statement of financial position of
      // Hutchison Port Holdings Trust") is not part of it
      const own = last && /consolidated/i.test(top(pages[last[0]], 7)) && !/consolidated/i.test(top(pages[i], 7));
      // and "Balance Sheets - Company" after "Balance Sheets - Group" (Yangzijiang Shipbuilding 2025),
      // unless the group page alone can't be read (Great Eastern 2009)
      const head8 = (j) => pages[j].split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8);
      const companyOnly = last && head8(last[0]).some((l) => /\bgroup\b/i.test(l)) && head8(i).some((l) => /\bcompany\b/i.test(l))
        && !head8(i).some((l) => /\bgroup\b/i.test(l)) && ok(k, last);
      if (last && i === last.at(-1) + 1 && !own && !companyOnly) last.push(i); else groups.push([i]);
    }
    return groups;
  };
  const usable = (k) => groupsOf(found[k], k).filter((g) => ok(k, g));
  const runs = { is: usable('is')[0] ?? [] };
  const base = runs.is[0] ?? -1;
  for (const k of ['bs', 'cf']) {
    const u = usable(k);
    runs[k] = (base >= 0 ? u.slice().sort((a, b) => Math.abs(a[0] - base) - Math.abs(b[0] - base))[0] : null) ?? u[0] ?? [];
  }
  // a statement carried over to the next page without repeating its title (SGX 2024: liabilities and
  // equity on the page after the assets): same year columns, and lines that belong to that statement
  const MORE = { is: /attributable to|earnings per (ordinary )?(share|unit)/i, bs: /^(total liabilities|total equity|net assets)$/i, cf: /^net cash .*(investing|financing) activities$|^cash flows from (investing|financing) activities$/i };
  for (const k of ['is', 'bs', 'cf']) {
    const run = runs[k];
    const years = run.length ? findHeader(pages[run[0]].split('\n'))?.years.join() : null;
    for (let next = run.at(-1) + 1; years && next < pages.length; next++) {
      const p = pages[next];
      if (classifyPage(p) || isCombinedIncomeStatement(p) || /notes to the|statements? of changes in equity/i.test(top(p, 7))) break;
      if (findHeader(p.split('\n'))?.years.join() !== years) break;
      // the company's own statement on the next page, headed "Company" alone (Pan-United 2019)
      const lines8 = (j) => pages[j].split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8);
      if (lines8(run[0]).some((l) => /^(the )?group\b/i.test(l)) && lines8(next).some((l) => /^(the )?company$/i.test(l))
        && !lines8(next).some((l) => /^(the )?group\b/i.test(l))) break;
      const { rows } = parseRows(p);
      if (rows.some((r) => /^balance at\b/i.test(r.label)) || !rows.some((r) => MORE[k].test(r.label.replace(/\s+/g, ' ').trim()))) break;
      run.push(next);
    }
  }

  const anchor = runs.is[0] ?? runs.bs[0] ?? runs.cf[0];
  if (anchor == null) return { extractions: [], notes };
  const periodEnd = periodEndFrom(pages[runs.is[0] ?? runs.cf[0] ?? anchor]);
  if (!periodEnd) { notes.push('period end not found'); return { extractions: [], notes }; }
  const fullYear = runs.is.length ? saysFinancialYear(pages[runs.is[0]]) : true;
  if (!fullYear) { notes.push('income statement is not for a financial year'); return { extractions: [], notes }; }
  const fy = Number(periodEnd.slice(0, 4));

  // columns: [current, prior] per statement
  const cols = [{ values: {}, src: {}, periodEnd }, { values: {}, src: {}, periodEnd: shiftYears(periodEnd, -1) }];
  let currency = null;
  let unitsOk = true;
  const scales = new Set();

  let seq = 0;
  const take = (col, field, value, page, label) => {
    if (value == null) return;
    cols[col].values[field] = value;
    cols[col].src[field] = { ...pageRef(page), label };
    (cols[col].order ??= {})[field] ??= seq++;
  };

  for (const st of ['is', 'bs', 'cf']) {
    let section = null;
    let runScale = null;
    for (const pi of runs[st]) {
      const { header, rows } = parseRows(pages[pi]);
      if (!header) { notes.push(`${st} p${pi + 1}: no year header`); continue; }
      if (!groupFirst(pages[pi], header.lineIndex)) { notes.push(`${st} p${pi + 1}: company columns before group`); continue; }
      // a continuation page that doesn't repeat the units reads in the units of the run's first page
      const scale = header.units.scale ?? runScale;
      runScale ??= header.units.scale;
      const cur = header.units.currency ?? detectUnits(top(pages[pi], 25)).currency;
      if (!scale) { unitsOk = false; notes.push(`${st} p${pi + 1}: units not detected`); continue; }
      scales.add(scale);
      if (cur) currency ??= cur;
      if (cur && currency && cur !== currency) { unitsOk = false; notes.push(`currency mismatch ${cur} vs ${currency}`); }
      const ci = [header.years.indexOf(fy), header.years.indexOf(fy - 1)];
      if (ci[0] === -1) { notes.push(`${st} p${pi + 1}: no ${fy} column`); continue; }
      let afterAttributable = false;
      let currentClosed = false; // past "Net current assets": later unlabeled totals aren't current items
      let prevLabel = '';
      for (const [ri, row] of rows.entries()) {
        const nextLabel = (rows[ri + 1]?.label ?? '').replace(/\s+/g, ' ').trim();
        if (row.section && row.section !== section) { section = row.section; }
        const label = row.label.replace(/\s+/g, ' ').trim();
        if (/^net current (assets|liabilities)|^total liabilities$|^net assets$|^represented by/i.test(label) || /^represented by/i.test(row.heading ?? '')) currentClosed = true;
        if (/attributable to:?$/i.test(prevLabel) || /^attributable to/i.test(label) || /attributable to/i.test(row.heading ?? '')) afterAttributable = true;
        for (const [c, colIdx] of ci.entries()) {
          if (colIdx === -1) continue;
          const raw = row.figures[colIdx];
          if (raw == null) continue;
          const units = (cents) => (cents ? centsToUnits(raw) : toUnits(raw, scale));
          // section subtotals printed without a label
          // (the last one before "Net current assets" wins: it includes assets held for sale)
          if (st === 'bs' && label === '' && section === 'current assets' && !currentClosed) take(c, 'currentAssets', units(), pi, 'Current assets (total)');
          if (st === 'bs' && label === '' && section === 'current liabilities' && !currentClosed) take(c, 'currentLiabilities', units() == null ? null : Math.abs(units()), pi, 'Current liabilities (total)');
          // "Equity attributable to owners of the Company:" heading, its lines, then "Total" (Sembcorp)
          if (st === 'bs' && /^total$/i.test(label) && /^equity attributable to (the )?(owners|shareholders|equity holders)/i.test((row.heading ?? '').trim()) && cols[c].values.equity == null) take(c, 'equity', units(), pi, `${row.heading.trim().replace(/:$/, '')} (total)`);
          // "Profit attributable to owners of the Company:" heading, its lines, then an unlabeled total (CDL)
          if (st === 'is' && label === '' && /^(profit|\(loss\)\/profit|profit\/\(loss\)|loss) (for the year )?attributable to (the )?(owners|shareholders|equity holders) of the (company|parent)\b/i.test((row.heading ?? '').trim()) && cols[c].values.netIncome == null) take(c, 'netIncome', units(), pi, `${row.heading.trim().replace(/:$/, '')} (total)`);
          // "Operating revenue" heading, its lines, then an unlabeled total (SGX)
          if (st === 'is' && label === '' && /^(total )?(operating )?revenues?$/i.test((row.heading ?? '').trim())) take(c, 'revenue', units(), pi, `${row.heading.trim()} (total)`);
          // "Share capital ... reserves" then an unlabeled subtotal then "Non-controlling interests":
          // the subtotal is equity attributable to owners (perpetual securities above it are inside it when an
          // "Attributable to equity holders" heading opens the section, as at OCBC)
          if (st === 'bs' && label === '' && section === 'equity' && cols[c].values.equity == null && (!cols[c].values.perpetualSecurities || afterAttributable) && /^non[-–—]\s?controlling interests?$|^(other equity instruments|perpetual (capital )?securities) issued by (a )?subsidiar(y|ies)$/i.test(nextLabel)) take(c, 'equity', units(), pi, 'Equity attributable to owners of the Company (subtotal)');
          // footnote markers after the label ("(1)", "(a)"); a dash or bullet before it ("– Ordinary shareholders")
          // "Convertible Perpetual Preferred" / "Units (“CPPU”) holder’s funds" over two lines (OUE REIT 2019)
          const joined = /^convertible perpetual preferred$/i.test((row.heading ?? '').trim()) && /^units\b/i.test(label) ? `${row.heading.trim()} ${label}` : label;
          const ruleLabel = joined.replace(/\s*\((\d{1,2}|[a-z]|note \d+)\)$/i, '').replace(/^[–—•]\s*/, '').replace(/^allocated as:\s*/i, '');
          for (const r of RULES) {
            if (r.st !== st || !r.re.test(ruleLabel)) continue;
            if (r.field === 'netIncome' && !afterAttributable && !/attributable/i.test(label)) continue;
            if (r.field === 'cash' && section && section !== 'current assets') continue;
            let v;
            if (r.cents) {
              // EPS is printed in cents or in currency units; the label or its heading says which
              const ctx = `${label} ${row.heading ?? ''}`;
              // or a units line over the EPS block: "US¢  US¢" (Jardine C&C)
              const above = pages[pi].split('\n').slice(Math.max(0, row.line - 6), row.line).join(' ');
              if (row.cents || /cents|\(sen\)/i.test(ctx) || (/(^|\s)(US|S)?¢(\s|$)/.test(above) && !/\$/.test(ctx))) v = centsToUnits(raw);
              else if (/\((S?\$|US\$|SGD|USD|RM|RMB|HK\$)\)|dollars?/i.test(ctx) || /(^|\s)(US|S|HK)?\$(\s|$)/.test(above)) v = raw;
              else continue; // unknown unit: leave blank
            } else v = toUnits(raw, scale);
            if (r.abs) v = Math.abs(v);
            const prev = cols[c].values[r.field];
            if (r.sum && prev != null) { take(c, r.field, prev + v, pi, `${cols[c].src[r.field].label} + ${label}`); continue; }
            if (prev != null) continue; // first match wins (group statement before any segment table)
            take(c, r.field, v, pi, label);
          }
          // debt, by balance-sheet section; leases are not debt
          if (st === 'bs' && BORROWING.test(label) && !NOT_DEBT.test(label)) {
            const field = section === 'current liabilities' ? 'debtCurrent' : section === 'non-current liabilities' ? 'longTermDebt' : null;
            if (field) {
              const v = toUnits(raw, scale);
              const prev = cols[c].values[field];
              take(c, field, (prev ?? 0) + v, pi, prev != null ? `${cols[c].src[field].label} + ${label}` : label);
            }
          }
        }
        prevLabel = label;
      }
    }
  }

  // the primary statements of one report share their units; if they don't, a unit was misread
  if (scales.size > 1) { unitsOk = false; notes.push(`statements disagree on units (${[...scales].join(', ')})`); }

  // balance sheets in the net-assets format (SIA, Genting Singapore) print no total assets or total
  // liabilities, but the segment note does. Used only when total assets minus total liabilities there
  // equals the balance sheet's total equity.
  const segment = scales.size === 1 ? segmentTotals(pages, [fy, fy - 1]) : null;
  // a non-controlling interests line that could not be read still means total equity isn't the owners' equity
  // ... used as net profit only when the statement attributes it to no one (no "attributable to:" line,
  // no non-controlling interests) and there are no perpetual securities holders to share it
  const attributedIs = runs.is.some((i) => /attributable to:?\s*$|^\s*(non[-–—]\s?controlling|minority) interests?\b/im.test(pages[i]));
  const nciPrinted = runs.bs.some((i) => /^\s*(non[-–—]\s?controlling|minority) interests?\b/im.test(pages[i]));
  const extractions = cols.map((col) => {
    const v = col.values;
    // diluted EPS, else basic (AGENTS.md)
    if (v.epsDilutedCents != null) { v.epsDiluted = v.epsDilutedCents; }
    else if (v.epsBasicCents != null) { v.epsDiluted = v.epsBasicCents; col.src.epsDilutedCents = col.src.epsBasicCents; }
    if (col.src.epsDilutedCents) col.src.epsDiluted = col.src.epsDilutedCents;
    delete v.epsDilutedCents; delete v.epsBasicCents; delete col.src.epsDilutedCents; delete col.src.epsBasicCents;
    // perpetual securities printed above the owners' equity subtotal ("Shareholders' funds") are part of it
    if (v.perpetualSecurities != null && v.equity != null && col.order?.perpetualSecurities < col.order?.equity) delete v.perpetualSecurities;
    // equity instruments issued by a subsidiary belong to non-controlling holders (OCBC 2025)
    if (v.subsidiaryEquityInstruments != null) v.nonControllingInterests = (v.nonControllingInterests ?? 0) + v.subsidiaryEquityInstruments;
    delete v.subsidiaryEquityInstruments; delete col.src.subsidiaryEquityInstruments;
    // banks show no "cash and cash equivalents" line on the balance sheet: take the cash-flow statement's
    if (v.cash == null && v.cashAtYearEnd != null) { v.cash = v.cashAtYearEnd; col.src.cash = col.src.cashAtYearEnd; }
    delete v.cashAtYearEnd; delete col.src.cashAtYearEnd;
    const seg = segment?.[cols.indexOf(col)];
    if (seg && v.totalAssets == null && v.totalLiabilities == null && v.totalEquity != null) {
      const [scale] = scales;
      const ta = toUnits(seg.ta.value, scale);
      const tl = toUnits(seg.tl.value, scale);
      if (Math.abs(ta - tl - v.totalEquity) <= Math.max(1, Math.abs(v.totalEquity) * 0.001)) {
        v.totalAssets = ta; col.src.totalAssets = { ...pageRef(seg.ta.page), label: seg.ta.label };
        v.totalLiabilities = tl; col.src.totalLiabilities = { ...pageRef(seg.tl.page), label: seg.tl.label };
      }
    }
    // no non-controlling interests line: all equity belongs to the owners, so total equity is the figure
    if (v.equity == null && v.totalEquity != null && !('nonControllingInterests' in v) && !('perpetualSecurities' in v) && !nciPrinted) { v.equity = v.totalEquity; col.src.equity = col.src.totalEquity; }
    if (v.netIncome == null && v.totalReturn != null && !attributedIs && !nciPrinted && !('perpetualSecurities' in v) && !('nonControllingInterests' in v)) { v.netIncome = v.totalReturn; col.src.netIncome = col.src.totalReturn; }
    delete v.totalReturn; delete col.src.totalReturn;
    if (v.netAssetsToUnitholders != null && !('perpetualSecurities' in v)) { v.equity = v.netAssetsToUnitholders; col.src.equity = col.src.netAssetsToUnitholders; }
    delete v.netAssetsToUnitholders; delete col.src.netAssetsToUnitholders;
    delete v.totalEquity; delete col.src.totalEquity;
    // a single "intangible assets" line with no separate goodwill line is the combined figure
    if (v.intangibles != null && v.goodwill == null && /^intangible assets$/i.test(col.src.intangibles?.label ?? '')) {
      v.intangiblesInclGoodwill = v.intangibles; col.src.intangiblesInclGoodwill = col.src.intangibles;
      delete v.intangibles; delete col.src.intangibles;
    }
    v.reportingCurrency = currency;
    v.unitsDetected = unitsOk && currency != null;
    return { periodStart: yearStart(col.periodEnd), periodEnd: col.periodEnd, values: v, src: col.src };
  });
  if (!currency) {
    // tables printed in bare "$": use the report's own statement of its presentation currency
    currency = presentationCurrency(pages);
    for (const e of extractions) { e.values.reportingCurrency = currency; e.values.unitsDetected = unitsOk && currency != null; }
    if (!currency) notes.push('reporting currency not detected');
  }
  return { extractions, notes };
}

/** "The financial statements are presented in Singapore dollars" -> "SGD"; null if not stated. */
export function presentationCurrency(pages) {
  // "presented in Singapore dollars", "presented in the functional currency of the Company which is
  // Singapore Dollars" (Genting Singapore), "All figures are in Singapore Dollars"
  const re = /(?:(?:presented|expressed|stated|reported|denominated)(?:\s+[a-z]+){0,5}?\s+in\s+(?:the\s+)?(?:functional currency of the (?:company|group),? which is\s+)?|all (?:figures|amounts) (?:are )?in\s+)(Singapore dollars?|S\$|SGD|United States dollars?|US dollars?|US\$|USD|Renminbi|RMB|Malaysian Ringgit|Ringgit|Hong Kong dollars?|HK\$|Australian dollars?)/i;
  const map = [[/singapore|S\$|SGD/i, 'SGD'], [/united states|US|USD/i, 'USD'], [/renminbi|RMB/i, 'CNY'], [/ringgit/i, 'MYR'], [/hong kong|HK/i, 'HKD'], [/australian/i, 'AUD']];
  for (const p of pages) {
    const m = p.replace(/\s+/g, ' ').match(re);
    if (m) return map.find(([r]) => r.test(m[1]))?.[1] ?? null;
  }
  return null;
}

/**
 * Group total assets and total liabilities from the segment note: the last figure on a "Total assets" /
 * "Consolidated total assets" line, in the block headed by the year ("2023", "AS AT 31 MARCH 2024").
 * Returns one entry per year asked for: { ta: { value, page, label }, tl: {...} } or null.
 */
export function segmentTotals(pages, years) {
  const out = years.map(() => ({}));
  const LINE = /^\s*((consolidated )?total (assets|liabilities))\s{2,}(.*\S)\s*$/i;
  const YEAR = /^\s*(?:(?:group\s+)?|as at \d{1,2} [a-z]+ )((?:19|20)\d{2})\b/i;
  pages.forEach((p, pi) => {
    if (!/segment/i.test(p)) return;
    const lines = p.split('\n');
    let year = null;
    for (const line of lines) {
      const y = line.match(YEAR);
      if (y && !LINE.test(line)) { year = Number(y[1]); continue; }
      const m = line.match(LINE);
      if (!m || year == null) continue;
      const i = years.indexOf(year);
      if (i === -1) continue;
      const nums = m[4].split(/\s{2,}/);
      if (!nums.every((t) => /^\(?[\d,]+(\.\d+)?\)?$|^[-–]$/.test(t))) continue; // another table beside it
      const value = parseFigure(nums.at(-1));
      const key = /assets/i.test(m[3]) ? 'ta' : 'tl';
      if (value != null && value > 0 && !out[i][key]) out[i][key] = { value, page: pi, label: `${m[1]} (segment note)` };
    }
  });
  return out.map((o) => (o.ta && o.tl ? o : null));
}

/**
 * Weighted average diluted shares from the EPS note ("Weighted average number of ordinary shares
 * ... diluted earnings per share  16,557,030  16,558,374", in '000). Returns [current, prior] in units.
 */
export function dilutedSharesFromNotes(pages, fy) {
  for (let pi = 0; pi < pages.length; pi++) {
    const p = pages[pi];
    if (!/EARNINGS PER (ORDINARY )?(SHARE|UNIT)/i.test(p) || !/weighted average/i.test(p)) continue;
    const note = p.slice(p.search(/EARNINGS PER (ORDINARY )?(SHARE|UNIT)/i));
    // the share count can sit in its own small table above the profit table (DBS: "Number of shares
    // (millions)" or "('000)"), so read it block by block first, then the note as a whole
    // a note can hold several small tables, each under its own year header and units ("$'000" over the
    // profit, "Number of shares" over the share count: CDL), so read each table on its own too
    const lines = note.split('\n');
    const starts = lines.map((l, i) => (findHeader([l]) ? i : -1)).filter((i) => i >= 0);
    const tables = starts.map((st, j) => lines.slice(st, starts[j + 1] ?? lines.length).join('\n')).filter((b) => /weighted average/i.test(b));
    const blocks = [...note.split(/\n\s*\n/).filter((b) => /weighted average/i.test(b)), ...tables, note];
    for (const text of blocks) {
      const { header, rows } = parseRows(text);
      if (!header) continue;
      const ci = [header.years.indexOf(fy), header.years.indexOf(fy - 1)];
      // "Weighted average ... for diluted EPS"; a weighted-average row under a heading about dilution;
      // or a bare "Diluted" row under a "Weighted average number of ordinary shares ('000)" heading
      const row = rows.find((r) => /weighted average.*dilut/i.test(r.label))
        ?? rows.filter((r) => /weighted average/i.test(r.label) && !/basic/i.test(r.label) && /dilut/i.test(r.heading ?? '')).at(-1)
        ?? rows.find((r) => /^diluted$/i.test(r.label) && /weighted average/i.test(r.heading ?? ''))
        // only a basic count, and the note says diluted EPS is the same as basic
        ?? (/diluted earnings per (share|unit)\w*\s+(is|are)\s+(the\s+)?(same as|similar to|equal to|identical to)\s+(the\s+)?basic|no (potential(ly)? )?dilutive/i.test(p.replace(/\s+/g, ' '))
          ? rows.find((r) => /weighted average/i.test(r.label) && /basic/i.test(r.label)) : undefined);
      if (!row || ci[0] === -1) continue;
      // units printed with the row or the nearest heading above it ("(’000)") beat the table's ("In $ millions")
      let near = null;
      for (const r of rows.slice(0, rows.indexOf(row) + 1)) near = detectUnits(`${r.label} ${r.heading ?? ''}`).scale ?? near;
      // the year header nearest above the row (a note can have one per table)
      const tl = text.split('\n');
      let own = header;
      for (let j = row.line; j >= 0; j--) if (findHeader([tl[j]])) { own = findHeader(tl.slice(Math.max(0, j - 4), j + 14)) ?? header; break; }
      const counts = (u) => /\b(no\.?|number) of\b/i.test(u) && /\bshares\b/i.test(u);
      // a table of its own with no units, printing counts in full ("1,117,428,294"), is in shares (SATS)
      const full = own !== header && !own.units.scale && row.figures.some((f) => Math.abs(f ?? 0) >= 1e7);
      const scale = near ?? own.units.scale ?? (counts(own.unitsText) || full ? 1 : null)
        ?? header.units.scale ?? (counts(header.unitsText) ? 1 : null);
      if (!scale) continue;
      const values = ci.map((i) => (i === -1 ? null : toUnits(row.figures[i], scale)));
      // more than 50 billion shares means the units were misread (no SGX company has that many)
      if (values.some((x) => x != null && Math.abs(x) > 5e10)) continue;
      return { page: pi + 1, label: row.label, values };
    }
  }
  return null;
}
