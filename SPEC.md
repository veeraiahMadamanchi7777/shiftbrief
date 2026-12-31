# ShiftBrief spec, version one

A manager picks two versions of a staff schedule and gets a ready-to-copy message for each employee whose shifts changed.

**Main rule: never produce a wrong message.** If something is unclear, say so and hold the message. Never guess and never silently skip a row.

## Constraints
- Opens by double-clicking `index.html` (`file://`). No server, build step, dependencies or network calls. Nothing is stored.
- Classic scripts, not ES modules (Chrome blocks modules on `file://`). Order: `core.js`, `xlsx.js`, `app.js`. Each file is wrapped in a function so its helpers do not become page globals.
- `core.js` and `xlsx.js` have no DOM use. In the browser they set `globalThis.ShiftBriefCore` and `globalThis.ShiftBriefXlsx`; in Node they also set `module.exports`. All logic lives there; `app.js` is only UI.
- File content reaches the page only through `textContent`, `value` or `createTextNode`; never `innerHTML` or similar.
- `index.html` has a CSP meta tag that includes `connect-src 'none'`.
- Tests: `node --test`. Test files are not to be changed by the implementer.
- Out of scope: AI, accounts, sending, PDF or image reading, optimisation.

## core.js

### `decodeText(uint8Array) -> string`
Honours UTF-8 and UTF-16 byte-order marks; otherwise strict UTF-8, falling back to windows-1252. The BOM is not in the result.

### `parseCsv(text) -> string[][]`
Delimiter comma, semicolon or tab, detected from unquoted characters in the first non-blank lines. RFC 4180 quotes, including newlines inside quotes and doubled quotes. LF and CRLF. A blank line becomes `[""]`, so index + 1 stays the spreadsheet row number; a final newline adds no row. An unclosed quote throws an `Error` whose message contains "quote".

### `guessHeaderRow(rows) -> index`
Among the first 15 rows, the one with the most recognised headers; ties go to the earliest; if none, the first non-blank row.

### `toTable(rows, headerIndex) -> { headers: string[], rows: [{ row, cells }] }`
`row` is the 1-based spreadsheet row. Headers and cells are trimmed. Fully blank rows are dropped. Short rows are padded with "". `headers` covers the widest row; blank headers become `Column N` (1-based).

### `suggestMapping(headers) -> { employeeId, name, date, start, end, role }`
Each value is a column index or `null`. Only an exact match, ignoring case, spaces and punctuation, against a short list of common names (such as Employee ID, Emp ID, Staff ID, Staff No, ID; Name, Employee Name, Employee, Staff Name; Date, Shift Date, Day; Start, Start Time, From, Shift Start; End, End Time, Finish, To, Until, Shift End; Role, Position, Job, Area). If two columns match one field, use `null`. The user can always change it.

### `parseTime(text) -> { ok: true, minutes } | { ok: false, reason }`
Accepts `9:00`, `09:00`, `09:00:00`, `17.30`, `9am`, `9 AM`, `5:30 pm`, `5:30 p.m.`. Without am/pm it is 24-hour. `24:00` gives 1440. Everything else is not ok: bare numbers (`9`, `0900`), `25:00`, `9:75`, `13pm`, `0am`, blank.

### `parseDate(text, order) -> { ok: true, iso } | { ok: false, reason }`
`order` is `'DMY'`, `'MDY'` or `null`.
- Order-free: `2026-01-13`, `2026/01/13`, the same with a trailing `00:00` or `00:00:00`, `13 Jan 2026`, `13-Jan-26`, `13 January 2026`, `Jan 13, 2026`, `January 13 2026`, `13th Jan 2026`.
- Numeric day/month with `/`, `-` or `.`, and a 2 or 4 digit year. Two digits mean 20YY.
- With `order` null, a numeric date is ok only if both orders give the same date (`05/05/2026`) or only one order is possible (`13/01/2026`).
- An optional leading weekday (`Tue`, `Tuesday`, optional comma) must match the date, else not ok.
- Not ok: impossible dates (`31/02/2026`), no year (`13 Jan`), serial numbers (`46035`), anything else.

