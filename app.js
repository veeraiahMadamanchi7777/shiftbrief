'use strict';
(function () {

const Core = globalThis.ShiftBriefCore;
const Xlsx = globalThis.ShiftBriefXlsx;
const FIELDS = ['employeeId', 'name', 'date', 'start', 'end', 'role'];
const CONFIRM_LABELS = {
  'id-name-conflict': 'Same person',
  'possible-id-change': 'Different people',
  'long-shift': 'Times are right',
};

const state = {
  old: emptyFileState(),
  new: emptyFileState(),
  confirmations: [],
  timeFormat: '24',
  compared: false,
  lastResult: null,
  lastSchedules: null,
};

function emptyFileState() {
  return {
    loadId: 0,
    fileName: '',
    sheets: null,
    sheetIndex: 0,
    rows: null,
    headerRow: 1,
    mapping: { employeeId: null, name: null, date: null, start: null, end: null, role: null },
    dateOrder: 'auto',
    error: '',
  };
}

function $(id) {
  return document.getElementById(id);
}

function setStatus(text) {
  $('status').textContent = text;
}

function clearResults() {
  state.compared = false;
  state.lastResult = null;
  state.lastSchedules = null;
  const results = $('results');
  while (results.firstChild) results.removeChild(results.firstChild);
}

function resetCompareState() {
  state.confirmations = [];
  clearResults();
}

function option(value, label) {
  const el = document.createElement('option');
  el.value = value;
  el.textContent = label;
  return el;
}

function columnLetter(index) {
  let n = index + 1;
  let text = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    text = String.fromCharCode(65 + rem) + text;
    n = Math.floor((n - 1) / 26);
  }
  return text;
}

function fillMappingSelect(select, headers, selected, allowUnused) {
  while (select.firstChild) select.removeChild(select.firstChild);
  select.appendChild(option('', allowUnused ? 'Not used' : 'Not mapped'));
  headers.forEach((header, index) => {
    select.appendChild(option(String(index), columnLetter(index) + ': ' + header));
  });
  select.value = selected == null ? '' : String(selected);
}

function currentTable(fileState) {
  if (!fileState.rows) return null;
  const headerIndex = Math.max(0, fileState.headerRow - 1);
  return Core.toTable(fileState.rows, headerIndex);
}

function applyDefaults(fileState) {
  const headerIndex = Core.guessHeaderRow(fileState.rows);
  fileState.headerRow = headerIndex + 1;
  const table = Core.toTable(fileState.rows, headerIndex);
  fileState.mapping = Core.suggestMapping(table.headers);
  fileState.dateOrder = 'auto';
}

function renderPreview(side) {
  const fileState = state[side];
  const tableEl = $(side + '-preview');
  while (tableEl.firstChild) tableEl.removeChild(tableEl.firstChild);
  const table = currentTable(fileState);
  if (!table) return;
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  table.headers.forEach((header, index) => {
    const th = document.createElement('th');
    th.textContent = columnLetter(index) + ': ' + header;
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  tableEl.appendChild(thead);
  const tbody = document.createElement('tbody');
  table.rows.slice(0, 5).forEach((row) => {
    const tr = document.createElement('tr');
    row.cells.forEach((cell) => {
      const td = document.createElement('td');
      td.textContent = cell;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  tableEl.appendChild(tbody);
}

function renderSetup(side) {
  const fileState = state[side];
  const setup = $(side + '-setup');
  const errorEl = $(side + '-file-error');
  const sheetRow = $(side + '-sheet-row');
  $(side + '-file-name').textContent = fileState.fileName || 'No file chosen';

  if (fileState.error) {
    errorEl.hidden = false;
    errorEl.textContent = fileState.error;
  } else {
    errorEl.hidden = true;
    errorEl.textContent = '';
  }

  if (fileState.sheets && fileState.sheets.length > 1) {
    sheetRow.hidden = false;
    const select = $(side + '-sheet');
    while (select.firstChild) select.removeChild(select.firstChild);
    fileState.sheets.forEach((sheet, index) => {
      select.appendChild(option(String(index), sheet.name));
    });
    select.value = String(fileState.sheetIndex);
  } else {
    sheetRow.hidden = true;
  }

  if (!fileState.rows) {
    setup.hidden = true;
    return;
  }
  setup.hidden = false;
  $(side + '-header').value = String(fileState.headerRow);
  const table = currentTable(fileState);
  FIELDS.forEach((field) => {
    fillMappingSelect($(side + '-map-' + field), table.headers, fileState.mapping[field], field === 'role');
  });
  $(side + '-date-order').value = fileState.dateOrder;
  renderPreview(side);
}

function mappingFromUi(side) {
  const mapping = {};
  FIELDS.forEach((field) => {
    const value = $(side + '-map-' + field).value;
    mapping[field] = value === '' ? null : Number(value);
  });
  return mapping;
}

function readMapping(side) {
  const fileState = state[side];
  fileState.headerRow = Math.max(1, Number($(side + '-header').value) || 1);
  fileState.mapping = mappingFromUi(side);
  fileState.dateOrder = $(side + '-date-order').value;
}

function onSetupChange(side) {
  readMapping(side);
  const table = currentTable(state[side]);
  FIELDS.forEach((field) => {
    fillMappingSelect($(side + '-map-' + field), table.headers, state[side].mapping[field], field === 'role');
  });
  renderPreview(side);
  resetCompareState();
  setStatus('Settings changed. Compare again when you are ready.');
}

function onHeaderChange(side) {
  const fileState = state[side];
  fileState.headerRow = Math.max(1, Number($(side + '-header').value) || 1);
  const table = currentTable(fileState);
  fileState.mapping = Core.suggestMapping(table.headers);
  renderSetup(side);
  resetCompareState();
  setStatus('Header row changed. Check the column mapping, then compare.');
}

function loadSheet(side) {
  const fileState = state[side];
  const sheet = fileState.sheets[fileState.sheetIndex];
  fileState.rows = sheet.rows;
  applyDefaults(fileState);
  renderSetup(side);
}

async function readFileBytes(file) {
  return new Uint8Array(await file.arrayBuffer());
}

function looksLikeXlsx(name) {
  return /\.xlsx$/i.test(name);
}

async function parseChosenFile(file, bytes) {
  if (looksLikeXlsx(file.name) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const book = await Xlsx.readXlsx(bytes);
    if (!book.sheets.length) throw new Error('The workbook has no sheets.');
    return { sheets: book.sheets };
  }
  const text = Core.decodeText(bytes);
  const rows = Core.parseCsv(text);
  return { sheets: [{ name: file.name, rows }] };
}

async function handleFile(side, file) {
  if (!file) return;
  const fileState = state[side];
  const loadId = fileState.loadId + 1;
  fileState.loadId = loadId;
  fileState.fileName = file.name;
  fileState.error = '';
  fileState.rows = null;
  fileState.sheets = null;
  renderSetup(side);
  resetCompareState();
  setStatus('Reading ' + file.name + '…');

  try {
    const bytes = await readFileBytes(file);
    if (state[side].loadId !== loadId) return;
    const parsed = await parseChosenFile(file, bytes);
    if (state[side].loadId !== loadId) return;
    fileState.sheets = parsed.sheets;
    fileState.sheetIndex = 0;
    loadSheet(side);
    setStatus(file.name + ' loaded. Check the header row and columns.');
  } catch (err) {
    if (state[side].loadId !== loadId) return;
    fileState.error = err && err.message ? err.message : 'The file could not be read.';
    fileState.rows = null;
    renderSetup(side);
    setStatus(fileState.error);
  }
}

function bindDrop(side) {
  const drop = $(side + '-drop');
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.classList.add('dragover');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('dragover');
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) handleFile(side, file);
  });
}

function appendText(parent, tag, text, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  parent.appendChild(el);
  return el;
}

function appendList(parent, items) {
  const ul = document.createElement('ul');
  items.forEach((item) => {
    const li = document.createElement('li');
    li.textContent = item;
    ul.appendChild(li);
  });
  parent.appendChild(ul);
}

function problemLines(schedule) {
  const lines = [];
  let dayOff = 0;
  schedule.problems.forEach((problem) => {
    if (problem.code === 'day-off') {
      dayOff += 1;
      return;
    }
    lines.push(problem.message);
  });
  if (dayOff) {
    lines.push(dayOff === 1 ? '1 day-off row.' : dayOff + ' day-off rows.');
  }
  return lines;
}

function readSchedules() {
  readMapping('old');
  readMapping('new');
  const oldTable = currentTable(state.old);
  const newTable = currentTable(state.new);
  if (!oldTable || !newTable) throw new Error('Choose both schedule files first.');
  return {
    old: Core.readSchedule(oldTable, state.old.mapping, { dateOrder: state.old.dateOrder }),
    new: Core.readSchedule(newTable, state.new.mapping, { dateOrder: state.new.dateOrder }),
  };
}

function renderFatal(schedules) {
  const box = document.createElement('div');
  box.className = 'fatal';
  appendText(box, 'h2', 'Cannot compare yet');
  appendText(box, 'p', 'Fix the problems below, then compare again.');
  ['old', 'new'].forEach((side) => {
    const fatals = schedules[side].problems.filter((p) => p.level === 'fatal');
    if (!fatals.length && schedules[side].ready) return;
    appendText(box, 'h3', side === 'old' ? 'Old schedule' : 'New schedule');
    appendList(box, (fatals.length ? fatals : schedules[side].problems).map((p) => p.message));
  });
  $('results').appendChild(box);
}

function copyMessage(textarea, note) {
  const text = textarea.value;
  const done = (ok) => {
    note.textContent = ok ? 'Copied' : 'Copy failed';
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => done(true)).catch(() => {
      textarea.focus();
      textarea.select();
      done(document.execCommand('copy'));
    });
    return;
  }
  textarea.focus();
  textarea.select();
  done(document.execCommand('copy'));
}

// Show the whole message, so no change is hidden below the edge of the box.
function fitTextarea(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = (textarea.scrollHeight + 4) + 'px';
}

function fitAllTextareas() {
  $('results').querySelectorAll('.card textarea').forEach(fitTextarea);
}

function addConfirmation(id, code) {
  if (!state.confirmations.some((item) => item.id === id && item.code === code)) {
    state.confirmations.push({ id, code });
  }
  renderResults();
}

function renderResults() {
  clearResults();
  let schedules;
  try {
    schedules = readSchedules();
  } catch (err) {
    setStatus(err.message);
    return;
  }

  state.compared = true;
  state.lastSchedules = schedules;

  if (!schedules.old.ready || !schedules.new.ready) {
    renderFatal(schedules);
    setStatus('Comparison stopped because a file needs fixing.');
    return;
  }

  const result = Core.compare(schedules.old, schedules.new, { confirmations: state.confirmations });
  state.lastResult = result;
  const results = $('results');

  const changed = result.people.filter((p) => p.status === 'changed');
  const held = result.people.filter((p) => p.status === 'held');
  const unchanged = result.people.filter((p) => p.status === 'unchanged');

  const summary = document.createElement('div');
  summary.className = 'results-block';
  appendText(summary, 'h2', 'Results');
  appendText(summary, 'p', changed.length + ' changed, ' + held.length + ' need checking, ' + unchanged.length + ' unchanged.');
  results.appendChild(summary);

  if (result.warnings.length) {
    const warnBox = document.createElement('div');
    warnBox.className = 'problems';
    appendText(warnBox, 'h3', 'Warnings');
    appendList(warnBox, result.warnings.map((w) => w.message));
    results.appendChild(warnBox);
  }

  ['old', 'new'].forEach((side) => {
    const lines = problemLines(schedules[side]);
    if (!lines.length) return;
    const box = document.createElement('div');
    box.className = 'problems';
    appendText(box, 'h3', side === 'old' ? 'Old schedule notes' : 'New schedule notes');
    appendList(box, lines);
    results.appendChild(box);
  });

  if (held.length) {
    const box = document.createElement('div');
    box.className = 'results-block';
    appendText(box, 'h2', 'Needs checking');
    held.forEach((person) => {
      const card = document.createElement('div');
      card.className = 'held';
      appendText(card, 'h3', (person.name || '(no name)') + ' · ' + person.id);
      person.reasons.forEach((reason) => {
        appendText(card, 'p', reason.message, 'reason');
        const label = CONFIRM_LABELS[reason.code];
        if (!label) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', () => addConfirmation(person.id, reason.code));
        card.appendChild(button);
      });
      person.warnings.forEach((warning) => appendText(card, 'p', warning.message, 'warn'));
      box.appendChild(card);
    });
    results.appendChild(box);
  }

  if (changed.length) appendText(results, 'h2', 'Messages to copy');
  changed.forEach((person) => {
    const card = document.createElement('div');
    card.className = 'card';
    const head = document.createElement('div');
    head.className = 'card-head';
    appendText(head, 'h3', (person.name || '(no name)') + ' · ' + person.id);
    card.appendChild(head);
    person.warnings.forEach((warning) => appendText(card, 'p', warning.message, 'warn'));
    const textarea = document.createElement('textarea');
    textarea.value = Core.buildMessage(person, { timeFormat: state.timeFormat });
    textarea.setAttribute('aria-label', 'Message for ' + (person.name || person.id));
    textarea.addEventListener('input', () => fitTextarea(textarea));
    card.appendChild(textarea);
    const copyRow = document.createElement('div');
    copyRow.className = 'copy-row';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Copy';
    const note = document.createElement('span');
    note.className = 'status';
    note.setAttribute('aria-live', 'polite');
    button.addEventListener('click', () => copyMessage(textarea, note));
    copyRow.appendChild(button);
    copyRow.appendChild(note);
    card.appendChild(copyRow);
    results.appendChild(card);
  });

  if (unchanged.length) {
    const details = document.createElement('details');
    const summaryEl = document.createElement('summary');
    summaryEl.textContent = 'Unchanged (' + unchanged.length + ')';
    details.appendChild(summaryEl);
    appendList(details, unchanged.map((person) => (person.name || '(no name)') + ' · ' + person.id));
    results.appendChild(details);
  }

  fitAllTextareas();
  setStatus('Compared. Review held people before copying messages.');
}

function rebuildMessages() {
  if (!state.compared || !state.lastResult) return;
  const cards = $('results').querySelectorAll('.card');
  const changed = state.lastResult.people.filter((p) => p.status === 'changed');
  cards.forEach((card, index) => {
    const textarea = card.querySelector('textarea');
    if (textarea && changed[index]) {
      textarea.value = Core.buildMessage(changed[index], { timeFormat: state.timeFormat });
    }
  });
  fitAllTextareas();
}

function bindSide(side) {
  const fileInput = $(side + '-file');
  fileInput.addEventListener('click', () => {
    fileInput.value = '';
  });
  fileInput.addEventListener('change', (event) => {
    const file = event.target.files && event.target.files[0];
    handleFile(side, file);
  });
  bindDrop(side);
  $(side + '-sheet').addEventListener('change', () => {
    state[side].sheetIndex = Number($(side + '-sheet').value) || 0;
    loadSheet(side);
    resetCompareState();
    setStatus('Sheet changed. Check the header row and columns.');
  });
  $(side + '-header').addEventListener('change', () => onHeaderChange(side));
  FIELDS.forEach((field) => {
    $(side + '-map-' + field).addEventListener('change', () => onSetupChange(side));
  });
  $(side + '-date-order').addEventListener('change', () => onSetupChange(side));
}

document.addEventListener('dragover', (event) => {
  event.preventDefault();
});
document.addEventListener('drop', (event) => {
  event.preventDefault();
});

window.addEventListener('resize', fitAllTextareas);

bindSide('old');
bindSide('new');
$('compare').addEventListener('click', () => {
  state.confirmations = [];
  renderResults();
});
document.querySelectorAll('input[name="time-format"]').forEach((input) => {
  input.addEventListener('change', () => {
    if (!input.checked) return;
    state.timeFormat = input.value;
    rebuildMessages();
  });
});

})();
