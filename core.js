'use strict';
(function () {

const HEADER_ALIASES = {
  employeeId: ['Employee ID', 'Emp ID', 'Staff ID', 'Staff No', 'ID'],
  name: ['Name', 'Employee Name', 'Employee', 'Staff Name'],
  date: ['Date', 'Shift Date', 'Day'],
  start: ['Start', 'Start Time', 'From', 'Shift Start'],
  end: ['End', 'End Time', 'Finish', 'To', 'Until', 'Shift End'],
  role: ['Role', 'Position', 'Job', 'Area'],
};

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

const WEEKDAYS = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5, sat: 6, saturday: 6,
};

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_OFF_WORDS = ['off', 'day off', 'rest', 'rdo', 'holiday', 'leave'];
const MAPPING_FIELDS = ['employeeId', 'name', 'date', 'start', 'end', 'role'];

function decodeText(uint8Array) {
  const bytes = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (err) {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function isNewline(text, i) {
  return text[i] === '\n' || text[i] === '\r';
}

function skipNewline(text, i) {
  if (text[i] === '\r' && text[i + 1] === '\n') return i + 2;
  if (isNewline(text, i)) return i + 1;
  return i;
}

function countUnquotedDelimiters(text) {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let i = 0;
  let lines = 0;
  let lineHasContent = false;
  let inQuotes = false;
  while (i < text.length && lines < 20) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') i += 2;
        else {
          inQuotes = false;
          i += 1;
        }
      } else {
        i += 1;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      lineHasContent = true;
      i += 1;
      continue;
    }
    if (isNewline(text, i)) {
      if (lineHasContent) lines += 1;
      lineHasContent = false;
      i = skipNewline(text, i);
      continue;
    }
    if (ch === ',' || ch === ';' || ch === '\t') counts[ch] += 1;
    if (ch !== ' ' && ch !== '\t') lineHasContent = true;
    else if (ch === '\t') lineHasContent = true;
    i += 1;
  }
  return counts;
}

function detectDelimiter(text) {
  const counts = countUnquotedDelimiters(text);
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  if (counts[';'] > counts[',']) return ';';
  return ',';
}

function parseCsv(text) {
  const src = String(text);
  if (src === '') return [];
  const delim = detectDelimiter(src);
  const rows = [];
  let i = 0;
  while (i < src.length) {
    const row = [];
    let field = '';
    let inQuotes = false;
    let quoted = false;
    if (isNewline(src, i)) {
      rows.push(['']);
      i = skipNewline(src, i);
      continue;
    }
    while (i < src.length) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') {
            field += '"';
            i += 2;
          } else {
            inQuotes = false;
            i += 1;
          }
        } else if (ch === '\r' && src[i + 1] === '\n') {
          field += '\n';
          i += 2;
        } else {
          field += ch;
          i += 1;
        }
        continue;
      }
      if (ch === '"' && field === '' && !quoted) {
        inQuotes = true;
        quoted = true;
        i += 1;
        continue;
      }
      if (ch === delim) {
        row.push(field);
        field = '';
        quoted = false;
        i += 1;
        continue;
      }
      if (isNewline(src, i)) break;
      field += ch;
      i += 1;
    }
    if (inQuotes) throw new Error('Unclosed quote in CSV');
    row.push(field);
    rows.push(row);
    if (i < src.length && isNewline(src, i)) {
      i = skipNewline(src, i);
      if (i >= src.length) break;
    } else {
      break;
    }
  }
  return rows;
}

function normalizeHeader(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function aliasSet(list) {
  return new Set(list.map(normalizeHeader));
}

const ALIAS_SETS = Object.fromEntries(
  Object.entries(HEADER_ALIASES).map(([field, list]) => [field, aliasSet(list)])
);
const ALL_HEADER_ALIASES = new Set([].concat(...Object.values(HEADER_ALIASES).map((list) => list.map(normalizeHeader))));

function isRecognisedHeader(cell) {
  return ALL_HEADER_ALIASES.has(normalizeHeader(cell));
}

function rowIsBlank(row) {
  return !row || row.every((cell) => String(cell).trim() === '');
}

function guessHeaderRow(rows) {
  const limit = Math.min(rows.length, 15);
  let bestIndex = -1;
  let bestCount = 0;
  for (let i = 0; i < limit; i++) {
    const count = rows[i].filter(isRecognisedHeader).length;
    if (count > bestCount) {
      bestCount = count;
      bestIndex = i;
    }
  }
  if (bestIndex >= 0) return bestIndex;
  const first = rows.findIndex((row) => !rowIsBlank(row));
  return first >= 0 ? first : 0;
}

function padRow(row, width) {
  const cells = [];
  for (let i = 0; i < width; i++) cells.push(i < row.length ? String(row[i]).trim() : '');
  return cells;
}

function toTable(rows, headerIndex) {
  const headerCells = rows[headerIndex] ? rows[headerIndex].slice() : [];
  let width = headerCells.length;
  for (let i = headerIndex + 1; i < rows.length; i++) width = Math.max(width, rows[i].length);
  const headers = padRow(headerCells, width).map((cell, i) => cell || ('Column ' + (i + 1)));
  const tableRows = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const cells = padRow(rows[i], width);
    if (cells.every((cell) => cell === '')) continue;
    tableRows.push({ row: i + 1, cells });
  }
  return { headers, rows: tableRows };
}