### `readSchedule(table, mapping, { dateOrder = 'auto' }) -> schedule`
```
{ ready, shifts, problems, dateOrder, roleMapped }
shift   = { row, employeeId, name, date, start, end, overnight, role }
problem = { level: 'fatal'|'error'|'warning'|'info', code, row, employeeId, name, message }
```
`ready` is false if there is any fatal problem. `row`, `employeeId`, `name` are null when they do not apply. Messages are plain English and quote the offending value and row.

Fatal, whole file (`shifts` is empty):
- `missing-column`: any field except role is unmapped.
- `column-reused`: two fields use one column.
- `ambiguous-date-order`: `auto`, at least one date readable both ways as different dates, and nothing in the file settles it.
- `mixed-date-order`: `auto`, some dates only work day-first and others only month-first.
- `no-shifts`: no usable shift rows and no row errors.
- `unidentified-shift`: a row has neither an ID nor a name, but has a readable start or end time, or a readable date with something in the start or end cell (typical of merged cells). It could belong to anyone, so nobody's message is safe. The message lists the rows and says to fill in the ID on every row.

In `auto`, if some dates work in only one order and none contradict it, use that order for the file and add info `date-order-inferred` naming a proving row. `dateOrder` in the result is the order used, or `null` if none was needed.

Row errors (row left out of `shifts`, and the person is held by `compare`): `missing-id`, `unreadable-date`, `unreadable-time`, `zero-length` (start equals end; may be a typo or 24 hours).

Other:
- Employee IDs are compared exactly after trimming. `007` and `7` are different.
- End before start means the shift ends next day: `overnight: true`. An end of `24:00` is stored as `end: 0, overnight: true`. A start of `24:00` is `unreadable-time`.
- `day-off` info: start is OFF, Day off, Rest, RDO, Holiday or Leave (any case) and end is blank or the same word. No shift, not an error. Both cells blank is `unreadable-time`.
- `long-shift` warning: over 16 hours. Often a 12-hour time without am/pm. The shift is kept.
- `maybe-12-hour` warning, once per file (`row` null): there is at least one shift, no time in the file has am/pm, and every start and end is between 1:00 and 12:59. The times are read as 24-hour, and the message says so.
- `duplicate-row` warning: same ID, date, start, end and role as an earlier row. Counted once.
- `missing-name` warning: blank name; the shift is kept.

### `compare(oldSchedule, newSchedule, { confirmations = [] }) -> { people, warnings }`
Throws if either schedule is not ready. Does not modify its inputs.
```
person = { id, name, status: 'changed'|'held'|'unchanged', added, removed, changed: [{before, after}], reasons, warnings }
```
`reasons` and `warnings` hold `{ code, message }`. A confirmation is `{ id, code }`: the manager has checked that reason for that person, so it no longer holds them. `unreadable-row` can never be confirmed away. `people` covers every ID seen in shifts or in row errors in either file, sorted by name, then ID. `name` is the newest non-blank name.

Comparing one person:
1. Shifts with the same date, start, end and role are unchanged. If only one file has a role column mapped, ignore role and add result warning `role-only-in-one-file`; the messages then show no role, and one person's shifts that become identical without the role count once.
2. On each date, pair the remaining old and new shifts as `changed`, closest start time first (ties: earliest old, then earliest new).
3. What is left is `removed` or `added`. A shift moved to another date is one removed and one added.
Lists are sorted by date then start.

Held, with reasons:
- `unreadable-row`: a row error with this ID in either file. If the row has no ID, it holds every person who has that name in either file (ignoring case and extra spaces). One reason per row; the message says "Old schedule" or "New schedule" and includes the row problem's message. If nobody matches, add result warning `unassigned-row`.
- `id-name-conflict`: the ID has two different names, within a file or across files (ignoring case and extra spaces). This is what "duplicate ID" means, since one ID on many shifts is normal. The message gives all the names.
- `possible-id-change`: this ID is only in one file, and another ID with the same name is only in the other file. Probably one person whose ID changed format (`007` became `7`), so "all removed" and "all added" would both be wrong. Both are held. The message gives the other ID.
- `long-shift`: a shift over 16 hours is among the person's added, removed or changed shifts. The message gives its date and times.

