'use strict';
(function () {

const BUILTIN_FORMATS = {
  14: 'mm-dd-yy',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'm/d/yy h:mm',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mmss.0',
};

function cantRead(detail) {
  return new Error((detail ? detail + ' ' : '') + 'Save the file as .xlsx or CSV and try again.');
}

function u16(view, offset) {
  return view.getUint16(offset, true);
}

function u32(view, offset) {
  return view.getUint32(offset, true);
}

function findEocd(bytes, view) {
  const min = Math.max(0, bytes.length - 22 - 65535);
  for (let i = bytes.length - 22; i >= min; i--) {
    if (u32(view, i) === 0x06054b50) return i;
  }
  return -1;
}

function decodeName(bytes, utf8) {
  if (utf8) return new TextDecoder('utf-8').decode(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

async function inflateRaw(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readZip(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw cantRead('This looks like an old .xls file or a password-protected workbook.');
  }
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw cantRead('This is not an .xlsx file.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(bytes, view);
  if (eocd < 0) throw cantRead('The workbook ZIP directory could not be read.');

  const entries = u16(view, eocd + 10);
  let offset = u32(view, eocd + 16);
  const files = new Map();

  for (let n = 0; n < entries; n++) {
    if (offset + 46 > bytes.length || u32(view, offset) !== 0x02014b50) {
      throw cantRead('The workbook ZIP directory is damaged.');
    }
    const flags = u16(view, offset + 8);
    const method = u16(view, offset + 10);
    const compressedSize = u32(view, offset + 20);
    const nameLen = u16(view, offset + 28);
    const extraLen = u16(view, offset + 30);
    const commentLen = u16(view, offset + 32);
    const localOffset = u32(view, offset + 42);
    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLen);
    const name = decodeName(nameBytes, (flags & 0x800) !== 0).replace(/\\/g, '/');
    offset += 46 + nameLen + extraLen + commentLen;

    if (flags & 0x1) throw cantRead('This workbook is password-protected.');
    if (method !== 0 && method !== 8) throw cantRead('This workbook uses an unsupported compression method.');
    if (localOffset + 30 > bytes.length || u32(view, localOffset) !== 0x04034b50) {
      throw cantRead('The workbook ZIP data is damaged.');
    }
    const localNameLen = u16(view, localOffset + 26);
    const localExtraLen = u16(view, localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) throw cantRead('The workbook ZIP data is damaged.');
    const packed = bytes.subarray(dataStart, dataEnd);
    const raw = method === 0 ? packed : await inflateRaw(packed);
    files.set(name, new TextDecoder('utf-8').decode(raw));
  }
  return files;
}

function getFile(files, path) {
  if (files.has(path)) return files.get(path);
  const lower = path.toLowerCase();
  for (const [name, text] of files) {
    if (name.toLowerCase() === lower) return text;
  }
  return null;
}

function decodeXml(text) {
  return String(text).replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (all, ent) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      if (!Number.isFinite(code)) return all;
      return String.fromCodePoint(code);
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[ent];
  });
}

function attr(attrs, name) {
  const re = new RegExp('(?:^|\\s)' + name.replace(':', '\\:') + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')', 'i');
  const match = attrs.match(re);
  if (!match) {
    const local = name.includes(':') ? name.split(':')[1] : name;
    const re2 = new RegExp('(?:^|\\s)(?:[\\w.-]+:)?' + local + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')', 'i');
    const match2 = attrs.match(re2);
    if (!match2) return null;
    return decodeXml(match2[2] != null ? match2[2] : match2[3]);
  }
  return decodeXml(match[2] != null ? match[2] : match[3]);
}

function localTagPattern(name) {
  return '(?:[\\w.-]+:)?' + name;
}

function collectTags(xml, name) {
  const items = [];
  const re = new RegExp('<' + localTagPattern(name) + '\\b([^>]*)/>|<' + localTagPattern(name) + '\\b([^>]*)>([\\s\\S]*?)</' + localTagPattern(name) + '>', 'gi');
  let match;
  while ((match = re.exec(xml))) {
    items.push({
      attrs: match[1] != null ? match[1] : match[2],
      inner: match[3] == null ? '' : match[3],
    });
  }
  return items;
}

function firstTagInner(xml, name) {
  const items = collectTags(xml, name);
  return items.length ? items[0].inner : '';
}

function textFromRuns(inner) {
  const cleaned = inner.replace(new RegExp('<' + localTagPattern('rPh') + '\\b[\\s\\S]*?</' + localTagPattern('rPh') + '>', 'gi'), '');
  let out = '';
  const re = new RegExp('<' + localTagPattern('t') + '\\b[^>]*>([\\s\\S]*?)</' + localTagPattern('t') + '>|<' + localTagPattern('t') + '\\b[^>]*/>', 'gi');
  let match;
  while ((match = re.exec(cleaned))) out += match[1] == null ? '' : decodeXml(match[1]);
  return out;
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  return collectTags(xml, 'si').map((si) => textFromRuns(si.inner));
}

function parseRelationships(xml) {
  const map = new Map();
  if (!xml) return map;
  for (const rel of collectTags(xml, 'Relationship')) {
    const id = attr(rel.attrs, 'Id');
    const target = attr(rel.attrs, 'Target');
    if (id && target) map.set(id, target.replace(/\\/g, '/'));
  }
  return map;
}

function resolveTarget(target) {
  let path = target.replace(/\\/g, '/');
  if (path.startsWith('/')) path = path.slice(1);
  else if (!path.startsWith('xl/')) path = 'xl/' + path.replace(/^\.\//, '');
  return path;
}

function parseStyles(xml) {
  const custom = {};
  const xfs = [];
  if (!xml) return { custom, xfs };
  for (const fmt of collectTags(xml, 'numFmt')) {
    const id = Number(attr(fmt.attrs, 'numFmtId'));
    const code = attr(fmt.attrs, 'formatCode');
    if (Number.isFinite(id) && code != null) custom[id] = code;
  }
  const cellXfs = firstTagInner(xml, 'cellXfs');
  for (const xf of collectTags(cellXfs, 'xf')) {
    xfs.push(Number(attr(xf.attrs, 'numFmtId') || '0'));
  }
  return { custom, xfs };
}

function stripFormatLiterals(code) {
  let out = '';
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '"') {
      i += 1;
      while (i < code.length && code[i] !== '"') i += 1;
      continue;
    }
    if (ch === '\\' || ch === '_' || ch === '*') {
      i += 1;
      continue;
    }
    if (ch === '[') {
      const end = code.indexOf(']', i);
      if (end < 0) break;
      const inner = code.slice(i + 1, end);
      if (/^[hms]+$/i.test(inner)) out += inner;
      i = end;
      continue;
    }
    out += ch;
  }
  return out;
}

function classifyFormat(code) {
  if (!code) return null;
  const section = code.split(';')[0];
  const cleaned = stripFormatLiterals(section).toLowerCase();
  const hasTime = /[hs]/.test(cleaned) || /am\/pm|a\/p/.test(cleaned);
  const hasDate = /[yd]/.test(cleaned) || (!hasTime && /m/.test(cleaned));
  if (hasDate && hasTime) return 'datetime';
  if (hasDate) return 'date';
  if (hasTime) return 'time';
  return null;
}

function formatCodeFor(numFmtId, custom) {
  if (custom[numFmtId]) return custom[numFmtId];
  return BUILTIN_FORMATS[numFmtId] || null;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function excelDayToIso(serial, date1904) {
  let ms;
  if (date1904) ms = Date.UTC(1904, 0, 1) + serial * 86400000;
  else {
    const epoch = serial >= 60 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31);
    ms = epoch + serial * 86400000;
  }
  const dt = new Date(ms);
  return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
}

function formatExcelNumber(value, kind, date1904) {
  const serial = Number(value);
  if (!Number.isFinite(serial)) return String(value);
  const totalMinutes = Math.round(serial * 24 * 60);
  let day = Math.floor(totalMinutes / 1440);
  let minute = totalMinutes - day * 1440;
  if (minute < 0) {
    minute += 1440;
    day -= 1;
  }
  const hhmm = pad2(Math.floor(minute / 60)) + ':' + pad2(minute % 60);
  if (kind === 'time') {
    if (totalMinutes === 1440 || (serial > 0 && serial < 1 && minute === 0 && Math.round(serial * 24 * 60) === 1440)) {
      return '00:00';
    }
    const dayMinutes = ((Math.round(serial * 24 * 60) % 1440) + 1440) % 1440;
    return pad2(Math.floor(dayMinutes / 60)) + ':' + pad2(dayMinutes % 60);
  }
  const iso = excelDayToIso(day, date1904);
  if (kind === 'date') return iso;
  return iso + ' ' + hhmm;
}

function colIndex(ref) {
  const match = String(ref).match(/^([A-Za-z]+)/);
  if (!match) return 0;
  let n = 0;
  for (const ch of match[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function rowIndex(ref, fallback) {
  const match = String(ref || '').match(/(\d+)$/);
  return match ? Number(match[1]) : fallback;
}

function cellValue(cell, shared, styles, date1904) {
  const type = attr(cell.attrs, 't') || 'n';
  const styleIndex = attr(cell.attrs, 's');
  const inner = cell.inner;

  if (type === 's') {
    const v = firstTagInner(inner, 'v');
    const idx = Number(decodeXml(v));
    return shared[idx] == null ? '' : shared[idx];
  }
  if (type === 'inlineStr') {
    const is = firstTagInner(inner, 'is') || inner;
    return textFromRuns(is);
  }
  if (type === 'str' || type === 'e') {
    return decodeXml(firstTagInner(inner, 'v'));
  }
  if (type === 'b') {
    return decodeXml(firstTagInner(inner, 'v')) === '1' ? 'TRUE' : 'FALSE';
  }
  if (type === 'd') {
    return decodeXml(firstTagInner(inner, 'v'));
  }

  const raw = decodeXml(firstTagInner(inner, 'v'));
  if (raw === '') return '';
  if (styleIndex != null) {
    const numFmtId = styles.xfs[Number(styleIndex)];
    const kind = classifyFormat(formatCodeFor(numFmtId, styles.custom));
    if (kind) return formatExcelNumber(raw, kind, date1904);
  }
  return raw;
}

function parseSheet(xml, shared, styles, date1904) {
  const rows = [];
  let maxRow = 0;
  const parsed = [];
  let fallbackRow = 1;
  for (const row of collectTags(xml, 'row')) {
    const r = rowIndex(attr(row.attrs, 'r'), fallbackRow);
    fallbackRow = r + 1;
    maxRow = Math.max(maxRow, r);
    const cells = [];
    let fallbackCol = 0;
    const cellTags = collectTags(row.inner, 'c');
    for (const cell of cellTags) {
      const ref = attr(cell.attrs, 'r');
      const col = ref ? colIndex(ref) : fallbackCol;
      fallbackCol = col + 1;
      while (cells.length < col) cells.push('');
      cells[col] = cellValue(cell, shared, styles, date1904);
    }
    parsed.push({ r, cells });
  }
  for (let i = 1; i <= maxRow; i++) rows.push(['']);
  for (const item of parsed) {
    rows[item.r - 1] = item.cells.length ? item.cells : [''];
  }
  if (rows.length === 0) return [];
  return rows;
}

function isDate1904(workbookXml) {
  const pr = collectTags(workbookXml, 'workbookPr')[0];
  if (!pr) return /date1904\s*=\s*["'](?:1|true)["']/i.test(workbookXml);
  const value = attr(pr.attrs, 'date1904');
  return value === '1' || String(value).toLowerCase() === 'true';
}

async function readXlsx(uint8Array) {
  const bytes = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array);
  let files;
  try {
    files = await readZip(bytes);
  } catch (err) {
    if (err && /CSV/.test(err.message)) throw err;
    throw cantRead('The workbook could not be opened.');
  }

  const workbook = getFile(files, 'xl/workbook.xml');
  if (!workbook) throw cantRead('The workbook is missing required parts.');
  const rels = parseRelationships(getFile(files, 'xl/_rels/workbook.xml.rels') || '');
  const shared = parseSharedStrings(getFile(files, 'xl/sharedStrings.xml') || '');
  const styles = parseStyles(getFile(files, 'xl/styles.xml') || '');
  const date1904 = isDate1904(workbook);

  const sheets = [];
  for (const sheet of collectTags(workbook, 'sheet')) {
    const name = attr(sheet.attrs, 'name') || 'Sheet';
    const rid = attr(sheet.attrs, 'r:id') || attr(sheet.attrs, 'id');
    const target = rid ? rels.get(rid) : null;
    if (!target) throw cantRead('A worksheet relationship is missing.');
    const xml = getFile(files, resolveTarget(target));
    if (xml == null) throw cantRead('A worksheet is missing.');
    sheets.push({ name, rows: parseSheet(xml, shared, styles, date1904) });
  }
  return { sheets };
}

const ShiftBriefXlsx = { readXlsx };

globalThis.ShiftBriefXlsx = ShiftBriefXlsx;
if (typeof module !== 'undefined' && module.exports) module.exports = ShiftBriefXlsx;
})();
