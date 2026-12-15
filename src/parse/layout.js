// Turns one page of `pdftotext -layout` text into table rows.
// A row is a label plus the figures printed in the table's value columns.
import { parseFigure, detectUnits } from '../units.js';

const NUM_TOKEN = /^(\(?[-−]?[\d,]+(\.\d+)?\)?|-|—|–|−)$/;
// a year row may start with a caption: "In $ millions   Note   2025  2024", "Group  Note  2025  2024"
// a restated comparative may carry a marker: "2024*", "2024(1)"
const YEAR_ROW = /^\s*(?:[A-Za-z0-9$'’‘() ]{0,40}\s{2,})?(?:Notes?\s+)?((19|20)\d{2}(\*+|\(\w\))?\s+){1,7}(19|20)\d{2}(\*+|\(\w\))?\s*$/;
// note references printed between the label and the figures: "15", "B2", "C16", "4.1", "12(a)", "B3c",
// or a list of them ("B1, B2", "21, 22")
const ONE_REF = '[A-Z]?\\d{1,2}(\\.\\d{1,2})?[a-z]?(\\([a-z0-9]+\\))?';
const NOTE_REF = new RegExp(`^${ONE_REF}(\\s*[,&]\\s*${ONE_REF})*$`);
const isNumToken = (t) => NUM_TOKEN.test(t);

/** Split a layout line into cells: runs of text separated by 2+ spaces. */
// a whole figure with thousands separators or decimals ("42,600,115", "(1,234)", "3.15"), not a fragment ("93,6")
const WHOLE_FIGURE = /^\(?[-−]?(\d{1,3}(,\d{3})+|\d+\.\d+)\)?$/;
export function cells(line) {
  // figures set one space apart ("42,600,115 44,316,388") are separate cells
  // a footnote marker one space after a figure ("477,493 (1)", Delfi 2023) is not part of it
  // and a dollar sign before a per-share figure ("$1.26", Great Eastern 2025) is not either
  return line.trim().split(/\s{2,}/).filter(Boolean).map((c) => c.replace(/^(\(?[-−]?\d[\d,.]*\)?) \(\d\)$/, '$1').replace(/^(\(?[-−]?)\$(?=\d[\d,]*\.\d+\)?$)/, '$1'))
    .flatMap((c) => (/\s/.test(c) && c.split(/\s+/).every((t) => WHOLE_FIGURE.test(t)) ? c.split(/\s+/) : [c]));
}

// financial years printed as "FY2023/24" or "2023/24" read as the year they end in (2024), padded to
// the same width so the column positions stay put (SIA)
const SPLIT_YEAR = /(?<![\w/])(FY)?((?:19|20)\d{2})[/–-](\d{2})(?![\w/])/g;
// and "FY23/24" (Mapletree Industrial Trust) as 2024
const SHORT_FY = /(?<![\w/])FY(\d{2})[/–-](\d{2})(?![\w/])/g;
function splitYears(line) {
  // a stray bracket after a year ("2025)       2024", Pan-United 2025)
  return line.replace(/(?<![(\w])((?:19|20)\d{2})\)(?=\s|$)/g, '$1 ').replace(SPLIT_YEAR, (m, fy, start, end) => {
    const y = Number(start.slice(0, 2) + end) + (Number(end) < Number(start.slice(2)) ? 100 : 0);
    if (y !== Number(start) + 1) return m;
    return String(y).padStart(m.length);
  // "FY 2015", and "FY 20191,2" with footnote markers (CapitaLand China Trust results announcements)
  }).replace(/(?<![\w/])FY\s((?:19|20)\d{2})(\d(?:,\d)*)?(?![\w/,])/g, (m, y) => y.padStart(m.length)).replace(/(?<![\w/])FY((?:19|20)\d{2})(?![\w/])/g, '  $1').replace(SHORT_FY, (m, start, end) => ((Number(start) + 1) % 100 === Number(end) ? String(2000 + Number(end)).padStart(m.length) : m));
}

/**
 * Find the year header row ("2026  2025  2026  2025") and the units printed near it
 * ("S$ Mil", "S$'000", "$m"). Returns null if the page has no year header.
 */
export function findHeader(lines) {
  // date headers ("31 Dec 2024   31 Dec 2023") read as their years
  const DATE = /\b\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+((?:19|20)\d{2})/gi;
  for (let i = 0; i < lines.length; i++) {
    const line = splitYears(lines[i]);
    const norm = line.replace(DATE, '$2').replace(/\b\d{1,2}[/.]\d{1,2}[/.]((?:19|20)\d{2})\b/g, '$1'); // "31/12/2023"
    // results announcements print a "%" change column after the years ("FY 2015   FY 2014   %")
    const hasPct = /(^|\s)%(\s|$)/.test(norm);
    if (!YEAR_ROW.test(hasPct ? norm.replace(/(^|\s)%(?=\s|$)/g, '$1 ') : norm)) continue;
    const layout = hasPct ? norm.trim().split(/\s+/).filter((t) => t === '%' || /^(19|20)\d{2}(\*+|\(\w\))?$/.test(t)).map((t) => (t === '%' ? '%' : 'y')) : null;
    const years = norm.trim().split(/\s+/).map((t) => t.replace(/(\*+|\(\w\))$/, '')).filter((t) => /^(19|20)\d{2}$/.test(t)).map(Number);
    // units are on the same line ("In $ millions"), just below, or just above the years
    const nonEmpty = (from, step) => {
      const out = [];
      for (let j = from; j >= 0 && j < lines.length && out.length < 4; j += step) if (lines[j].trim()) out.push(lines[j]);
      return out;
    };
    // look on the year line and below it first; the lines above are often the statement title
    const below = [norm.replace(/\b(19|20)\d{2}\b/g, ''), ...nonEmpty(i + 1, 1).filter((l) => !/\d[\d,]*\.\d|\d,\d{3}/.test(l))].join('  ');
    const above = nonEmpty(i - 1, -1).join('  ');
    const ub = detectUnits(below.replace(/\bNotes?\b/gi, ''));
    const ua = detectUnits(above.replace(/\bNotes?\b/gi, ''));
    const units = { currency: ub.currency ?? ua.currency, scale: ub.scale ?? ua.scale };
    // figures in full dollars: a line of bare "$" under the years, one per column (iFAST)
    const unitRow = nonEmpty(i + 1, 1)[0] ?? '';
    if (units.scale == null && /^\s*(notes?\s+)?((US|S)?\$\s+)*(US|S)?\$\s*$/i.test(unitRow) && (unitRow.match(/\$/g) ?? []).length >= years.length) units.scale = 1;
    const near = `${below}  ${above}`;
    // right edge of each year label, to place figures in rows that leave some columns blank
    const colEnds = [...line.matchAll(/\b(19|20)\d{2}\b/g)].map((m) => m.index + 4);
    // Jardine-style statements print three columns under each year: "Underlying business performance",
    // "Non-trading items" and "Total"; the Total column is the statutory figure
    const sub = lines.slice(i + 1, i + 7).join(' ');
    // and EPS notes print "Basic  Diluted" under each year (SIA): the second is the diluted figure
    const split = (sub.match(/\btotal\b/gi) ?? []).length === years.length && /underlying/i.test(sub) && /\bnon-/i.test(sub) && /\btrading\b/i.test(sub) ? 3
      : (sub.match(/\bbasic\s+diluted\b/gi) ?? []).length === years.length && years.length > 1 ? 2 : 1;
    // or print each entity's years side by side under its name ("HBT Group  H-REIT Group  Stapled Group",
    // CDL Hospitality Trusts): blank out the years of the other entities so the stapled group's columns are used
    const entLine = nonEmpty(i - 1, -1).slice(0, 3).find((l) => /\bstapled group\b/i.test(l));
    const ents = entLine ? entLine.trim().split(/\s{2,}/) : [];
    const b = ents.length > 1 && years.length % ents.length === 0 ? years.length / ents.length : 0;
    const s = ents.findIndex((e) => /\bstapled\b/i.test(e));
    if (b && s > 0 && years.every((y, j) => y === years[j % b])) years.forEach((_, j, a) => { if (Math.floor(j / b) !== s) a[j] = 0; });
    // stapled groups print several entities under each year ("Stapled Group  Far East H-REIT  Far East H-BT"):
    // the first column of each year is the stapled group (Far East Hospitality Trust)
    const below4 = lines.slice(i + 1, i + 5);
    const stapled = years.length > 1 && below4.some((l) => (l.match(/\bstapled\b/gi) ?? []).length === years.length);
    // count entity columns on the units line ("$’000" under each), or on the "Group  H-REIT  H-BT  Group ..." line
    const unitCols = stapled ? Math.max(0, ...lines.slice(i + 1, i + 7).map((l) => (l.match(/\$\s?['’]?000\b/g) ?? []).length)) : 0;
    const ent = stapled ? below4.find((l) => (l.match(/\bgroup\b/gi) ?? []).length === years.length) : null;
    const group = unitCols > years.length ? unitCols / years.length
      : ent ? ent.trim().split(/\s+/).filter((t) => !/^notes?$/i.test(t)).length / years.length : 0;
    if (Number.isInteger(group) && group > 1) return { lineIndex: i, years, units, unitsText: near.trim(), colEnds, split, firstOf: group };
    return { lineIndex: i, years, units, unitsText: near.trim(), colEnds, split, ...(layout ? { layout } : {}) };
  }
  return null;
}

/**
 * For a row with fewer figures than columns ("Basic   2.76   3.56" under Group and Bank columns):
 * put each figure in the column whose year label ends nearest to where the figure ends.
 * Returns one token (or null) per column, or null when a figure doesn't line up with any column.
 */
function placeByPosition(line, colEnds, labelLen) {
  if (!colEnds?.length) return null;
  const gaps = colEnds.slice(1).map((e, j) => e - colEnds[j]);
  const tol = Math.min(8, ...gaps.map((g) => g / 2));
  const out = colEnds.map(() => null);
  let found = 0;
  // ("$1.66": a dollar sign before a per-share figure, Great Eastern; a space keeps the positions)
  for (const m of line.replace(/(?<=^|[\s(])\$(?=\d[\d,]*\.\d+\)?(\s|$))/g, ' ').matchAll(/\S+/g)) {
    const t = m[0];
    if (!NUM_TOKEN.test(t) || m.index < labelLen) continue;
    const end = m.index + t.length;
    let best = -1; let dist = Infinity;
    colEnds.forEach((e, j) => { const d = Math.abs(e - end + (t.endsWith(')') ? 1 : 0)); if (d < dist) { dist = d; best = j; } });
    if (dist >= tol) continue; // e.g. a note number left of the first column
    if (out[best] != null) return null;
    out[best] = t; found++;
  }
  return found ? out : null;
}

/**
 * Parse rows below the header. Each row: { label, figures: (number|null)[], section, heading, line }.
 * figures has one entry per year column; rows with fewer printed values than columns are skipped,
 * since we can't tell which column a figure belongs to.
 */
export function parseRows(pageText) {
  const lines = pageText.split('\n');
  const header = findHeader(lines);
  if (!header) return { header: null, rows: [] };
  const k = header.years.length;
  const rows = [];
  let section = null;
  let pendingLabel = '';
  let heading = null; // last text-only line, e.g. "Attributable to:"
  for (let i = header.lineIndex + 1; i < lines.length; i++) {
    // EPS printed with its unit beside each figure: "69.4 cents   21.3 cents" (CDL)
    // (or "15.9¢   23.0¢", Frasers Property)
    // a "% change" column can say "N.M." (not meaningful): read it as a placeholder so the columns line up
    if (header.layout) lines[i] = lines[i].replace(/(^|\s)N\.?M\.?(?=\s|$)/gi, (m, sp) => sp + '-'.padEnd(m.length - sp.length));
    const centsRow = /\d\s+cents\b.*\d\s+cents\b/i.test(lines[i]) || /\d\)?\s?¢.*\d\)?\s?¢/.test(lines[i]);
    const line = centsRow ? lines[i].replace(/(\d\)?)(\s+cents\b|\s?¢)/gi, (m, d, c) => d + ' '.repeat(c.length)) : lines[i];
    if (!line.trim()) { pendingLabel = ''; continue; }
    const parts = cells(line);
    // drop trailing text cells (side tabs such as "Overview" printed beside the table)
    let end = parts.length;
    while (end > 0 && !isNumToken(parts[end - 1]) && parts.slice(0, end - 1).some(isNumToken)) end--;
    const used = parts.slice(0, end);
    let firstNum = used.findIndex(isNumToken);
    if (firstNum === -1) {
      const text = used.join(' ').trim();
      const sec = text.replace(/^(less|add):\s*/i, '');
      if (/^(current|non[-–—]\s?current)\s+(assets|liabilities)$/i.test(sec)) section = sec.toLowerCase().replace(/^non[-–—]\s?/, 'non-');
      else if (/^(share capital|capital and reserves|equity)\b/i.test(text) && (!/attributable/i.test(text) || /^equity attributable/i.test(text))) section = 'equity';
      pendingLabel = text;
      // a label broken over lines ("Shareholders of the" / "Company") is not a heading
      if (text && !/\b(of|the|and|to|in|for|from|on)$/i.test(text)) heading = text;
      continue;
    }
    // a cell like "Borrowings (unsecured) 29" keeps its note number inside the text cell
    const labelCells = used.slice(0, firstNum);
    while (labelCells.length > 1 && NOTE_REF.test(labelCells[labelCells.length - 1])) labelCells.pop();
    const nums = used.slice(firstNum);
    let placed = null;
    if (header.firstOf) {
      // a row that doesn't fill every entity column can't be placed safely
      // (nor one whose figures came out broken into pieces: "1 1 5,546")
      if (nums.length < header.firstOf * k || nums.length > header.firstOf * k + 1) { pendingLabel = ''; continue; }
    } else if (nums.length < k) {
      placed = placeByPosition(line, header.colEnds, firstNum > 0 ? used.slice(0, firstNum).join(' ').length : 0);
      if (!placed) {
        // a line such as "Earnings per share ($)   14" (only a note number): keep it as a heading
        const text = labelCells.join(' ').trim();
        pendingLabel = '';
        if (text) heading = text;
        continue;
      }
    }
    let label = labelCells.join(' ').replace(/\s+\d{1,3}( ?\(\w\))?$/, '').trim();
    // continuation lines: "Weighted average number ... for calculation of" / " diluted earnings per share"
    if (pendingLabel && (label === '' || /^[a-z(]/.test(label) || /\b(of|the|and|to|in|for|from|on)$/i.test(pendingLabel))) label = `${pendingLabel} ${label}`.trim();
    let tokens = placed ?? (header.firstOf ? header.years.map((_, j) => nums.slice(-header.firstOf * k)[header.firstOf * j]) : nums.slice(-k));
    // drop the "%" change columns: take the year columns of the header's layout
    if (header.layout && !placed) {
      const L = header.layout.length;
      if (nums.length >= L) { const last = nums.slice(-L); tokens = header.layout.map((t, j) => (t === 'y' ? last[j] : null)).filter((t, j) => header.layout[j] === 'y'); }
      else tokens = nums.slice(0, k);
    }
    // three columns a year (underlying, non-trading, total): take each year's total;
    // EPS rows print only underlying and total
    if (header.split > 1 && !placed) {
      // (a note number may come first: "Revenue   3   33,817   400   34,217 ...")
      const n = header.split === 3 && nums.length >= 3 * k ? 3 : nums.length >= 2 * k ? 2 : 0;
      const last = nums.slice(-n * k);
      if (n) tokens = header.years.map((_, j) => last[n * j + n - 1]);
    }
    const figures = tokens.map((t) => (t == null ? null : parseFigure(t)));
    const dashes = tokens.map((t) => t != null && /^[-—–−]$/.test(t));
    rows.push({ label, figures: figures.map((f, j) => (f == null && dashes[j] ? 0 : f)), section, heading, line: i, ...(centsRow ? { cents: true } : {}) });
    pendingLabel = '';
  }
  return { header, rows };
}