Person warnings (not held): `same-name-different-id` (the same name has another ID in either file), `not-in-new` (no rows at all in the new file).

Result warnings: `role-only-in-one-file`, `unassigned-row` (names the file and rows), `date-order-differs` (both non-null and different), `date-range-differs` (first or last dates differ by 3 or more days; the message gives both ranges, because shifts outside the shared period look added or removed).

### `buildMessage(person, { timeFormat = '24' }) -> string`
Throws unless status is `changed`. Exact format, omitting empty sections:
```
Hi Maya, your schedule has changed.

Changed:
- Tue 13 Jan 2026: now 10:00 to 18:00, Till (was 09:00 to 17:00, Till)

Added:
- Fri 16 Jan 2026: 22:00 to 06:00, ending Sat 17 Jan, Till

Removed:
- Wed 14 Jan 2026: 09:00 to 17:00, Till

Please reply to confirm you have seen this.
```
No final newline. The role part is dropped when blank. `timeFormat: '12'` gives `9:00 am`, `12:00 am`, `12:30 pm`. The greeting uses the first word of the name; for `Lopez, Maya` the first word after the comma; for a blank name, `Hi, your schedule has changed.`

## xlsx.js

### `readXlsx(uint8Array) -> Promise<{ sheets: [{ name, rows: string[][] }] }>`
No library: read the ZIP central directory, inflate with `DecompressionStream('deflate-raw')`, read XML with small string functions (Node has no DOMParser).
- Sheets in workbook order, found through the workbook relationships.
- Shared strings (joining rich-text runs, ignoring phonetic `rPh` text), inline strings, formula results, booleans, numbers. XML entities decoded, including numeric ones.
- Row and cell gaps are kept, so index + 1 is the spreadsheet row and column A is index 0. Blank rows are `[""]`.
- Date and time number formats, built-in and custom: date only `YYYY-MM-DD`, time only `HH:MM`, both `YYYY-MM-DD HH:MM`, rounded to the minute. Honour the 1904 date system. Quoted text, escaped characters and `[...]` in a format code do not count as date letters, except `[h]`, `[m]`, `[s]`.
- Not a ZIP, or an old `.xls` or password-protected file: throw an `Error` telling the user to save as .xlsx or CSV.

## Page
1. Two file areas, "Old schedule" and "New schedule": pick or drop, `.csv`, `.txt`, `.tsv`, `.xlsx`. Show file name; a sheet selector if an XLSX has several sheets.
2. Per file: header row number, a select for each field (role may be "Not used"), date order (Auto, Day first, Month first), and a preview of the first 5 data rows. Defaults come from `guessHeaderRow` and `suggestMapping`.
3. A "Compare schedules" button. Results are never computed without it, so the mapping gets looked at first.
4. Any change to a file, sheet, header row, mapping or date order clears old results at once. A slow file read must not overwrite a newer choice.
5. Results: summary counts; file problems grouped by file; then "Needs checking" (held people with reasons, and a button for each reason that can be confirmed: `id-name-conflict` "Same person", `possible-id-change` "Different people", `long-shift` "Times are right"; it adds the confirmation and compares again); then one card per changed person with ID, name, warnings, an editable textarea tall enough to show the whole message, and a Copy button; then unchanged names in a closed `<details>`.
6. Fatal problems replace the results and say what to fix.
7. Copy copies the textarea as it stands, using `navigator.clipboard` with an `execCommand('copy')` fallback, and says "Copied" or that it failed.
8. A 24-hour / 12-hour choice for message times. Switching rebuilds the messages.
9. Day-off rows are shown as one count per file, not one line each.
10. Column choices show the column letter and header (`B: Name`), so repeated headers can be told apart.
11. A file dropped outside the two areas does nothing (the browser must not navigate to it). Picking the same file again after editing it reloads it.
12. The header row applies on `change`, not on every key press.
13. Works by keyboard, labels on all inputs, status in an `aria-live` region, readable at 375 px wide.
