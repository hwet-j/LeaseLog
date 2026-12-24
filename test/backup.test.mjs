// 파일 백업: 사진 포함 저장 → 비운 뒤 파일 복원. 실행: node --test test/backup.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const URL = 'file://' + path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/index.html');
const IMG = 'data:image/jpeg;base64,AAAA';

test('사진 포함 파일 백업과 복원', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => { window.Android = { saveFile(name, json) { window.__file = { name, json }; return true; }, takeCommand: () => '', saveSnapshot() {} }; });
  await page.goto(URL);
  await page.evaluate(async (img) => {
    const { db, acts } = window.__rent;
    db.files.push({ id: 'f1', ownerId: 'c1', kind: '계약서', date: '2026-01-01' });
    await new Promise((res) => { const r = indexedDB.open('rentapp-files', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => { const t = r.result.transaction('f', 'readwrite'); t.objectStore('f').put(img, 'f1'); t.oncomplete = res; }; });
    acts.backup();
  }, IMG);
  await page.click('[data-act="doSaveFile"]');
  await page.waitForFunction(() => window.__file);
  const file = await page.evaluate(() => window.__file);
  assert.match(file.name, /^월세백업-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(JSON.parse(file.json).images.f1, IMG);
  assert.equal(await page.evaluate(() => window.__rent.db.meta.lastBackup), null); // 저장이 끝나기 전에는 표시하지 않음
  await page.evaluate(() => window.__saved('ok'));
  assert.ok(await page.evaluate(() => window.__rent.db.meta.lastBackup));

  await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('rentapp-files', 1); r.onsuccess = () => { const t = r.result.transaction('f', 'readwrite'); t.objectStore('f').clear(); t.oncomplete = res; }; }));
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-act="doPickBackup"]');
  await (await chooser).setFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(file.json) });
  await page.click('[data-f="yes"]');
  await page.waitForFunction(() => document.body.textContent.includes('사진 1장'));
  const restored = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('rentapp-files', 1); r.onsuccess = () => { const q = r.result.transaction('f').objectStore('f').get('f1'); q.onsuccess = () => res(q.result); }; }));
  assert.equal(restored, IMG);
  assert.deepEqual(errors, []);
  await browser.close();
});

test('미납 여러 달은 카드 하나, 문자에는 합계가 들어간다', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  await page.addInitScript(() => { window.Android = { openUri(u) { window.__uri = u; }, takeCommand: () => '', saveSnapshot() {} }; });
  await page.goto(URL);
  await page.evaluate(() => {
    const R = window.__rent, db = R.db, d = new Date();
    const day = (m) => new Date(d.getFullYear(), d.getMonth() + m, 5).toISOString().slice(0, 10);
    db.props.push({ id: 'p', name: '빌라', account: '' });
    db.rooms.push({ id: 'r', propId: 'p', name: '101', notes: [] });
    db.tenants.push({ id: 't', name: '김', phone: '010-0000-0000', notes: [] });
    db.contracts.push({ id: 'c', roomId: 'r', tenantId: 't', status: 'active', rent: 100000, fee: 0, deposit: 0, start: day(-3), end: day(12), payDay: 5, changes: [] });
    R.db = db;
  });
  assert.equal(await page.locator('[data-act="smsLate"]').count(), 1);
  await page.click('[data-act="smsLate"]');
  const body = decodeURIComponent(await page.evaluate(() => window.__uri));
  assert.match(body, /100,000원 외 \d개월분\(합계 [\d,]+원\)/);
  await browser.close();
});