function suggestMapping(headers) {
  const mapping = { employeeId: null, name: null, date: null, start: null, end: null, role: null };
  for (const field of MAPPING_FIELDS) {
    const matches = [];
    headers.forEach((header, index) => {
      if (ALIAS_SETS[field].has(normalizeHeader(header))) matches.push(index);
    });
    mapping[field] = matches.length === 1 ? matches[0] : null;
  }
  return mapping;
}

function parseTime(text) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return { ok: false, reason: 'blank time' };

  const ampm = raw.match(/^(\d{1,2})(?:([:.])(\d{2})(?::(\d{2}))?)?\s*([AaPp])\.?[Mm]\.?$/);
  if (ampm) {
    const hour = Number(ampm[1]);
    const minute = ampm[3] == null ? 0 : Number(ampm[3]);
    const second = ampm[4] == null ? 0 : Number(ampm[4]);
    const isPm = ampm[5].toLowerCase() === 'p';
    if (hour < 1 || hour > 12 || minute > 59 || second > 59) {
      return { ok: false, reason: 'unreadable time' };
    }
    let hours24 = hour % 12;
    if (isPm) hours24 += 12;
    return { ok: true, minutes: hours24 * 60 + minute };
  }

  const h24 = raw.match(/^(\d{1,2})([:.])(\d{2})(?::(\d{2}))?$/);
  if (!h24) return { ok: false, reason: 'unreadable time' };
  const hour = Number(h24[1]);
  const minute = Number(h24[3]);
  const second = h24[4] == null ? 0 : Number(h24[4]);
  if (minute > 59 || second > 59) return { ok: false, reason: 'unreadable time' };
  if (hour === 24) {
    if (minute === 0 && second === 0) return { ok: true, minutes: 1440 };
    return { ok: false, reason: 'unreadable time' };
  }
  if (hour > 23) return { ok: false, reason: 'unreadable time' };
  return { ok: true, minutes: hour * 60 + minute };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isoDate(year, month, day) {
  return year + '-' + pad2(month) + '-' + pad2(day);
}

function validYmd(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

function expandYear(yearText) {
  if (yearText.length === 2) return 2000 + Number(yearText);
  if (yearText.length === 4) return Number(yearText);
  return null;
}

function weekdayIndex(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function stripWeekday(text) {
  const match = text.match(/^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sun|Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat),?\s+/i);
  if (!match) return { weekday: null, rest: text };
  const key = match[1].toLowerCase();
  return { weekday: WEEKDAYS[key], rest: text.slice(match[0].length) };
}

function finishDate(iso, weekday) {
  if (weekday != null && weekdayIndex(iso) !== weekday) {
    return { ok: false, reason: 'weekday does not match the date' };
  }
  return { ok: true, iso };
}

function parseOrderFreeDate(text) {
  let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T]00:00(?::00)?)?$/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!validYmd(year, month, day)) return { ok: false, reason: 'impossible date' };
    return { ok: true, iso: isoDate(year, month, day) };
  }

  match = text.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]+)[\s-]+(\d{2}|\d{4})$/);
  if (match) {
    const day = Number(match[1]);
    const month = MONTHS[match[2].toLowerCase()];
    const year = expandYear(match[3]);
    if (!month || year == null || !validYmd(year, month, day)) return { ok: false, reason: 'impossible date' };
    return { ok: true, iso: isoDate(year, month, day) };
  }

  match = text.match(/^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{2}|\d{4})$/);
  if (match) {
    const month = MONTHS[match[1].toLowerCase()];
    const day = Number(match[2]);
    const year = expandYear(match[3]);
    if (!month || year == null || !validYmd(year, month, day)) return { ok: false, reason: 'impossible date' };
    return { ok: true, iso: isoDate(year, month, day) };
  }

  return null;
}

