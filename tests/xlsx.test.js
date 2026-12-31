'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const X = require('../xlsx.js');
const { makeXlsx } = require('./make-xlsx.js');

test('reads shared, inline, rich, formula and entity text, keeping gaps', async () => {
  const bytes = makeXlsx({
    shared: '<si><t>Maya &amp; Co</t></si><si><r><t>Zo</t></r><r><rPr><b/></rPr><t xml:space="preserve">&#235; </t></r><rPh sb="0" eb="1"><t>NO</t></rPh></si>',
    sheets: [{ name: 'Rota &amp; plan', data: '<row r="2"><c r="A2" t="s"><v>0</v></c><c r="C2" t="s"><v>1</v></c><c r="D2"/></row><row r="4"><c r="B4" t="inlineStr"><is><t>in</t></is></c><c r="C4" t="str"><f>A1&amp;"x"</f><v>calc</v></c><c r="D4"><v>42</v></c><c r="AA4" t="b"><v>1</v></c></row>' }],
  });
  const { sheets } = await X.readXlsx(bytes);
  assert.equal(sheets[0].name, 'Rota & plan');
  const r = sheets[0].rows;
  assert.deepEqual(r[0], ['']);
  assert.equal(r[1][0], 'Maya & Co');
  assert.equal(r[1][1], '');
  assert.equal(r[1][2], 'Zoë ');
  assert.deepEqual(r[2], ['']);
  assert.deepEqual(r[3].slice(0, 4), ['', 'in', 'calc', '42']);
  assert.equal(r[3][26], 'TRUE');
});

const dateRow = '<row r="1"><c r="A1" s="1"><v>46035</v></c><c r="B1" s="2"><v>0.375</v></c><c r="C1" s="3"><v>46035.729166666664</v></c><c r="D1" s="4"><v>46035</v></c><c r="E1" s="5"><v>12</v></c><c r="F1" s="6"><v>0.9999999</v></c><c r="G1"><v>46035</v></c></row>';
const styles = '<numFmts count="3"><numFmt numFmtId="164" formatCode="ddd\\ dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0 &quot;days&quot;"/><numFmt numFmtId="166" formatCode="[$-409]h:mm\\ AM/PM;@"/></numFmts>'
  + '<cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="20"/><xf numFmtId="22"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/></cellXfs>';

test('turns date and time cells into clear text', async () => {
  const { sheets } = await X.readXlsx(makeXlsx({ styles, sheets: [{ name: 'S', data: dateRow }] }));
  assert.deepEqual(sheets[0].rows[0].slice(0, 5), ['2026-01-13', '09:00', '2026-01-13 17:30', '2026-01-13', '12']);
  assert.match(sheets[0].rows[0][5], /^(00|24):00$/);
  assert.equal(sheets[0].rows[0][6], '46035');
});

test('honours the 1904 date system', async () => {
  const { sheets } = await X.readXlsx(makeXlsx({ styles, date1904: true, sheets: [{ name: 'S', data: '<row r="1"><c r="A1" s="1"><v>44573</v></c></row>' }] }));
  assert.equal(sheets[0].rows[0][0], '2026-01-13');
});

test('keeps workbook sheet order and works without compression', async () => {
  const cell = (t) => `<row r="1"><c r="A1" t="inlineStr"><is><t>${t}</t></is></c></row>`;
  const { sheets } = await X.readXlsx(makeXlsx({ store: true, reverseFiles: true, sheets: [{ name: 'One', data: cell('1') }, { name: 'Two', data: cell('2') }] }));
  assert.deepEqual(sheets.map((s) => [s.name, s.rows[0][0]]), [['One', '1'], ['Two', '2']]);
});

test('explains files it cannot read', async () => {
  await assert.rejects(X.readXlsx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), /CSV/);
  await assert.rejects(X.readXlsx(new TextEncoder().encode('hello')), /CSV/);
  await assert.rejects(X.readXlsx(makeXlsx({ sheets: [{ name: 'S', data: '' }] }).slice(0, 200)), Error);
});
