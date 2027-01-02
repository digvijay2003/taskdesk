// The one CSV reader: the separator rule and the RFC 4180 rows, for the to-do import (issueimport.ts), the password
// import (pwimport.ts) and the CSV preview (docview.ts). Tests in csvsep.test.ts.

/** Blank lines at the start, with an optional BOM. */
const LEADING_BLANK = /^\uFEFF?(?:[^\S\r\n]*(?:\r\n|\r|\n))*/;

/** How much of the text the separator rule reads: the first rows are enough, and a big file is not scanned twice. */
const SAMPLE = 4096;

/** A quoted field (spaces before it belong to it, not a tab which may be the separator), also one the sample cut short. */
const QUOTED_FIELD = /(^|[,;\t\r\n]) *"(?:[^"]|"")*(?:"|$)/g;

const SEPARATORS = [',', ';', '\t'];

/** A CSV text's separator and the text without its leading blank lines and Excel's `sep=` line. The separator is the
 * one that line names (Excel on European Windows re-saves CSVs with `;`). Else, over the first five rows with quoted
 * fields left out: the one of , ; or tab that alone gives every row the same width of two or more columns (so commas in
 * an unquoted address do not turn a ;-file into a comma file); of several such, not the comma when every comma sits
 * between digits (decimal commas, `1,50`); else the one there is most of. `header`: the first row is the header (the
 * imports map their columns by it), so only it is counted, and none there is a list of one column (null); without it
 * (the preview, where a title line may come first) all five rows count, and none at all is a comma. */
export function csvSeparator(text: string, { header = false }: { header?: boolean } = {}): { sep: string | null; body: string } {
  let body = text.replace(LEADING_BLANK, '');
  const directive = /^sep=([,;\t|])(?:\r\n?|\n)/i.exec(body);
  if (directive) body = body.slice(directive[0].length).replace(LEADING_BLANK, '');
  if (directive) return { sep: directive[1], body };
  // Keep quoted-only headers from disappearing when blank rows are filtered.
  const records = body.slice(0, SAMPLE).replace(QUOTED_FIELD, header ? '$1x' : '$1').split(/\r\n?|\n/);
  // The sample may end halfway through a row: use that row only when it is all there is.
  if (body.length > SAMPLE && records.length > 1) records.pop();
  const rows = records.filter((r) => r.trim() !== '').slice(0, 5);
  const none = header ? null : ',';
  if (!rows.length) return { sep: none, body };
  if (rows.length > 1) {
    const even = SEPARATORS.filter((s) => {
      const width = rows[0].split(s).length;
      return width > 1 && rows.every((r) => r.split(s).length === width);
    });
    if (even.length === 1) return { sep: even[0], body };
    if (even.length > 1 && even.includes(',') && !/(?<!\d),|,(?!\d)/.test(rows.join('\n'))) return { sep: even.find((s) => s !== ',')!, body };
  }
  const counted = header ? rows[0] : rows.join('\n');
  const [best, parts] = SEPARATORS.map((s) => [s, counted.split(s).length] as const).sort((a, b) => b[1] - a[1])[0];
  return { sep: parts > 1 ? best : none, body };
}

/** Each row of a CSV text with a known separator (null: one column, each line one cell), as RFC 4180 reads it: a
 * field that starts with a quote (spaces before it dropped) runs to the closing one, "" inside it is one quote and
 * line ends inside it are kept; CR, LF or CRLF end a row; a quote inside an unquoted field is a plain character. */
export function csvRows(text: string, sep: string | null, row: (cells: string[]) => void): void {
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (c === sep) cells.push(cell), (cell = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      cells.push(cell), row(cells), (cells = []), (cell = '');
    } else cell += c;
  }
  // The last line without a line end.
  if (cell !== '' || cells.length) cells.push(cell), row(cells);
}

/** The rows of a CSV file with a header (the imports), its separator found by `csvSeparator` with `header`. `skipBlank`
 * leaves out rows with nothing but spaces (the to-do import); without it a blank line is a row of one empty cell. */
export function parseCsv(text: string, { skipBlank = false }: { skipBlank?: boolean } = {}): string[][] {
  const { sep, body } = csvSeparator(text, { header: true });
  const rows: string[][] = [];
  csvRows(body, sep, (r) => {
    if (!skipBlank || r.some((c) => c.trim() !== '')) rows.push(r);
  });
  return rows;
}
