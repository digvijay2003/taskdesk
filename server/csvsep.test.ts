// The one CSV reader (csvsep.ts): the separator rule and the rows, as the to-do import, the password import and the
// CSV preview read them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvSeparator, parseCsv } from './csvsep.ts';

const sep = (text: string) => csvSeparator(text).sep;
const headerSep = (text: string) => csvSeparator(text, { header: true }).sep;

test('rows: quotes, "" escapes, CRLF, CR, newlines inside quotes, BOM, a blank line', () => {
  assert.deepEqual(parseCsv('﻿a,b,c\r\n1,"x, y","say ""hi"""\r\n2,"line1\r\nline2",\r\n'), [
    ['a', 'b', 'c'],
    ['1', 'x, y', 'say "hi"'],
    ['2', 'line1\r\nline2', ''],
  ]);
  assert.deepEqual(parseCsv('a,b\nc,d'), [['a', 'b'], ['c', 'd']], 'no line end at the end');
  assert.deepEqual(parseCsv('a,b\n\nc,d\n'), [['a', 'b'], [''], ['c', 'd']], 'a blank line is a row of one empty cell');
  assert.deepEqual(parseCsv('a,b\n \n\nc,d\n', { skipBlank: true }), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(parseCsv(''), []);
  assert.deepEqual(parseCsv('"",""'), [['', '']]);
  assert.deepEqual(parseCsv('Title;Description\rBuy milk, eggs, butter;Store\rCall Ada, Bob, Eve;Office'), [
    ['Title', 'Description'],
    ['Buy milk, eggs, butter', 'Store'],
    ['Call Ada, Bob, Eve', 'Office'],
  ]);
  assert.deepEqual(parseCsv('n,size\n1,5" pipe\n'), [['n', 'size'], ['1', '5" pipe']], 'a quote inside a cell opens no quoted field');
});

test('a space before a quoted field belongs to it', () => {
  assert.deepEqual(parseCsv('Title,Notes,Status\nShip, "Build, Done, QA pending",Open\n')[1], ['Ship', 'Build, Done, QA pending', 'Open']);
  assert.deepEqual(parseCsv('Title;Notes\nPlan;  "first; ""second""\nthird"'), [['Title', 'Notes'], ['Plan', 'first; "second"\nthird']]);
  assert.deepEqual(parseCsv('Title\tNotes\nPlan\t "a\tb"'), [['Title', 'Notes'], ['Plan', 'a\tb']]);
  assert.equal(sep('Name; "a, b, c, d"; "e, f"\nx;y;z\n'), ';');
});

test("Excel's sep= line names the separator and is no row", () => {
  assert.deepEqual(parseCsv('﻿sep=;\r\nTitle;Due Date\r\nShip;2026-12-25\r\n'), [['Title', 'Due Date'], ['Ship', '2026-12-25']]);
  assert.deepEqual(parseCsv('SEP=|\nTitle|Notes\nPlan|a,b\n'), [['Title', 'Notes'], ['Plan', 'a,b']]);
  assert.deepEqual(parseCsv('Title\nsep=;\n'), [['Title'], ['sep=;']], 'only before the header');
});

test('the separator: quoted names, one column, leading blank lines', () => {
  assert.deepEqual(parseCsv('a;b\n"x;1";"say ""hi"""\n'), [['a', 'b'], ['x;1', 'say "hi"']]);
  assert.deepEqual(parseCsv('Name;"Due date, local";"Tags, list"\nShip it;2026-12-20;"a, b"\n'), [['Name', 'Due date, local', 'Tags, list'], ['Ship it', '2026-12-20', 'a, b']]);
  assert.deepEqual(parseCsv('"Title, short"\tStatus\nA, B\tDone\n'), [['Title, short', 'Status'], ['A, B', 'Done']]);
  // No separator in the header: one column, so a comma or semicolon in a title is part of it.
  assert.deepEqual(parseCsv('Title\nBuy milk, eggs and bread\nCall Anna; ask about Friday\n"Quoted, too"\n'), [['Title'], ['Buy milk, eggs and bread'], ['Call Anna; ask about Friday'], ['Quoted, too']]);
  assert.deepEqual(parseCsv('﻿ \r\n\r\nTitle;Description\r\nBuy milk, eggs and bread;For Friday\r\n'), [['Title', 'Description'], ['Buy milk, eggs and bread', 'For Friday']]);
  assert.equal(sep('a\tb\tc'), '\t');
  assert.equal(sep('name;city;amount\nA;B;1,5'), ';');
});

test('the separator that gives every row the same width wins over more frequent punctuation', () => {
  assert.equal(sep('Name;Address, city\nAda;Main St, Unit 2, Paris\nBob;Broadway, New York'), ';');
  // Decimal commas: both , and ; give even widths; the comma loses when every comma sits between digits.
  assert.equal(sep('Price;Tax;Total\n10,00;1,10;11,10\n20,00;2,20;22,20\n'), ';');
  assert.equal(sep('01.02.2026;1,50;2,30;4,10\n02.02.2026;1,60;2,40;4,20\n'), ';');
  assert.equal(sep('1,5;2,5;3,5\n1,6;2,6;3,6\n'), ';');
});

test('the separator reads a sample: a row it cuts short, a quoted field it cuts short', () => {
  const longAmount = `30,${'0'.repeat(4100)}`;
  assert.equal(sep(`Price;Tax;Total\n10,00;1,10;11,10\n20,00;2,20;22,20\n${longAmount};3,30;33,30`), ';');
  assert.equal(sep(`id;notes\n42;"${'one, two, '.repeat(500)}"\n43;done, filed`), ';');
});

test('with a header only the header counts and none there is one column; the preview counts the first rows, else a comma', () => {
  const titled = 'Sales report December\nName;City;Amount\nAda;Paris;1,50\nBob;Rome;2,00\n';
  assert.equal(sep(titled), ';', 'a title line above the header');
  assert.equal(headerSep(titled), null);
  assert.equal(headerSep('Title\nBuy milk, eggs and bread\nPay rent, gas\n'), null);
  assert.equal(sep('just one line'), ',');
  assert.equal(headerSep('just one line'), null);
});

test('a quoted single-column header preserves semicolons in task titles (#9247)', () => {
  assert.deepEqual(parseCsv('"Title"\nCall Anna; ask Friday\n'), [['Title'], ['Call Anna; ask Friday']]);
});

test('a tab before a quoted field stays a TSV separator', () => {
  assert.deepEqual(parseCsv('First, Last\tMiddle\tNote\nDoe, John\t\t"hello"\nSmith, Jane\t\t"world"\n'), [
    ['First, Last', 'Middle', 'Note'],
    ['Doe, John', '', 'hello'],
    ['Smith, Jane', '', 'world'],
  ]);
  assert.deepEqual(parseCsv('A, B\tC\n\t"hello"\n\t"world"\n'), [['A, B', 'C'], ['', 'hello'], ['', 'world']]);
  assert.equal(sep('Name\tMiddle\tNote\nDoe, John, Jr.\t\t"hello"\nSmith, Jane, Sr.\t\t"world"\n'), '\t');
});