function parseNumericDate(text, order) {
  const match = text.match(/^(\d{1,2})([./-])(\d{1,2})\2(\d{2}|\d{4})$/);
  if (!match) return null;
  const first = Number(match[1]);
  const second = Number(match[3]);
  const year = expandYear(match[4]);
  if (year == null) return { ok: false, reason: 'unreadable date' };

  const asDmy = validYmd(year, second, first) ? isoDate(year, second, first) : null;
  const asMdy = validYmd(year, first, second) ? isoDate(year, first, second) : null;

  if (order === 'DMY') {
    if (!asDmy) return { ok: false, reason: 'impossible date' };
    return { ok: true, iso: asDmy };
  }
  if (order === 'MDY') {
    if (!asMdy) return { ok: false, reason: 'impossible date' };
    return { ok: true, iso: asMdy };
  }
  if (asDmy && asMdy && asDmy === asMdy) return { ok: true, iso: asDmy };
  if (asDmy && !asMdy) return { ok: true, iso: asDmy };
  if (asMdy && !asDmy) return { ok: true, iso: asMdy };
  if (asDmy && asMdy) return { ok: false, reason: 'ambiguous date order', ambiguous: true, dmy: asDmy, mdy: asMdy };
  return { ok: false, reason: 'impossible date' };
}

function parseDate(text, order) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return { ok: false, reason: 'blank date' };
  if (/^\d+(\.\d+)?$/.test(raw)) return { ok: false, reason: 'serial numbers are not dates' };

  const { weekday, rest } = stripWeekday(raw);
  const body = rest.trim();
  if (!body) return { ok: false, reason: 'unreadable date' };

  const orderFree = parseOrderFreeDate(body);
  if (orderFree) {
    if (!orderFree.ok) return orderFree;
    return finishDate(orderFree.iso, weekday);
  }

  const numeric = parseNumericDate(body, order || null);
  if (!numeric) return { ok: false, reason: 'unreadable date' };
  if (!numeric.ok) return numeric;
  return finishDate(numeric.iso, weekday);
}

function classifyDateOrder(text) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return { kind: 'none' };

  const { rest } = stripWeekday(raw);
  const body = rest.trim();
  const orderFree = parseOrderFreeDate(body);
  if (orderFree) {
    const parsed = parseDate(raw, null);
    return parsed.ok ? { kind: 'clear', iso: parsed.iso } : { kind: 'other' };
  }

  const dmy = parseDate(raw, 'DMY');
  const mdy = parseDate(raw, 'MDY');
  if (dmy.ok && mdy.ok && dmy.iso === mdy.iso) return { kind: 'clear', iso: dmy.iso };
  if (dmy.ok && mdy.ok) return { kind: 'ambiguous' };
  if (dmy.ok) return { kind: 'dmy' };
  if (mdy.ok) return { kind: 'mdy' };
  return { kind: 'other' };
}

function cellAt(row, index) {
  if (index == null || index < 0) return '';
  return row.cells[index] == null ? '' : String(row.cells[index]).trim();
}

function makeProblem(level, code, row, employeeId, name, message) {
  return {
    level,
    code,
    row: row == null ? null : row,
    employeeId: employeeId == null || employeeId === '' ? null : employeeId,
    name: name == null || name === '' ? null : name,
    message,
  };
}

function mappedIndexes(mapping) {
  return MAPPING_FIELDS.filter((field) => mapping[field] != null).map((field) => mapping[field]);
}

function normalizeDayOff(text) {
  return String(text).trim().toLowerCase().replace(/\s+/g, ' ');
}

function isDayOff(start, end) {
  const startWord = normalizeDayOff(start);
  if (!DAY_OFF_WORDS.includes(startWord)) return false;
  const endWord = normalizeDayOff(end);
  return endWord === '' || endWord === startWord;
}

function shiftDuration(shift) {
  return shift.overnight ? shift.end + 1440 - shift.start : shift.end - shift.start;
}

function quote(value) {
  return '"' + value + '"';
}

