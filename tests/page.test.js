'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const get = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('the page loads only local classic scripts, in order', () => {
  const html = get('index.html');
  assert.deepEqual([...html.matchAll(/<script\b([^>]*)>/g)].map((m) => /src="([^"]+)"/.exec(m[1])?.[1]), ['core.js', 'xlsx.js', 'app.js']);
  assert.doesNotMatch(html, /type="module"/);
  assert.match(html, /Content-Security-Policy[^>]*connect-src 'none'/);
});

test('hidden parts stay hidden whatever their layout', () => {
  assert.match(get('styles.css'), /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
});

test('nothing uses the network, storage or HTML injection', () => {
  for (const f of ['index.html', 'core.js', 'xlsx.js', 'app.js']) {
    const text = get(f).replace(/http:\/\/(www\.w3\.org|schemas\.openxmlformats\.org)[^\s"']*/g, '');
    assert.doesNotMatch(text, /https?:\/\/|\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|\bimport\s*\(/, f);
    assert.doesNotMatch(text, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/, f);
    assert.doesNotMatch(text, /localStorage|sessionStorage|indexedDB|document\.cookie/, f);
  }
});

test('the scripts share one page without leaking helpers', () => {
  const vm = require('node:vm');
  const context = vm.createContext({ TextDecoder });
  for (const f of ['core.js', 'xlsx.js']) vm.runInContext(get(f), context, { filename: f });
  assert.equal(vm.runInContext('typeof ShiftBriefCore.compare + typeof ShiftBriefXlsx.readXlsx', context), 'functionfunction');
  assert.equal(vm.runInContext('typeof pad2 + typeof parseCsv', context), 'undefinedundefined');
  assert.match(get('app.js'), /^\s*(?:'use strict';\s*)?\(/);
});
