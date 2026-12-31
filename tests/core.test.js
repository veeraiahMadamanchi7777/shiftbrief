'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../core.js');

const HEAD = ['Employee ID', 'Name', 'Date', 'Start', 'End', 'Role'];
const MAP = { employeeId: 0, name: 1, date: 2, start: 3, end: 4, role: 5 };
const read = (rows, opts, map = MAP) => C.readSchedule(C.toTable([HEAD, ...rows], 0), map, opts);
const codes = (list) => list.map((p) => p.code);
const row = (id, name, date, start, end, role = '') => [id, name, date, start, end, role];
const diff = (a, b, opts) => C.compare(read(a), read(b), opts);
const person = (result, id) => result.people.find((p) => p.id === id);
const load = (file) => {
  const rows = C.parseCsv(C.decodeText(fs.readFileSync(path.join(__dirname, '../samples', file))));
  const table = C.toTable(rows, C.guessHeaderRow(rows));
  return C.readSchedule(table, C.suggestMapping(table.headers));
};

test('decodeText handles BOMs, UTF-8 and Windows-1252', () => {
  assert.equal(C.decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])), 'A');
  assert.equal(C.decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0x00])), 'A');
  assert.equal(C.decodeText(new Uint8Array([0xfe, 0xff, 0x00, 0x41])), 'A');
  assert.equal(C.decodeText(new TextEncoder().encode('Zoë')), 'Zoë');
  assert.equal(C.decodeText(new Uint8Array([0x5a, 0x6f, 0xeb])), 'Zoë');
});

test('parseCsv handles quotes, newlines in quotes and CRLF', () => {
  assert.deepEqual(C.parseCsv('a,"b, ""c""\nd",e\r\n1,2,3\r\n'), [['a', 'b, "c"\nd', 'e'], ['1', '2', '3']]);
});