function readSchedule(table, mapping, options) {
  const dateOrderOpt = (options && options.dateOrder) || 'auto';
  const roleMapped = mapping.role != null;
  const problems = [];
  const shifts = [];

  const required = ['employeeId', 'name', 'date', 'start', 'end'];
  const missing = required.filter((field) => mapping[field] == null);
  if (missing.length) {
    problems.push(makeProblem('fatal', 'missing-column', null, null, null,
      'Map every required column: employee ID, name, date, start and end. Role is optional.'));
    return { ready: false, shifts: [], problems, dateOrder: null, roleMapped };
  }

  const used = mappedIndexes(mapping);
  if (new Set(used).size !== used.length) {
    problems.push(makeProblem('fatal', 'column-reused', null, null, null,
      'Each field must use a different column.'));
    return { ready: false, shifts: [], problems, dateOrder: null, roleMapped };
  }

  let dateOrder = null;
  let parseOrder = null;
  if (dateOrderOpt === 'DMY' || dateOrderOpt === 'MDY') {
    dateOrder = dateOrderOpt;
    parseOrder = dateOrderOpt;
  } else {
    let sawDmy = null;
    let sawMdy = null;
    let sawAmbiguous = false;
    for (const row of table.rows) {
      const kind = classifyDateOrder(cellAt(row, mapping.date)).kind;
      if (kind === 'dmy' && sawDmy == null) sawDmy = row.row;
      if (kind === 'mdy' && sawMdy == null) sawMdy = row.row;
      if (kind === 'ambiguous') sawAmbiguous = true;
    }
    if (sawDmy != null && sawMdy != null) {
      problems.push(makeProblem('fatal', 'mixed-date-order', null, null, null,
        'Some dates only work as day-first and others only as month-first. Choose a date order or fix the file.'));
      return { ready: false, shifts: [], problems, dateOrder: null, roleMapped };
    }
    if (sawDmy != null) {
      dateOrder = 'DMY';
      parseOrder = 'DMY';
      problems.push(makeProblem('info', 'date-order-inferred', sawDmy, null, null,
        'Date order was set to day-first because row ' + sawDmy + ' can only be read that way.'));
    } else if (sawMdy != null) {
      dateOrder = 'MDY';
      parseOrder = 'MDY';
      problems.push(makeProblem('info', 'date-order-inferred', sawMdy, null, null,
        'Date order was set to month-first because row ' + sawMdy + ' can only be read that way.'));
    } else if (sawAmbiguous) {
      problems.push(makeProblem('fatal', 'ambiguous-date-order', null, null, null,
        'Some dates can be read as day-first or month-first. Choose Day first or Month first.'));
      return { ready: false, shifts: [], problems, dateOrder: null, roleMapped };
    }
  }

  const unidentifiedRows = [];
  for (const row of table.rows) {
    const employeeId = cellAt(row, mapping.employeeId);
    const name = cellAt(row, mapping.name);
    if (employeeId || name) continue;
    const startText = cellAt(row, mapping.start);
    const endText = cellAt(row, mapping.end);
    const hasTime = parseTime(startText).ok || parseTime(endText).ok;
    const hasDate = parseDate(cellAt(row, mapping.date), parseOrder).ok;
    if (hasTime || (hasDate && (startText || endText))) unidentifiedRows.push(row.row);
  }
  if (unidentifiedRows.length) {
    problems.push(makeProblem('fatal', 'unidentified-shift', null, null, null,
      'Rows ' + unidentifiedRows.join(', ') + ' look like shifts but have neither an employee ID nor a name, so they could belong to anyone. Fill in the ID on every row.'));
    return { ready: false, shifts: [], problems, dateOrder, roleMapped };
  }

  const seen = [];
  for (const row of table.rows) {
    const employeeId = cellAt(row, mapping.employeeId);
    const name = cellAt(row, mapping.name);
    const dateText = cellAt(row, mapping.date);
    const startText = cellAt(row, mapping.start);
    const endText = cellAt(row, mapping.end);
    const role = roleMapped ? cellAt(row, mapping.role) : '';

    if (isDayOff(startText, endText)) {
      if (!employeeId) {
        problems.push(makeProblem('error', 'missing-id', row.row, null, name,
          'Row ' + row.row + ' has no employee ID.'));
        continue;
      }
      const date = parseDate(dateText, parseOrder);
      if (!date.ok) {
        problems.push(makeProblem('error', 'unreadable-date', row.row, employeeId, name,
          'Row ' + row.row + ': date ' + quote(dateText) + ' could not be read.'));
        continue;
      }
      problems.push(makeProblem('info', 'day-off', row.row, employeeId, name,
        'Row ' + row.row + ': ' + quote(startText) + ' is a day off.'));
      continue;
    }

    if (!employeeId) {
      problems.push(makeProblem('error', 'missing-id', row.row, null, name,
        'Row ' + row.row + ' has no employee ID.'));
      continue;
    }

    const date = parseDate(dateText, parseOrder);
    if (!date.ok) {
      problems.push(makeProblem('error', 'unreadable-date', row.row, employeeId, name,
        'Row ' + row.row + ': date ' + quote(dateText) + ' could not be read.'));
      continue;
    }

    const start = parseTime(startText);
    const end = parseTime(endText);
    if (!start.ok || !end.ok || start.minutes === 1440) {
      const bad = !start.ok || start.minutes === 1440 ? startText : endText;
      problems.push(makeProblem('error', 'unreadable-time', row.row, employeeId, name,
        'Row ' + row.row + ': time ' + quote(bad) + ' could not be read.'));
      continue;
    }

    let endMinutes = end.minutes;
    let overnight = false;
    if (end.minutes === 1440) {
      endMinutes = 0;
      overnight = true;
    } else if (end.minutes < start.minutes) {
      overnight = true;
    }

    if (!overnight && start.minutes === endMinutes) {
      problems.push(makeProblem('error', 'zero-length', row.row, employeeId, name,
        'Row ' + row.row + ': start and end are both ' + quote(startText) + '. This may be a typo or a 24-hour shift.'));
      continue;
    }

    const shift = {
      row: row.row,
      employeeId,
      name,
      date: date.iso,
      start: start.minutes,
      end: endMinutes,
      overnight,
      role,
    };

    if (shiftDuration(shift) > 16 * 60) {
      problems.push(makeProblem('warning', 'long-shift', row.row, employeeId, name,
        'Row ' + row.row + ': shift is longer than 16 hours (' + quote(startText) + ' to ' + quote(endText) + ').'));
    }

    const duplicate = seen.find((prev) => prev.employeeId === employeeId && prev.date === shift.date
      && prev.start === shift.start && prev.end === shift.end && prev.role === shift.role);
    if (duplicate) {
      problems.push(makeProblem('warning', 'duplicate-row', row.row, employeeId, name,
        'Row ' + row.row + ' repeats the shift on row ' + duplicate.row + '.'));
      continue;
    }

    if (!name) {
      problems.push(makeProblem('warning', 'missing-name', row.row, employeeId, null,
        'Row ' + row.row + ' has no name for employee ID ' + quote(employeeId) + '.'));
    }

    seen.push(shift);
    shifts.push(shift);
  }

  const timeCells = [];
  for (const row of table.rows) {
    const startText = cellAt(row, mapping.start);
    const endText = cellAt(row, mapping.end);
    if (startText) timeCells.push(startText);
    if (endText) timeCells.push(endText);
  }
  if (shifts.length > 0 && looksLikeTwelveHour(timeCells)) {
    problems.push(makeProblem('warning', 'maybe-12-hour', null, null, null,
      'Every start and end time is between 1:00 and 12:59, and none has am or pm. The times were read as 24-hour.'));
  }

  if (shifts.length === 0 && !problems.some((p) => p.level === 'error')) {
    problems.push(makeProblem('fatal', 'no-shifts', null, null, null,
      'No shifts were found. Check the header row and column mapping.'));
    return { ready: false, shifts: [], problems, dateOrder, roleMapped };
  }

  return { ready: true, shifts, problems, dateOrder, roleMapped };
}

