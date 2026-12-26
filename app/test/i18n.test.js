import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import webEn from '../web/src/locales/en.js';
import webJa from '../web/src/locales/ja.js';
import serverEn from '../server/locales/en.js';
import serverJa from '../server/locales/ja.js';
import { LANGUAGES, languageId, DISPLAY_LANGUAGES, getDisplayLanguage, setDisplayLanguage } from '../server/settings.js';
import { t } from '../server/i18n.js';
import { db } from '../server/db.js';

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const sources = (dir) =>
  readdirSync(fileURLToPath(new URL(dir, import.meta.url)))
    .filter((name) => /\.jsx?$/.test(name))
    .map((name) => read(`${dir}/${name}`));

// Collect the first argument of t('…') in the code. The rule is that message IDs are always written directly as single-quoted literals
const idsIn = (source) => [...source.matchAll(/\bt\('([a-z0-9_.]+)'/g)].map((m) => m[1]);
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

for (const [name, dir, en, ja, extra] of [
  ['web', '../web/src', webEn, webJa, []],
  ['server', '../server', serverEn, serverJa, [...LANGUAGES.map((l) => languageId(l.code)), 'display_language.name']],
]) {
  const used = [...new Set([...sources(dir).flatMap(idsIn), ...extra])];

  test(`${name}: every message ID used in the code is in the English table`, () => {
    assert.ok(used.length > 20, 'IDs were collected');
    assert.deepEqual(used.filter((id) => !(id in en)), []);
  });

  test(`${name}: no message is unused`, () => {
    assert.deepEqual(Object.keys(en).filter((id) => !used.includes(id)), []);
  });

  test(`${name}: the Japanese table has the same IDs as the English table, with the same placeholders ({name} form)`, () => {
    assert.deepEqual(Object.keys(ja).sort(), Object.keys(en).sort());
    for (const [id, value] of Object.entries(ja)) assert.deepEqual(placeholders(value), placeholders(en[id]), id);
  });
}

test('display language is Japanese or English; it starts as English, and an unsupported language is rejected and changes nothing', () => {
  assert.deepEqual(DISPLAY_LANGUAGES, [{ code: 'ja', name: serverJa['display_language.name'] }, { code: 'en', name: 'English' }]);
  assert.equal(getDisplayLanguage(), 'en');
  assert.equal(setDisplayLanguage('fr'), false);
  assert.equal(getDisplayLanguage(), 'en');
});

test('server messages are returned in the display language; an ID missing from every table is returned as is', () => {
  assert.equal(t('api.article.not_found'), 'Article not found');
  assert.equal(t('api.category.exists', { name: 'News' }), 'The category "News" already exists');
  setDisplayLanguage('ja');
  try {
    assert.equal(t('api.article.not_found'), serverJa['api.article.not_found']);
    assert.notEqual(serverJa['api.article.not_found'], 'Article not found');
    assert.equal(t('api.category.exists', { name: 'News' }), serverJa['api.category.exists'].replace('{name}', 'News'));
    assert.equal(t('no.such_message'), 'no.such_message');
  } finally {
    db.prepare("DELETE FROM settings WHERE key = 'display_language'").run();
  }
});
