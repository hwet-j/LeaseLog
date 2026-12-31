// 데이터가 사라지거나 잘못 저장되지 않는지. 실행: node --test test/safety.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const URL = 'file://' + path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/index.html');
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });

async function open(init) {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
  await page.addInitScript(() => { window.Android = { takeCommand: () => '', saveSnapshot() {}, replyAssistant(id, j) { window.__reply = JSON.parse(j); } }; });
  if (init) await page.addInitScript(init);
  await page.goto(URL);
  return page;
}
const seed = (page) => page.evaluate(() => {
  const d = new Date(), day = (m) => `${new Date(d.getFullYear(), d.getMonth() + m, 5).toLocaleDateString('sv')}`;
  window.__rent.db = {
    props: [{ id: 'p', name: '빌라' }], rooms: [{ id: 'r', propId: 'p', name: '101', notes: [] }], tenants: [{ id: 't', name: '김', notes: [] }],
    contracts: [{ id: 'c', roomId: 'r', tenantId: 't', status: 'active', rent: 100000, fee: 0, deposit: 0, start: day(-3), end: day(9), payDay: 5, changes: [] }],
    payments: [], utils: [], repairs: [{ id: 'q', propId: 'p', roomId: 'r', title: '누수', status: 'req' }], files: [{ id: 'f1', ownerId: 'c' }, { id: 'f2', ownerId: 'q' }], meta: { schema: 2 },
  };
});
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('rentapp.v1')));

test('계약 수정 창을 연 사이 비서가 백그라운드로 입금을 저장해도, 수정과 입금이 모두 남는다', async () => {
  const page = await open(); await seed(page);
  await page.evaluate(() => {
    window.__rent.acts.editContract({ id: 'c' });
    const d = JSON.parse(localStorage.getItem('rentapp.v1'));
    d.payments.push({ id: 'x', contractId: 'c', ym: d.contracts[0].start.slice(0, 7), paidOn: d.contracts[0].start, amount: 1 });
    localStorage.setItem('rentapp.v1', JSON.stringify(d));
    window.dispatchEvent(new Event('focus'));
  });
  await page.fill('#f_memo', '고침');
  await page.click('[data-f="save"]');
  const d = await stored(page);
  assert.equal(d.contracts[0].memo, '고침');
  assert.equal(d.payments.length, 1);
});

test('저장 공간이 없으면 실패를 알리고, 비서에게도 실패로 답한다', async () => {
  const page = await open(); await seed(page);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new Error('quota'); };
    window.__assistant({ v: 1, id: 'a1', ts: Date.now(), op: 'record_payment', auto: true, room: '101', amount: 100000 });
  });
  await page.waitForFunction(() => window.__reply && document.body.textContent.includes('저장하지 못했어요'));
  assert.equal(await page.evaluate(() => window.__reply.ok), false);
  assert.equal(await page.evaluate(() => window.__rent.db.payments.length), 0);
});

test('저장된 내용이 깨져 있으면 원본을 보관하고 알린다', async () => {
  const page = await open(() => { if (!localStorage.getItem('rentapp.v1')) localStorage.setItem('rentapp.v1', '{"props":['); });
  assert.ok(await page.evaluate(() => document.body.textContent.includes('저장된 내용을 읽지 못했어요')));
  assert.equal(await page.evaluate(() => localStorage.getItem('rentapp.v1.broken')), '{"props":[');
});

test('만기 전에 갱신하면 기존 계약은 새 계약 전날에 끝나고, 새 계약을 지우면 되돌릴 수 있다', async () => {
  const page = await open(); await seed(page);
  const start = await page.evaluate(() => { window.__rent.acts.renew({ id: 'c' }); const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 5).toLocaleDateString('sv'); });
  await page.fill('#f_start', start);
  await page.click('[data-f="save"]');
  const d = await stored(page);
  assert.equal(d.contracts[0].status, 'renewed');
  assert.ok(d.contracts[0].endedOn < start);
  await page.evaluate(() => { const R = window.__rent, db = R.db; db.contracts.pop(); R.db = db; R.acts.contract({ id: 'c' }); });
  await page.click('[data-act="reopen"]');
  assert.equal((await stored(page)).contracts[0].status, 'active');
});

test('퇴실일은 계약일보다 빠를 수 없다', async () => {
  const page = await open(); await seed(page);
  await page.evaluate(() => window.__rent.acts.endC({ id: 'c' }));
  await page.fill('#f_endedOn', '2020-01-01');
  await page.click('[data-f="save"]');
  assert.equal((await stored(page)).contracts[0].status, 'active');
});

test('호실을 지우면 수리 기록과 사진도 함께 지워진다', async () => {
  const page = await open(); await seed(page);
  await page.evaluate(() => window.__rent.acts.editRoom({ id: 'r' }));
  await page.click('[data-f="del"]');
  await page.click('[data-f="yes"]');
  const d = await stored(page);
  assert.deepEqual([d.rooms.length, d.contracts.length, d.repairs.length, d.files.length], [0, 0, 0, 0]);
});

test('호실 탭의 미납 개월 수는 홈의 미납과 같고, 입금을 기록하면 바로 줄어든다', async () => {
  const page = await open(); await seed(page);
  const late = () => page.evaluate(() => {
    const n = (tab, re) => { document.querySelector(`.tabs [data-t="${tab}"]`).click(); const m = re.exec(document.getElementById('main').textContent); return m ? Number(m[1]) : 0; };
    return [n('home', /미납\s*(\d+)건/), n('rooms', /미납 (\d+)개월/)];
  });
  const [home, rooms] = await late();
  assert.ok(home > 1);
  assert.equal(rooms, home);
  await page.evaluate(() => { const db = window.__rent.db, c = db.contracts[0], ym = window.__rent.allMonths(c)[0]; db.payments.push({ id: 'z', contractId: 'c', ym, paidOn: c.start, amount: 100000 }); window.__rent.render(); });
  assert.equal((await late())[0], home - 1);
});