function hasAmPm(text) {
  return /[AaPp]\.?[Mm]\.?$/.test(String(text).trim());
}

function looksLikeTwelveHour(timeCells) {
  let sawTime = false;
  for (const text of timeCells) {
    if (hasAmPm(text)) return false;
    const parsed = parseTime(text);
    if (!parsed.ok) continue;
    sawTime = true;
    if (parsed.minutes < 60 || parsed.minutes > 12 * 60 + 59) return false;
  }
  return sawTime;
}

function normalizeName(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function copyShift(shift, dropRole) {
  return {
    row: shift.row,
    employeeId: shift.employeeId,
    name: shift.name,
    date: shift.date,
    start: shift.start,
    end: shift.end,
    overnight: shift.overnight,
    role: dropRole ? '' : shift.role,
  };
}

function byDateStart(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return a.start - b.start;
}

function collectPeopleState(schedule, fileLabel) {
  const ids = new Set();
  const appeared = new Set();
  const namesById = new Map();
  const errors = [];

  function addName(id, name) {
    if (!id) return;
    if (!namesById.has(id)) namesById.set(id, []);
    if (name) namesById.get(id).push(name);
  }

  for (const shift of schedule.shifts) {
    ids.add(shift.employeeId);
    appeared.add(shift.employeeId);
    addName(shift.employeeId, shift.name);
  }
  for (const problem of schedule.problems) {
    if (problem.employeeId) {
      appeared.add(problem.employeeId);
      addName(problem.employeeId, problem.name);
    }
    if (problem.level === 'error') {
      errors.push({ problem, fileLabel });
      if (problem.employeeId) ids.add(problem.employeeId);
    }
  }
  return { ids, appeared, namesById, errors };
}

function isConfirmed(confirmations, id, code) {
  return confirmations.some((item) => item && item.id === id && item.code === code);
}

function dedupeShifts(shifts) {
  const out = [];
  for (const shift of shifts) {
    const duplicate = out.some((prev) => prev.date === shift.date && prev.start === shift.start
      && prev.end === shift.end && prev.role === shift.role);
    if (!duplicate) out.push(shift);
  }
  return out;
}

function formatShiftClock(shift) {
  return formatClock(shift.start, '24') + ' to ' + formatClock(shift.end, '24');
}

function newestName(oldState, newState, id) {
  const newer = (newState.namesById.get(id) || []).filter(Boolean);
  if (newer.length) return newer[newer.length - 1];
  const older = (oldState.namesById.get(id) || []).filter(Boolean);
  if (older.length) return older[older.length - 1];
  return '';
}

function uniqueNormalizedNames(oldState, newState, id) {
  const names = []
    .concat(oldState.namesById.get(id) || [], newState.namesById.get(id) || [])
    .map(normalizeName)
    .filter(Boolean);
  return [...new Set(names)];
}

function dateRange(schedule) {
  const dates = schedule.shifts.map((s) => s.date).sort();
  if (!dates.length) return null;
  return { first: dates[0], last: dates[dates.length - 1] };
}

function daysBetween(a, b) {
  const ms = Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z');
  return Math.abs(ms) / 86400000;
}

function formatRange(range) {
  return range.first + ' to ' + range.last;
}

function pairShifts(oldShifts, newShifts, ignoreRole) {
  let remainingOld = oldShifts.map((s) => copyShift(s, ignoreRole));
  let remainingNew = newShifts.map((s) => copyShift(s, ignoreRole));
  if (ignoreRole) {
    remainingOld = dedupeShifts(remainingOld);
    remainingNew = dedupeShifts(remainingNew);
  }
  const changed = [];

  for (let i = 0; i < remainingOld.length; i++) {
    const before = remainingOld[i];
    if (!before) continue;
    const match = remainingNew.findIndex((after) => after
      && after.date === before.date
      && after.start === before.start
      && after.end === before.end
      && after.role === before.role);
    if (match >= 0) {
      remainingOld[i] = null;
      remainingNew[match] = null;
    }
  }

  const dates = new Set();
  remainingOld.forEach((s) => { if (s) dates.add(s.date); });
  remainingNew.forEach((s) => { if (s) dates.add(s.date); });

  for (const date of dates) {
    const oldIdx = [];
    const newIdx = [];
    remainingOld.forEach((s, i) => { if (s && s.date === date) oldIdx.push(i); });
    remainingNew.forEach((s, i) => { if (s && s.date === date) newIdx.push(i); });
    const pairs = [];
    for (const oi of oldIdx) {
      for (const ni of newIdx) {
        pairs.push({
          oi,
          ni,
          dist: Math.abs(remainingOld[oi].start - remainingNew[ni].start),
          oldStart: remainingOld[oi].start,
          newStart: remainingNew[ni].start,
        });
      }
    }
    pairs.sort((a, b) => a.dist - b.dist || a.oldStart - b.oldStart || a.newStart - b.newStart);
    const usedOld = new Set();
    const usedNew = new Set();
    for (const pair of pairs) {
      if (usedOld.has(pair.oi) || usedNew.has(pair.ni)) continue;
      usedOld.add(pair.oi);
      usedNew.add(pair.ni);
      changed.push({ before: remainingOld[pair.oi], after: remainingNew[pair.ni] });
      remainingOld[pair.oi] = null;
      remainingNew[pair.ni] = null;
    }
  }

  return {
    changed: changed.sort((a, b) => byDateStart(a.before, b.before)),
    removed: remainingOld.filter(Boolean).sort(byDateStart),
    added: remainingNew.filter(Boolean).sort(byDateStart),
  };
}

function compare(oldSchedule, newSchedule, options) {
  if (!oldSchedule || !newSchedule || !oldSchedule.ready || !newSchedule.ready) {
    throw new Error('Both schedules must be ready before comparing.');
  }
  const confirmations = (options && options.confirmations) || [];
  const ignoreRole = oldSchedule.roleMapped !== newSchedule.roleMapped;
  const oldState = collectPeopleState(oldSchedule, 'Old schedule');
  const newState = collectPeopleState(newSchedule, 'New schedule');
  const ids = new Set([...oldState.ids, ...newState.ids]);
  const warnings = [];
  const taggedErrors = oldState.errors.concat(newState.errors);

  if (ignoreRole) {
    warnings.push({
      code: 'role-only-in-one-file',
      message: 'Only one file has a role column, so roles are ignored and messages will not show a role.',
    });
  }

  const idsByName = new Map();
  for (const id of ids) {
    for (const name of uniqueNormalizedNames(oldState, newState, id)) {
      if (!idsByName.has(name)) idsByName.set(name, []);
      idsByName.get(name).push(id);
    }
  }

  const unassigned = [];
  for (const item of taggedErrors) {
    if (item.problem.employeeId) continue;
    const key = normalizeName(item.problem.name);
    const matches = key ? (idsByName.get(key) || []) : [];
    if (!matches.length) unassigned.push(item);
  }
  if (unassigned.length) {
    warnings.push({
      code: 'unassigned-row',
      message: unassigned.map((item) => item.fileLabel + ' row ' + item.problem.row
        + ' has no employee ID and the name did not match anyone.').join(' '),
    });
  }

  if (oldSchedule.dateOrder && newSchedule.dateOrder && oldSchedule.dateOrder !== newSchedule.dateOrder) {
    warnings.push({
      code: 'date-order-differs',
      message: 'The two files use different date orders (' + oldSchedule.dateOrder + ' and ' + newSchedule.dateOrder + ').',
    });
  }

  const oldRange = dateRange(oldSchedule);
  const newRange = dateRange(newSchedule);
  if (oldRange && newRange && (daysBetween(oldRange.first, newRange.first) >= 3 || daysBetween(oldRange.last, newRange.last) >= 3)) {
    warnings.push({
      code: 'date-range-differs',
      message: 'The schedules cover different periods (' + formatRange(oldRange) + ' and ' + formatRange(newRange)
        + '). Shifts outside the shared period will look added or removed.',
    });
  }

  const allNames = new Map();
  for (const id of ids) {
    allNames.set(id, uniqueNormalizedNames(oldState, newState, id));
  }

  const people = [];
  for (const id of ids) {
    const name = newestName(oldState, newState, id);
    const reasons = [];
    const personWarnings = [];

    for (const item of taggedErrors) {
      const problem = item.problem;
      let holds = problem.employeeId === id;
      if (!holds && !problem.employeeId) {
        const key = normalizeName(problem.name);
        holds = Boolean(key && (idsByName.get(key) || []).includes(id));
      }
      if (!holds) continue;
      reasons.push({
        code: 'unreadable-row',
        message: item.fileLabel + ': ' + problem.message,
      });
    }

    const distinctNames = uniqueNormalizedNames(oldState, newState, id);
    const displayNames = [];
    for (const raw of [].concat(oldState.namesById.get(id) || [], newState.namesById.get(id) || [])) {
      if (raw && !displayNames.some((n) => normalizeName(n) === normalizeName(raw))) displayNames.push(raw);
    }
    if (distinctNames.length > 1 && !isConfirmed(confirmations, id, 'id-name-conflict')) {
      reasons.push({
        code: 'id-name-conflict',
        message: 'Employee ID ' + id + ' is used with more than one name: ' + displayNames.join(', ') + '.',
      });
    }

    const onlyOld = oldState.appeared.has(id) && !newState.appeared.has(id);
    const onlyNew = newState.appeared.has(id) && !oldState.appeared.has(id);
    const otherIds = [];
    if (onlyOld || onlyNew) {
      for (const otherId of ids) {
        if (otherId === id) continue;
        const otherOnlyOld = oldState.appeared.has(otherId) && !newState.appeared.has(otherId);
        const otherOnlyNew = newState.appeared.has(otherId) && !oldState.appeared.has(otherId);
        const opposite = (onlyOld && otherOnlyNew) || (onlyNew && otherOnlyOld);
        const sharedName = (allNames.get(id) || []).some((n) => (allNames.get(otherId) || []).includes(n));
        if (opposite && sharedName) otherIds.push(otherId);
      }
    }
    if (otherIds.length && !isConfirmed(confirmations, id, 'possible-id-change')) {
      reasons.push({
        code: 'possible-id-change',
        message: 'Employee ID ' + id + ' is only in one file, and ID ' + otherIds.join(', ')
          + ' with the same name is only in the other file. This may be one person whose ID changed.',
      });
    }

    for (const otherId of ids) {
      if (otherId === id) continue;
      const otherNames = allNames.get(otherId) || [];
      if ((allNames.get(id) || []).some((n) => otherNames.includes(n))) {
        personWarnings.push({
          code: 'same-name-different-id',
          message: 'The same name is used with another employee ID.',
        });
        break;
      }
    }

    if (!newState.appeared.has(id)) {
      personWarnings.push({
        code: 'not-in-new',
        message: 'This person has no rows in the new schedule.',
      });
    }

    const paired = pairShifts(
      oldSchedule.shifts.filter((s) => s.employeeId === id),
      newSchedule.shifts.filter((s) => s.employeeId === id),
      ignoreRole
    );

    const longShifts = [];
    for (const shift of paired.added.concat(paired.removed)) {
      if (shiftDuration(shift) > 16 * 60) longShifts.push(shift);
    }
    for (const item of paired.changed) {
      if (shiftDuration(item.before) > 16 * 60) longShifts.push(item.before);
      if (shiftDuration(item.after) > 16 * 60) longShifts.push(item.after);
    }
    if (longShifts.length && !isConfirmed(confirmations, id, 'long-shift')) {
      const details = longShifts.map((shift) => formatLongDate(shift.date) + ' ' + formatShiftClock(shift)).join('; ');
      reasons.push({
        code: 'long-shift',
        message: 'A shift longer than 16 hours is among the changes: ' + details + '.',
      });
    }

    let status = 'unchanged';
    if (reasons.length) status = 'held';
    else if (paired.added.length || paired.removed.length || paired.changed.length) status = 'changed';

    people.push({
      id,
      name,
      status,
      added: paired.added,
      removed: paired.removed,
      changed: paired.changed,
      reasons,
      warnings: personWarnings,
    });
  }

  people.sort((a, b) => {
    const byName = a.name.localeCompare(b.name);
    if (byName) return byName;
    return a.id.localeCompare(b.id);
  });

  return { people, warnings };
}

function formatClock(minutes, timeFormat) {
  const mins = ((minutes % 1440) + 1440) % 1440;
  const hour = Math.floor(mins / 60);
  const minute = mins % 60;
  if (timeFormat === '12') {
    const suffix = hour < 12 ? 'am' : 'pm';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    return hour12 + ':' + pad2(minute) + ' ' + suffix;
  }
  return pad2(hour) + ':' + pad2(minute);
}

function addDays(iso, days) {
  const [year, month, day] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function formatLongDate(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return WEEKDAY_SHORT[weekdayIndex(iso)] + ' ' + day + ' ' + MONTH_SHORT[month - 1] + ' ' + year;
}

function formatShortDate(iso) {
  const [, month, day] = iso.split('-').map(Number);
  return WEEKDAY_SHORT[weekdayIndex(iso)] + ' ' + day + ' ' + MONTH_SHORT[month - 1];
}

function formatShiftTimes(shift, timeFormat) {
  let text = formatClock(shift.start, timeFormat) + ' to ' + formatClock(shift.end, timeFormat);
  if (shift.overnight) text += ', ending ' + formatShortDate(addDays(shift.date, 1));
  if (shift.role) text += ', ' + shift.role;
  return text;
}

function greeting(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return 'Hi, your schedule has changed.';
  const comma = trimmed.indexOf(',');
  const source = comma >= 0 ? trimmed.slice(comma + 1).trim() || trimmed : trimmed;
  const first = source.split(/\s+/)[0];
  return 'Hi ' + first + ', your schedule has changed.';
}

function buildMessage(person, options) {
  if (!person || person.status !== 'changed') {
    throw new Error('Messages are only built for people whose status is changed.');
  }
  const timeFormat = (options && options.timeFormat) || '24';
  const lines = [greeting(person.name)];

  if (person.changed.length) {
    lines.push('', 'Changed:');
    for (const item of person.changed) {
      lines.push('- ' + formatLongDate(item.after.date) + ': now ' + formatShiftTimes(item.after, timeFormat)
        + ' (was ' + formatShiftTimes(item.before, timeFormat) + ')');
    }
  }
  if (person.added.length) {
    lines.push('', 'Added:');
    for (const shift of person.added) {
      lines.push('- ' + formatLongDate(shift.date) + ': ' + formatShiftTimes(shift, timeFormat));
    }
  }
  if (person.removed.length) {
    lines.push('', 'Removed:');
    for (const shift of person.removed) {
      lines.push('- ' + formatLongDate(shift.date) + ': ' + formatShiftTimes(shift, timeFormat));
    }
  }
  lines.push('', 'Please reply to confirm you have seen this.');
  return lines.join('\n');
}

const ShiftBriefCore = {
  decodeText,
  parseCsv,
  guessHeaderRow,
  toTable,
  suggestMapping,
  parseTime,
  parseDate,
  readSchedule,
  compare,
  buildMessage,
};

globalThis.ShiftBriefCore = ShiftBriefCore;
if (typeof module !== 'undefined' && module.exports) module.exports = ShiftBriefCore;
})();
