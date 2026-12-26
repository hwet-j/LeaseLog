// 자동 백업·앱 아이콘 바로가기. 실행: node --test test/autobackup.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const URL = 'file://' + path.join(ROOT, 'assets/index.html');
const TREE = 'content://com.android.externalstorage.documents/tree/primary%3ADocuments%2F%EC%9B%94%EC%84%B8';

async function open(cmd = '') {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((c) => {
    window.__w = []; window.__d = []; window.__ok = true; let first = c;
    window.Android = {
      takeCommand: () => { const x = first; first = ''; return x; }, saveSnapshot() {}, pickFolder: () => true,
      writeToFolder(uri, name, json) { if (!window.__ok) return ''; window.__w.push({ uri, name, json }); return 'doc' + window.__w.length; },
      deleteDoc(u) { window.__d.push(u); return true; },
    };
  }, cmd);
  await page.goto(URL);
  return { browser, page, errors };
}
const seed = (page) => page.evaluate(() => {
  const R = window.__rent, db = R.db;
  db.props.push({ id: 'p', name: '빌라', account: '' });
  db.rooms.push({ id: 'r', propId: 'p', name: '101', notes: [] });
  R.db = db;
});
const settle = (page) => page.waitForTimeout(150);

test('폴더를 고르면 바로 저장하고, 같은 날·바뀐 것 없음은 건너뛰며, 최근 7개만 남긴다', async () => {
  const { browser, page, errors } = await open();
  await seed(page);
  await page.evaluate((u) => window.__folder(u), TREE);
  await settle(page);
  let w = await page.evaluate(() => window.__w);
  assert.equal(w.length, 1);
  assert.match(w[0].name, /^월세자동백업-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(JSON.parse(w[0].json).data.rooms[0].name, '101');
  assert.ok(!w[0].json.includes('externalstorage'), '폴더 주소는 백업에 담지 않는다');
  assert.ok(await page.evaluate(() => window.__rent.db.meta.lastBackup));

  const wake = () => page.evaluate(() => window.__rent.autoBackup(false));
  const age = () => page.evaluate(() => { const c = JSON.parse(localStorage.getItem('rentapp.auto')); c.day = '2020-01-01'; localStorage.setItem('rentapp.auto', JSON.stringify(c)); });
  assert.equal(await wake(), false); // 오늘 이미 저장
  await age();
  assert.equal(await wake(), false); // 날이 바뀌어도 바뀐 내용이 없다
  await page.evaluate(() => { window.__rent.db.rooms[0].name = '102'; });
  assert.equal(await wake(), true);

  for (let i = 0; i < 7; i++) { await page.evaluate((n) => { window.__rent.db.rooms[0].name = 'x' + n; }, i); await age(); assert.equal(await wake(), true); }
  assert.deepEqual(await page.evaluate(() => window.__d), ['doc1', 'doc2']);
  await page.evaluate(() => window.__rent.acts.backup());
  assert.match(await page.innerText('body'), /폴더\s*월세/);
  assert.deepEqual(errors, []);
  await browser.close();
});

test('저장에 실패하면 홈에서 알리고, 빈 데이터로는 예전 백업을 밀어내지 않는다', async () => {
  const { browser, page } = await open();
  await page.evaluate((u) => window.__folder(u), TREE);
  await settle(page);
  assert.equal(await page.evaluate(() => window.__w.length), 0);
  await seed(page);
  await page.evaluate(() => { window.__ok = false; return window.__rent.autoBackup(false); });
  assert.match(await page.innerText('body'), /자동 백업을 폴더에 저장하지 못했어요/);
  await page.evaluate(() => { window.__ok = true; return window.__rent.autoBackup(false); });
  assert.ok(!/자동 백업을 폴더에 저장하지 못했어요/.test(await page.innerText('body')));
  await browser.close();
});

test('앱 아이콘 바로가기는 정해진 화면만 연다', async () => {
  const xml = fs.readFileSync(path.join(ROOT, 'res/xml/shortcuts.xml'), 'utf8');
  const cmds = [...xml.matchAll(/cmd=([^"]+)"/g)].map((m) => decodeURIComponent(m[1]));
  assert.equal(cmds.length, 3);
  const want = { unpaid: /납부 내역/, repair: /수리/, income: /수입/ };
  for (const c of cmds) {
    const { browser, page, errors } = await open(c);
    assert.match(await page.innerText('body'), want[JSON.parse(c).shortcut]);
    assert.deepEqual(errors, []);
    await browser.close();
  }
});