test('parseCsv detects semicolons and tabs, ignoring quoted ones', () => {
  assert.deepEqual(C.parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(C.parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(C.parseCsv('"a;b;c;d",x\n1,2'), [['a;b;c;d', 'x'], ['1', '2']]);
});

test('parseCsv keeps blank lines so row numbers match the spreadsheet', () => {
  assert.deepEqual(C.parseCsv('a,b\n\n1,2\n'), [['a', 'b'], [''], ['1', '2']]);
});

test('parseCsv rejects an unclosed quote', () => {
  assert.throws(() => C.parseCsv('a,"b\n1,2'), /quote/i);
});

test('header row is found under a title', () => {
  assert.equal(C.guessHeaderRow([['Rota week 3'], [''], ['Staff ID', 'Name', 'Date', 'From', 'To'], ['1', 'A', 'x', 'y', 'z']]), 2);
  assert.equal(C.guessHeaderRow([[''], ['foo', 'bar']]), 1);
});

test('toTable numbers rows, drops blanks and pads', () => {
  const t = C.toTable([['t'], [' ID ', ''], ['', ''], ['1', ' x ', 'extra'], ['2']], 1);
  assert.deepEqual(t.headers, ['ID', 'Column 2', 'Column 3']);
  assert.deepEqual(t.rows, [{ row: 4, cells: ['1', 'x', 'extra'] }, { row: 5, cells: ['2', '', ''] }]);
});

test('suggestMapping matches known headers only and refuses ties', () => {
  assert.deepEqual(C.suggestMapping(['Staff No', 'Staff Name', 'Shift Date', 'From', 'Until', 'Position']), MAP);
  const m = C.suggestMapping(['Emp. ID', 'Name', 'Date', 'Start', 'Start Time', 'Finish', 'Notes']);
  assert.deepEqual(m, { employeeId: 0, name: 1, date: 2, start: null, end: 5, role: null });
});

test('parseTime reads clear times', () => {
  const cases = { '9:00': 540, '09:00:00': 540, '17.30': 1050, '9am': 540, '9 AM': 540, '5:30 pm': 1050, '5:30 p.m.': 1050, '12am': 0, '12:15 PM': 735, '0:00': 0, '24:00': 1440 };
  for (const [text, minutes] of Object.entries(cases)) assert.deepEqual(C.parseTime(text), { ok: true, minutes }, text);
});

test('parseTime refuses unclear times', () => {
  for (const t of ['', '9', '0900', '25:00', '24:30', '9:75', '13pm', '0am', '13:00 pm', 'TBC', '9-5', '9:00 to 17:00']) {
    assert.equal(C.parseTime(t).ok, false, t);
  }
});

test('parseDate reads order-free dates', () => {
  for (const t of ['2026-01-13', '2026/01/13', '2026-01-13 00:00', '2026-01-13 00:00:00', '13 Jan 2026', '13-Jan-26', '13 January 2026', 'Jan 13, 2026', 'January 13 2026', '13th Jan 2026', 'Tue 13 Jan 2026', 'Tuesday, 13/01/2026', '13.01.2026', '01/13/2026']) {
    const r = C.parseDate(t, null);
    assert.equal(r.ok && r.iso, '2026-01-13', t);
  }
  assert.equal(C.parseDate('05/05/2026', null).iso, '2026-05-05');
});

test('parseDate uses the given order and never swaps to fit', () => {
  assert.equal(C.parseDate('05/01/2026', 'DMY').iso, '2026-01-05');
  assert.equal(C.parseDate('05/01/26', 'MDY').iso, '2026-05-01');
  assert.equal(C.parseDate('13/01/2026', 'MDY').ok, false);
  assert.equal(C.parseDate('05/01/2026', null).ok, false);
});

test('parseDate refuses bad dates', () => {
  for (const t of ['', '31/02/2026', '29 Feb 2026', '2026-13-01', '13 Jan', '46035', 'Mon 13 Jan 2026', 'Tue', '2026-01-13 09:00', '13/01', '1/2/3/2026']) {
    assert.equal(C.parseDate(t, 'DMY').ok, false, t);
  }
  assert.equal(C.parseDate('29 Feb 2028', null).ok, true);
});

test('readSchedule builds shifts, including overnight ones', () => {
  const s = read([row(' E1 ', 'Maya', '2026-01-16', '22:00', '06:00', 'Till'), row('E1', 'Maya', '2026-01-17', '16:00', '24:00')]);
  assert.equal(s.ready, true);
  assert.equal(s.dateOrder, null);
  assert.equal(s.roleMapped, true);
  assert.deepEqual(s.shifts, [
    { row: 2, employeeId: 'E1', name: 'Maya', date: '2026-01-16', start: 1320, end: 360, overnight: true, role: 'Till' },
    { row: 3, employeeId: 'E1', name: 'Maya', date: '2026-01-17', start: 960, end: 0, overnight: true, role: '' },
  ]);
});

test('ambiguous dates stop the file until an order is chosen', () => {
  const rows = [row('E1', 'Maya', '05/01/2026', '09:00', '17:00')];
  const s = read(rows);
  assert.equal(s.ready, false);
  assert.deepEqual(s.shifts, []);
  assert.deepEqual(codes(s.problems), ['ambiguous-date-order']);
  assert.equal(read(rows, { dateOrder: 'DMY' }).shifts[0].date, '2026-01-05');
  assert.equal(read(rows, { dateOrder: 'MDY' }).shifts[0].date, '2026-05-01');
});

test('one clear date settles the order for the file and says so', () => {
  const s = read([row('E1', 'Maya', '05/01/2026', '09:00', '17:00'), row('E1', 'Maya', '13/01/2026', '09:00', '17:00')]);
  assert.equal(s.dateOrder, 'DMY');
  assert.deepEqual(s.shifts.map((x) => x.date), ['2026-01-05', '2026-01-13']);
  const info = s.problems.find((p) => p.code === 'date-order-inferred');
  assert.equal(info.level, 'info');
  assert.equal(info.row, 3);
});

test('contradicting dates are fatal; a chosen order marks the impossible rows', () => {
  const rows = [row('E1', 'Maya', '13/01/2026', '09:00', '17:00'), row('E2', 'Tom', '01/14/2026', '09:00', '17:00')];
  assert.deepEqual(codes(read(rows).problems), ['mixed-date-order']);
  const s = read(rows, { dateOrder: 'DMY' });
  assert.equal(s.ready, true);
  assert.deepEqual(s.problems.map((p) => [p.code, p.level, p.row, p.employeeId]), [['unreadable-date', 'error', 3, 'E2']]);
});

test('a chosen order does not affect same-day-and-month or written dates', () => {
  const s = read([row('E1', 'M', '05/05/2026', '9:00', '10:00'), row('E1', 'M', '6 May 2026', '9:00', '10:00')], { dateOrder: 'MDY' });
  assert.deepEqual(s.shifts.map((x) => x.date), ['2026-05-05', '2026-05-06']);
});

test('mapping mistakes are fatal', () => {
  const rows = [row('E1', 'Maya', '2026-01-05', '09:00', '17:00')];
  assert.deepEqual(codes(read(rows, {}, { ...MAP, end: null }).problems), ['missing-column']);
  assert.deepEqual(codes(read(rows, {}, { ...MAP, end: 3 }).problems), ['column-reused']);
  assert.equal(read(rows, {}, { ...MAP, role: null }).roleMapped, false);
  assert.equal(read(rows, {}, { ...MAP, employeeId: 0, role: null }).ready, true);
});

test('an empty schedule is fatal', () => {
  assert.deepEqual(codes(read([]).problems), ['no-shifts']);
});

test('row errors name the row and the person', () => {
  const s = read([
    row('', 'Maya', '2026-01-05', '09:00', '17:00'),
    row('E2', 'Tom', 'soon', '09:00', '17:00'),
    row('E3', 'Ann', '2026-01-05', '9', '17:00'),
    row('E4', 'Bo', '2026-01-05', '09:00', '09:00'),
    row('E5', 'Cy', '2026-01-05', '24:00', '09:00'),
    row('E6', 'Di', '2026-01-05', '', ''),
  ]);
  assert.deepEqual(s.shifts, []);
  assert.deepEqual(s.problems.map((p) => [p.code, p.level, p.row, p.employeeId]), [
    ['missing-id', 'error', 2, null], ['unreadable-date', 'error', 3, 'E2'], ['unreadable-time', 'error', 4, 'E3'],
    ['zero-length', 'error', 5, 'E4'], ['unreadable-time', 'error', 6, 'E5'], ['unreadable-time', 'error', 7, 'E6'],
  ]);
  assert.match(s.problems[1].message, /soon/);
  assert.match(s.problems[1].message, /3/);
  assert.equal(s.problems[0].name, 'Maya');
});

test('days off, long shifts, repeated rows and blank names are reported, not errors', () => {
  const s = read([
    row('E1', 'Maya', '2026-01-05', 'OFF', ''), row('E1', 'Maya', '2026-01-06', 'day off', 'Day Off'),
    row('E1', 'Maya', '2026-01-07', '9:00', '5:00'),
    row('E1', 'Maya', '2026-01-08', '9:00', '17:00'), row('E1', 'Maya', '2026-01-08', '09:00', '17:00'),
    row('E2', '', '2026-01-08', '9:00', '17:00'),
  ]);
  assert.equal(s.ready, true);
  assert.equal(s.shifts.length, 3);
  assert.deepEqual(s.problems.map((p) => [p.code, p.level]), [
    ['day-off', 'info'], ['day-off', 'info'], ['long-shift', 'warning'], ['duplicate-row', 'warning'], ['missing-name', 'warning'],
  ]);
});

test('compare finds added, removed, changed and unchanged shifts', () => {
  const r = diff(
    [row('E1', 'Maya', '2026-01-12', '09:00', '17:00'), row('E1', 'Maya', '2026-01-13', '09:00', '17:00'), row('E1', 'Maya', '2026-01-14', '09:00', '17:00'), row('E2', 'Tom', '2026-01-12', '09:00', '17:00')],
    [row('E2', 'Tom', '2026-01-12', '9am', '5pm'), row('E1', 'Maya', '2026-01-16', '22:00', '06:00'), row('E1', 'Maya', '2026-01-13', '10:00', '18:00'), row('E1', 'Maya', '2026-01-12', '09:00', '17:00')],
  );
  const maya = person(r, 'E1');
  assert.equal(maya.status, 'changed');
  assert.deepEqual(maya.added.map((s) => s.date), ['2026-01-16']);
  assert.deepEqual(maya.removed.map((s) => s.date), ['2026-01-14']);
  assert.deepEqual(maya.changed.map((c) => [c.before.start, c.after.start]), [[540, 600]]);
  assert.equal(person(r, 'E2').status, 'unchanged');
  assert.deepEqual(r.people.map((p) => p.name), ['Maya', 'Tom']);
});

test('split shifts pair with the closest start time', () => {
  const r = diff(
    [row('E1', 'M', '2026-01-12', '09:00', '12:00'), row('E1', 'M', '2026-01-12', '18:00', '22:00')],
    [row('E1', 'M', '2026-01-12', '18:30', '22:00')],
  );
  const p = person(r, 'E1');
  assert.deepEqual(p.changed.map((c) => [c.before.start, c.after.start]), [[1080, 1110]]);
  assert.deepEqual(p.removed.map((s) => s.start), [540]);
});

test('a role change counts, unless only one file has roles', () => {
  const a = [row('E1', 'M', '2026-01-12', '09:00', '12:00', 'Till')];
  assert.equal(person(diff(a, [row('E1', 'M', '2026-01-12', '09:00', '12:00', 'Floor')]), 'E1').changed.length, 1);
  const noRole = read([row('E1', 'M', '2026-01-12', '09:00', '12:00'), row('E1', 'M', '2026-01-13', '09:00', '12:00')], {}, { ...MAP, role: null });
  const r = C.compare(read(a), noRole);
  assert.equal(person(r, 'E1').changed.length, 0);
  assert.deepEqual(codes(r.warnings), ['role-only-in-one-file']);
  const back = C.compare(noRole, read(a));
  assert.equal(person(back, 'E1').removed.length, 1);
  const s = C.compare(noRole, read([row('E1', 'M', '2026-01-12', '10:00', '12:00', 'Till')]));
  assert.doesNotMatch(C.buildMessage(person(s, 'E1')), /Till/);
});

test('an unreadable row in either file holds that person only', () => {
  const good = [row('E1', 'Maya', '2026-01-12', '09:00', '17:00'), row('E2', 'Tom', '2026-01-12', '09:00', '17:00')];
  const bad = [row('E1', 'Maya', '2026-01-12', '09:00', 'TBC'), row('E2', 'Tom', '2026-01-12', '10:00', '17:00')];
  for (const r of [diff(good, bad), diff(bad, good)]) {
    assert.equal(person(r, 'E1').status, 'held');
    assert.deepEqual(codes(person(r, 'E1').reasons), ['unreadable-row']);
    assert.equal(person(r, 'E2').status, 'changed');
  }
});

test('a person whose only rows are unreadable still appears', () => {
  const r = diff([row('E1', 'Maya', '2026-01-12', '09:00', '17:00')], [row('E1', 'Maya', '2026-01-12', '09:00', '17:00'), row('E9', 'Zed', '??', '09:00', '17:00')]);
  assert.equal(person(r, 'E9').status, 'held');
  assert.equal(person(r, 'E9').name, 'Zed');
});

test('a row without an ID holds people with that name, else warns', () => {
  const old = [row('E1', 'Maya Lopez', '2026-01-12', '09:00', '17:00')];
  const r = diff(old, [row('', 'maya  lopez', '2026-01-12', '09:00', '17:00'), row('E2', 'Tom', '2026-01-12', '09:00', '17:00')]);
  assert.equal(person(r, 'E1').status, 'held');
  const r2 = diff(old, [...old, row('', 'Nobody', '2026-01-12', '09:00', '17:00')]);
  assert.equal(person(r2, 'E1').status, 'unchanged');
  assert.deepEqual(codes(r2.warnings), ['unassigned-row']);
});

test('one ID with two names is held until confirmed', () => {
  const old = [row('E1', 'Sam Lee', '2026-01-12', '09:00', '17:00')];
  const now = [row('E1', 'Samantha Lee', '2026-01-12', '10:00', '17:00')];
  assert.deepEqual(codes(person(diff(old, now), 'E1').reasons), ['id-name-conflict']);
  const ok = person(diff(old, now, { confirmations: [{ id: 'E1', code: 'id-name-conflict' }] }), 'E1');
  assert.equal(ok.status, 'changed');
  assert.equal(ok.name, 'Samantha Lee');
  const both = diff(old, [...now, row('E1', 'Samantha Lee', '??', '10:00', '17:00')], { confirmations: [{ id: 'E1', code: 'id-name-conflict' }] });
  assert.equal(person(both, 'E1').status, 'held');
  assert.equal(person(diff(old, [...old, ...now]), 'E1').status, 'held');
  assert.equal(person(diff(old, [row('E1', ' SAM  LEE ', '2026-01-12', '10:00', '17:00')]), 'E1').status, 'changed');
});

test('lost leading zeros show up as the same name with another ID', () => {
  const r = diff([row('007', 'Maya', '2026-01-12', '09:00', '17:00')], [row('7', 'Maya', '2026-01-12', '09:00', '17:00')]);
  assert.ok(codes(person(r, '007').warnings).includes('same-name-different-id'));
  assert.ok(codes(person(r, '007').warnings).includes('not-in-new'));
  assert.ok(codes(person(r, '7').warnings).includes('same-name-different-id'));
});

test('someone with only days off in the new file is not reported as missing', () => {
  const r = diff([row('E1', 'M', '2026-01-12', '09:00', '17:00')], [row('E1', 'M', '2026-01-12', 'OFF', ''), row('E2', 'T', '2026-01-12', '09:00', '17:00')]);
  assert.deepEqual(codes(person(r, 'E1').warnings), []);
  assert.equal(person(r, 'E1').removed.length, 1);
});

test('a long shift among the changes holds the person until confirmed', () => {
  const old = [row('E1', 'M', '2026-01-12', '9:00', '17:00')];
  const now = [row('E1', 'M', '2026-01-12', '9:00', '5:00')];
  const p = person(diff(old, now), 'E1');
  assert.equal(p.status, 'held');
  assert.deepEqual(codes(p.reasons), ['long-shift']);
  assert.match(p.reasons[0].message, /12 Jan 2026/);
  assert.equal(person(diff(old, now, { confirmations: [{ id: 'E1', code: 'long-shift' }] }), 'E1').status, 'changed');
  assert.equal(person(diff(now, now), 'E1').status, 'unchanged');
});

test('a changed ID format holds both IDs until confirmed', () => {
  const old = [row('007', 'Maya', '2026-01-12', '09:00', '17:00')];
  const now = [row('7', 'Maya', '2026-01-12', '09:00', '17:00')];
  const r = diff(old, now);
  assert.deepEqual(r.people.map((p) => [p.id, p.status, codes(p.reasons)]), [['007', 'held', ['possible-id-change']], ['7', 'held', ['possible-id-change']]]);
  assert.match(r.people[0].reasons[0].message, /\b7\b/);
  const ok = diff(old, now, { confirmations: [{ id: '007', code: 'possible-id-change' }] });
  assert.equal(person(ok, '007').status, 'changed');
  assert.equal(person(ok, '7').status, 'held');
  const twoMayas = [...old, ...now];
  assert.deepEqual(diff(twoMayas, twoMayas).people.map((p) => p.status), ['unchanged', 'unchanged']);
});

test('a shift with neither ID nor name stops the file', () => {
  const s = read([row('E1', 'Maya', '2026-01-12', '09:00', '17:00'), row('', '', '2026-01-13', '09:00', '17:00')]);
  assert.equal(s.ready, false);
  assert.deepEqual(codes(s.problems), ['unidentified-shift']);
  assert.match(s.problems[0].message, /3/);
  assert.equal(read([row('E1', 'Maya', '2026-01-12', '09:00', '17:00'), row('', '', '2026-01-13', '9', '17')]).ready, false);
  assert.equal(read([row('E1', 'Maya', '2026-01-12', '09:00', '17:00'), row('', 'Total', '', '', '8')]).ready, true);
  assert.equal(read([row('E1', 'Maya', '2026-01-12', '09:00', '17:00'), row('', '', 'printed Monday', '', '')]).ready, true);
});

test('a file that looks like 12-hour times without am/pm gives a warning', () => {
  const has = (rows) => codes(read(rows).problems).includes('maybe-12-hour');
  assert.equal(has([row('E1', 'M', '2026-01-12', '1:00', '5:00')]), true);
  assert.equal(has([row('E1', 'M', '2026-01-12', '9:00', '17:00')]), false);
  assert.equal(has([row('E1', 'M', '2026-01-12', '9:00 am', '11:00 am')]), false);
  assert.equal(has([row('E1', 'M', '2026-01-12', '22:00', '6:00')]), false);
});

test('a row without an ID holds someone by any of their names, even once confirmed', () => {
  const old = [row('E1', 'Sam Lee', '2026-01-12', '09:00', '17:00'), row('', 'Sam Lee', '2026-01-13', '09:00', '17:00')];
  const now = [row('E1', 'Samantha Lee', '2026-01-12', '10:00', '17:00')];
  const p = person(diff(old, now, { confirmations: [{ id: 'E1', code: 'id-name-conflict' }] }), 'E1');
  assert.deepEqual(codes(p.reasons), ['unreadable-row']);
});

test('hold reasons say which file, row and names to check', () => {
  const good = [row('E1', 'Sam Lee', '2026-01-12', '09:00', '17:00')];
  const reasons = person(diff(good, [row('E1', 'Ann Fox', '2026-01-12', '09:00', 'TBC')]), 'E1').reasons;
  const text = Object.fromEntries(reasons.map((x) => [x.code, x.message]));
  assert.match(text['unreadable-row'], /New schedule.*2.*TBC/);
  assert.doesNotMatch(text['unreadable-row'], /row 2.*row 2/i);
  assert.match(text['id-name-conflict'], /Sam Lee/);
  assert.match(text['id-name-conflict'], /Ann Fox/);
  const r = diff(good, [...good, row('', 'Nobody', '2026-01-12', '09:00', '17:00')]);
  assert.match(r.warnings[0].message, /New schedule.*3/);
});

test('ignoring roles does not invent a removed shift', () => {
  const two = read([row('E1', 'M', '2026-01-12', '09:00', '12:00', 'Till'), row('E1', 'M', '2026-01-12', '09:00', '12:00', 'Floor')]);
  const noRole = read([row('E1', 'M', '2026-01-12', '09:00', '12:00')], {}, { ...MAP, role: null });
  assert.equal(person(C.compare(two, noRole), 'E1').status, 'unchanged');
  assert.equal(person(C.compare(noRole, two), 'E1').status, 'unchanged');
});

test('compare does not modify its inputs', () => {
  const a = read([row('E1', 'M', '2026-01-12', '09:00', '17:00'), row('', 'M', '2026-01-13', '09:00', '17:00')]);
  const before = structuredClone(a);
  C.compare(a, a);
  assert.deepEqual(a, before);
});

test('schedules for different periods or date orders give a warning', () => {
  const a = [row('E1', 'M', '2026-01-12', '09:00', '17:00')];
  const r = diff(a, [row('E1', 'M', '2026-01-19', '09:00', '17:00')]);
  assert.deepEqual(codes(r.warnings), ['date-range-differs']);
  assert.deepEqual(codes(diff(a, [row('E1', 'M', '2026-01-14', '09:00', '17:00')]).warnings), []);
  const dmy = read([row('E1', 'M', '05/01/2026', '09:00', '17:00')], { dateOrder: 'DMY' });
  const mdy = read([row('E1', 'M', '01/05/2026', '09:00', '17:00')], { dateOrder: 'MDY' });
  assert.deepEqual(codes(C.compare(dmy, mdy).warnings), ['date-order-differs']);
});

test('compare refuses a schedule that is not ready', () => {
  const ok = read([row('E1', 'M', '2026-01-12', '09:00', '17:00')]);
  assert.throws(() => C.compare(ok, read([])));
  assert.throws(() => C.compare(read([]), ok));
});

test('buildMessage gives the exact message', () => {
  const r = diff(
    [row('E1', 'Maya Lopez', '2026-01-13', '09:00', '17:00', 'Till'), row('E1', 'Maya Lopez', '2026-01-14', '09:00', '17:00', 'Till')],
    [row('E1', 'Maya Lopez', '2026-01-13', '10:00', '18:00', 'Till'), row('E1', 'Maya Lopez', '2026-01-16', '22:00', '06:00', 'Till')],
  );
  assert.equal(C.buildMessage(person(r, 'E1')), [
    'Hi Maya, your schedule has changed.', '',
    'Changed:', '- Tue 13 Jan 2026: now 10:00 to 18:00, Till (was 09:00 to 17:00, Till)', '',
    'Added:', '- Fri 16 Jan 2026: 22:00 to 06:00, ending Sat 17 Jan, Till', '',
    'Removed:', '- Wed 14 Jan 2026: 09:00 to 17:00, Till', '',
    'Please reply to confirm you have seen this.',
  ].join('\n'));
});

test('buildMessage handles 12-hour time, name forms and year ends', () => {
  const one = (name) => person(diff([row('E2', 'T', '2026-12-31', '09:00', '17:00')], [row('E1', name, '2026-12-31', '12:30', '00:00')]), 'E1');
  assert.equal(C.buildMessage(one('Lopez, Maya Ann'), { timeFormat: '12' }), [
    'Hi Maya, your schedule has changed.', '', 'Added:', '- Thu 31 Dec 2026: 12:30 pm to 12:00 am, ending Fri 1 Jan', '',
    'Please reply to confirm you have seen this.'].join('\n'));
  assert.match(C.buildMessage(one('')), /^Hi, your schedule has changed\./);
});

test('buildMessage refuses held and unchanged people', () => {
  const a = [row('E1', 'M', '2026-01-12', '09:00', '17:00')];
  assert.throws(() => C.buildMessage(person(diff(a, a), 'E1')));
  assert.throws(() => C.buildMessage(person(diff(a, [row('E1', 'M', '2026-01-12', '09:00', '?')]), 'E1')));
});

test('sample files give the documented result', () => {
  const r = C.compare(load('old-schedule.csv'), load('new-schedule.csv'));
  assert.deepEqual(Object.fromEntries(r.people.map((p) => [p.id, p.status])), {
    E01: 'changed', E02: 'changed', E03: 'unchanged', E04: 'held', E05: 'held', E06: 'changed', E07: 'changed', E08: 'changed',
  });
  assert.deepEqual(r.warnings, []);
  assert.match(C.buildMessage(person(r, 'E02')), /now 22:00 to 07:00, ending Tue 13 Jan, Stock \(was 22:00 to 06:00, ending Tue 13 Jan, Stock\)/);
  assert.deepEqual(codes(person(r, 'E06').warnings), ['not-in-new']);
  assert.deepEqual(codes(load('ambiguous-dates.csv').problems), ['ambiguous-date-order']);
});
