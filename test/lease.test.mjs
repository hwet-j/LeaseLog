// 비서 직접 저장(입주·퇴실·갱신·계약 수정 등)과 기록용 계약서 테스트. 실행: node --test test/lease.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const URL = 'file://' + path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/index.html');
const SECRET = /010-|보호자이름|국민은행|비밀메모|특약비밀/;

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });

async function openApp() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.clock.setFixedTime(new Date('2026-06-15T12:00:00+09:00'));
  await page.addInitScript(() => {
    window.__replies = []; window.__files = []; window.__shared = [];
    window.Android = { takeCommand() { return ''; }, replyAssistant(id, json) { window.__replies.push(JSON.parse(json)); }, share(t) { window.__shared.push(t); }, saveFile(n, t) { window.__files.push([n, t]); return true; }, openUri() {}, copy() {}, exit() {} };
  });
  await page.goto(URL);
  await page.evaluate(() => {
    window.__rent.db = {
      props: [{ id: 'p1', name: '행복빌라', addr: '서울시 어딘가 1', account: '국민은행 123-45', memo: '' }],
      rooms: ['101', '102', '201'].map((n) => ({ id: 'r' + n, propId: 'p1', name: n, kind: '원룸', notes: [] })),
      tenants: [{ id: 't1', name: '김민수', phone: '010-1234-5678', guardian: '보호자이름', notes: [] }, { id: 't2', name: '이영희', phone: '010-2222-3333', notes: [] }],
      contracts: [
        { id: 'c101', roomId: 'r101', tenantId: 't1', status: 'active', endedOn: null, depositReturned: false, deposit: 5000000, downPay: 0, rent: 450000, fee: 50000, start: '2026-01-10', end: '2027-01-09', payDay: 10, memo: '비밀메모' },
        { id: 'c201', roomId: 'r201', tenantId: 't2', status: 'active', endedOn: null, depositReturned: false, deposit: 3000000, downPay: 0, rent: 400000, fee: 0, start: '2025-07-01', end: '2026-06-30', payDay: 1, memo: '' }],
      payments: [{ id: 'pay1', contractId: 'c101', ym: '2026-01', paidOn: '2026-02-10', amount: 500000, memo: '' }],
      utils: [], files: [], repairs: [{ id: 'x1', propId: 'p1', roomId: 'r201', title: '보일러 고장', kind: '보일러', status: 'req', reportedOn: '2026-06-01', payer: 'none' }], meta: { lastBackup: null, schema: 2 },
    };
  });
  let n = 0;
  /** 요청을 보내고 회신을 돌려준다. 어떤 회신에도 연락처·보호자·계좌·메모가 없어야 한다 */
  const ask = async (op, o = {}) => {
    const r = await page.evaluate((c) => { window.__replies.length = 0; window.__assistant({ ...c, ts: Date.now() }); return window.__replies; }, { v: 1, id: `q${n++}`, op, auto: true, ...o });
    assert.equal(r.length, 1, '회신은 정확히 한 번');
    assert.doesNotMatch(JSON.stringify(r), SECRET);
    return r[0];
  };
  const db = () => page.evaluate(() => JSON.parse(localStorage.getItem('rentapp.v1')));
  const done = async () => { assert.deepEqual(errors, []); await ctx.close(); };
  return { page, ask, db, done };
}

test('입주: 새 세입자와 계약을 바로 저장하고, 다시 보내도 중복되지 않는다', async () => {
  const { ask, db, done } = await openApp();
  const req = { room: '102호', name: '박철수', phone: '01099998888', deposit: 10000000, downPay: 1000000, rent: 500000, fee: 30000, start: '2026-06-20', memo: '특약비밀' };
  const r = await ask('move_in', req);
  assert.equal(r.ok, true);
  assert.deepEqual([r.data.start, r.data.end, r.data.payDay, r.data.balance, r.data.existingTenant], ['2026-06-20', '2027-06-19', 20, 9000000, false]);
  assert.equal((await ask('move_in', req)).data.duplicate, true);
  const d = await db();
  assert.equal(d.contracts.length, 3);
  assert.equal(d.tenants.length, 3);
  assert.equal(d.tenants[2].phone, '010-9999-8888');
  await done();
});

test('입주: 이미 살고 있는 호실·잘못된 값은 거절하고 세입자도 남기지 않는다', async () => {
  const { ask, db, done } = await openApp();
  const before = await db();
  for (const o of [{ room: '101', name: '새사람', rent: 1 }, { room: '102', name: '새사람' }, { room: '102', name: '새사람', rent: 1, start: '2026-02-30' }, { room: '102', name: '새사람', rent: 1, start: '2026-06-01', end: '2026-05-01' }, { room: '102', name: '새사람', rent: 1, deposit: 10, downPay: 20 }, { room: '999', name: '새사람', rent: 1 }]) {
    assert.equal((await ask('move_in', o)).ok, false, JSON.stringify(o));
  }
  assert.deepEqual(await db(), before);
  await done();
});

test('퇴실: 이름만으로도 처리하고, 밀린 금액을 알리며, 취소할 수 있다', async () => {
  const { ask, db, done } = await openApp();
  const r = await ask('move_out', { tenant: '김민수', endedOn: '2026-06-15', depositReturned: true });
  assert.equal(r.ok, true);
  assert.deepEqual([r.data.room.includes('101'), r.data.endedOn, r.data.depositReturned], [true, '2026-06-15', true]);
  assert.equal(r.data.unpaid, 2000000); // 2~5월분. 6월분은 퇴실일인 오늘이 납부일이라 아직 연체가 아니다
  assert.equal(r.data.lastPeriod.remaining, 100000); // 6/10~6/15, 30일 중 6일
  assert.equal((await ask('move_out', { room: '101' })).ok, false, '이미 퇴실');
  assert.equal((await ask('move_out', { room: '201', endedOn: '2020-01-01' })).ok, false);
  assert.equal((await ask('edit_contract', { room: '101', endedOn: '2026-06-14', depositReturned: false })).data.endedOn, '2026-06-14');
  assert.equal((await ask('reopen', { room: '101' })).data.status, 'active');
  assert.equal((await db()).contracts[0].endedOn, null);
  await done();
});

test('계약 수정: 말한 것만 바꾸고, 입금이 밀려나는 변경은 막는다', async () => {
  const { ask, db, done } = await openApp();
  const r = await ask('edit_contract', { room: '101', end: '2027-03-09', payDay: 25 });
  assert.deepEqual(r.data.changed, ['end', 'payDay']);
  const c = (await db()).contracts[0];
  assert.deepEqual([c.start, c.end, c.payDay, c.rent, c.memo], ['2026-01-10', '2027-03-09', 25, 450000, '비밀메모']);
  assert.match((await ask('edit_contract', { room: '101', start: '2026-05-10' })).error, /입금/);
  assert.equal((await ask('edit_contract', { room: '101' })).ok, false);
  assert.equal((await db()).contracts[0].start, '2026-01-10');
  await done();
});

test('금액 변경과 갱신: 지난 청구액은 그대로, 갱신을 다시 보내도 한 번만', async () => {
  const { ask, db, done } = await openApp();
  const t = await ask('change_terms', { room: '101', rent: 480000, from: '2026-07' });
  assert.deepEqual([t.data.rent, t.data.fee, t.data.before], [480000, 50000, { rent: 450000, fee: 50000 }]);
  assert.equal((await db()).contracts[0].rent, 450000);
  assert.equal((await ask('change_terms', { room: '101', rent: 1, from: '2030-01' })).ok, false);
  const r = await ask('renew', { room: '201', rent: 420000 });
  assert.deepEqual([r.data.start, r.data.end, r.data.rent, r.data.deposit], ['2026-07-01', '2027-06-30', 420000, 3000000]);
  assert.equal((await ask('renew', { room: '201', rent: 420000 })).data.duplicate, true);
  const d = await db();
  assert.equal(d.contracts.length, 3);
  assert.equal(d.contracts[1].status, 'renewed');
  await done();
});

test('세입자 정보·호실 추가·수리 상태·입금 삭제', async () => {
  const { ask, db, done } = await openApp();
  assert.deepEqual((await ask('tenant_info', { room: '101', phone: '01055556666', note: '비밀메모2' })).data.changed, ['phone', 'note']);
  assert.equal((await ask('add_room', { room: '301', kind: '투룸' })).data.building, '행복빌라');
  assert.equal((await ask('add_room', { room: '301호' })).ok, false, '같은 호실');
  assert.match((await ask('add_room', { room: '1', building: '없는빌라' })).error, /새 건물/);
  assert.equal((await ask('add_room', { room: '1', building: '새빌라', newBuilding: true })).data.newBuilding, true);
  assert.equal((await ask('repair_status', { room: '201', status: 'sched' })).ok, false, '예정일 필요');
  assert.equal((await ask('repair_status', { room: '201', status: 'done', cost: 80000, payer: 'owner' })).data.cost, 80000);
  assert.equal((await ask('delete_payment', { room: '101' })).ok, false, '조건 없이 지우지 않음');
  assert.equal((await ask('delete_payment', { room: '101', amount: 1 })).ok, false);
  assert.equal((await ask('delete_payment', { room: '101', paidOn: '2026-02-10' })).data.remaining, 500000);
  const d = await db();
  assert.equal(d.tenants[0].phone, '010-5555-6666');
  assert.equal(d.tenants[0].notes.length, 1);
  assert.equal(d.payments.length, 0);
  assert.equal(d.repairs[0].doneOn, '2026-06-15');
  await done();
});

test('저장에 실패하면 되돌리고 실패로 답한다. auto 가 없으면 저장하지 않는다', async () => {
  const { page, ask, db, done } = await openApp();
  const before = await db();
  await page.evaluate(() => { const o = Storage.prototype.setItem; window.__o = o; Storage.prototype.setItem = function (k, v) { if (k === 'rentapp.v1') throw new Error('full'); return o.call(this, k, v); }; });
  assert.equal((await ask('move_out', { room: '101' })).ok, false);
  await page.evaluate(() => { Storage.prototype.setItem = window.__o; });
  assert.equal(await page.evaluate(() => window.__rent.db.contracts[0].status), 'active');
  await page.evaluate(() => { window.__replies.length = 0; window.__assistant({ v: 1, id: 'noauto', ts: Date.now(), op: 'move_out', room: '101' }); });
  assert.deepEqual(await db(), before);
  await done();
});

test('계약서: 비서가 만들면 그때 내용이 남고, 화면에서 보기·공유·파일 저장·삭제가 된다', async () => {
  const { page, ask, db, done } = await openApp();
  const r = await ask('contract_doc', { room: '101', landlord: '홍길동', terms: '특약비밀 <b>금연</b>' });
  assert.deepEqual([r.ok, r.data.docDate, r.data.landlordMissing, r.data.hasTerms], [true, '2026-06-15', false, true]);
  await ask('change_terms', { room: '101', rent: 470000, from: '2026-08' });
  const later = await ask('contract_doc', { room: '101', date: '2026-06-16' });
  assert.equal(later.data.rent, 450000, '지금 적용 중인 금액');
  assert.match(JSON.stringify((await db()).contracts[0].docs[1].rows), /2026년 8월분.*470,000/);
  await page.evaluate(() => { const d = window.__rent.db; d.contracts[0].docs.pop(); window.__rent.db = d; });
  await ask('edit_contract', { room: '101', deposit: 9000000 });
  await page.evaluate(() => window.__rent.acts.contract({ id: 'c101' }));
  await page.locator('[data-act=viewDoc]').click();
  const text = await page.locator('.sheet').innerText();
  assert.match(text, /김민수/); assert.match(text, /홍길동/); assert.match(text, /5,000,000/, '작성 당시 금액');
  assert.match(text, /<b>금연<\/b>/); assert.match(text, /기록용/);
  await page.locator('.sheet [data-f=share]').click();
  await page.locator('.sheet [data-f=file]').click();
  const [shared, files] = await page.evaluate(() => [window.__shared, window.__files]);
  assert.match(shared[0], /임차인: 김민수/);
  assert.equal(files[0][0], '계약서-101-2026-06-15.html');
  assert.match(files[0][1], /^<!DOCTYPE html>.*<\/style><\/head><body>.*<\/body><\/html>$/s); assert.doesNotMatch(files[0][1], /<b>금연/);
  await page.evaluate(() => window.__saved('ok'));
  assert.equal((await db()).meta.lastBackup, null, '계약서 저장은 백업으로 치지 않는다');
  await page.locator('.sheet [data-f=del]').click();
  await page.locator('.sheet [data-f=yes]').click();
  assert.equal((await db()).contracts[0].docs.length, 0);
  await done();
});

test('계약서: 화면에서 직접 작성, 임대인 이름은 다음에 채워진다', async () => {
  const { page, db, done } = await openApp();
  await page.evaluate(() => window.__rent.acts.contract({ id: 'c201' }));
  await page.locator('[data-act=newDoc]').click();
  await page.fill('#f_landlord', '홍길동');
  await page.locator('.sheet [data-f=save]').click();
  await page.locator('.sheet h3', { hasText: '임대차 계약 내용' }).waitFor();
  await page.locator('.sheet [data-f=close]').click();
  await page.locator('[data-act=newDoc]').click();
  assert.equal(await page.inputValue('#f_landlord'), '홍길동');
  assert.equal((await db()).contracts[1].docs.length, 1);
  await done();
});

const nm = (r) => r.data;
test('자투리 날: 납부일이 입주일과 달라도 1년치 합계가 12개월분이고, 재계약해도 겹치지 않는다', async () => {
  const { ask, page, done } = await openApp();
  const a = nm(await ask('move_in', { name: '새사람', room: '102', rent: 310000, start: '2026-01-15', end: '2027-01-14', payDay: 20 }));
  assert.deepEqual(a.partialPeriods, [{ period: '1/15-1/19 (5일분)', days: 5, billed: 50000 }, { period: '12/20-1/14 (26일분)', days: 26, billed: 260000 }]);
  const sum = (o) => page.evaluate((only) => { const R = window.__rent; return R.db.contracts.filter((c) => c.roomId === 'r102' && (!only || c.status === 'active')).reduce((n, c) => n + R.allMonths(c).reduce((s, y) => s + R.mstat(c, y).due, 0), 0); }, o);
  assert.equal(await sum(), 310000 * 12);
  assert.equal((await ask('renew', { room: '102' })).ok, true);
  assert.equal(await sum(), 310000 * 24);
  await done();
});
test('만기 전에 재계약하면 겹친 달을 옛 금액과 새 금액으로 나눠 청구한다', async () => {
  const { ask, page, done } = await openApp();
  await ask('move_in', { name: '새사람', room: '102', rent: 310000, start: '2026-01-01', payDay: 1 });
  await ask('renew', { room: '102', start: '2026-07-15', rent: 620000 });
  const july = await page.evaluate(() => window.__rent.db.contracts.filter((c) => c.roomId === 'r102').map((c) => window.__rent.mstat(c, '2026-07').due));
  assert.deepEqual(july, [140000, 340000]);
  await done();
});
test('만기를 입주일과 같은 날짜로 적은 계약은 재계약해도 하루치가 깎이지 않는다', async () => {
  const { ask, done } = await openApp();
  await ask('move_in', { name: '새사람', room: '102', rent: 300000, start: '2026-01-10', end: '2027-01-10', payDay: 10 });
  const r = nm(await ask('renew', { room: '102' }));
  assert.equal(r.start, '2027-01-11'); assert.equal(r.partialPeriods, undefined);
  await done();
});
test('예전 계약은 바뀌는 금액을 보여 주고, 고른 뒤에만 바뀐다', async () => {
  const { page, ask, done } = await openApp();
  await page.evaluate(() => { const d = window.__rent.db; d.contracts = d.contracts.filter((c) => c.id === 'c101'); delete d.contracts[0].pro; d.contracts[0].payDay = 25; d.payments = []; window.__rent.render(); });
  const due = () => page.evaluate(() => { const R = window.__rent, c = R.db.contracts[0]; return R.mstat(c, R.allMonths(c)[0]).due; });
  assert.equal(await due(), 500000);
  await page.click('[data-act=pro]');
  assert.match(await page.innerText('#main'), /1\/10-1\/24 \(15일\)[\s\S]*500,000원 → 241,936원/);
  await page.click('[data-act=proSet][data-v="1"]');
  assert.equal(await due(), 241936);
  assert.equal(await page.locator('[data-act=pro]').count(), 0);
  await done();
});
test('예전 계약을 고르지 않고 재계약해도 이미 한 달치로 청구한 날은 다시 청구하지 않는다', async () => {
  const { page, ask, done } = await openApp();
  await page.evaluate(() => { const d = window.__rent.db; d.contracts = d.contracts.filter((c) => c.id === 'c101'); delete d.contracts[0].pro; d.contracts[0].payDay = 25; });
  await ask('renew', { room: '101' });
  const f = await page.evaluate(() => { const R = window.__rent, c = R.db.contracts[1]; return [c.billFrom, R.allMonths(c)[0], R.mstat(c, '2027-01').due]; });
  assert.deepEqual(f, ['2027-01-25', '2027-01', 500000]);
  await done();
});
test('입금: 다시 보내면 중복, 정말 두 번이면 again, 이전 세입자 돈은 이름으로 구분한다', async () => {
  const { ask, db, done } = await openApp();
  const pay = { room: '101', amount: 500000, paidOn: '2026-06-10' };
  assert.equal(nm(await ask('record_payment', pay)).duplicate, false);
  const d = nm(await ask('record_payment', pay)); assert.equal(d.duplicate, true); assert.match(d.period, /^2월분/); assert.equal(d.tenant, '김민수');
  const again = nm(await ask('record_payment', { ...pay, again: true })); assert.equal(again.duplicate, false); assert.match(again.period, /^3월분/);
  await ask('move_out', { room: '101', endedOn: '2026-06-09' });
  assert.equal(nm(await ask('record_payment', { ...pay, paidOn: '2026-06-11' })).tenant, '김민수'); // 공실이어도 밀린 돈을 받는다
  await ask('move_in', { room: '101', name: '새사람', rent: 500000, start: '2026-06-10' });
  const q = await ask('record_payment', { ...pay, paidOn: '2026-06-12' });
  assert.equal(q.ok, false); assert.match(q.error, /이전 세입자: 김민수/);
  const n = nm(await ask('record_payment', { ...pay, paidOn: '2026-06-12', tenant: '김민수' }));
  assert.equal(n.tenant, '김민수');
  const last = (await db()).payments.at(-1); assert.equal(last.contractId, 'c101');
  await done();
});
test('재계약 취소: 되돌리고, 새 계약에 입금이 있으면 거절한다', async () => {
  const { ask, db, done } = await openApp();
  await ask('renew', { room: '201' });
  const r = nm(await ask('cancel_renew', { room: '201' })); assert.equal(r.end, '2026-06-30'); assert.equal(r.status, 'active');
  assert.equal((await db()).contracts.length, 2);
  await ask('renew', { room: '201' });
  await ask('record_payment', { room: '201', amount: 400000, period: '2026-07', paidOn: '2026-06-15' });
  assert.match((await ask('cancel_renew', { room: '201' })).error, /입금이 있어/);
  assert.match((await ask('cancel_renew', { room: '101' })).error, /취소할 갱신이 없어요/);
  await done();
});
test('잘못된 값: 먼 날짜와 숫자 없는 전화번호는 저장하지 않는다', async () => {
  const { ask, db, done } = await openApp();
  assert.equal((await ask('move_out', { room: '101', endedOn: '2099-01-01' })).ok, false);
  assert.equal((await ask('record_payment', { room: '101', amount: 1, paidOn: '2036-06-10' })).ok, false);
  assert.equal((await ask('tenant_info', { room: '101', phone: '모름' })).ok, false);
  const d = await db(); assert.equal(d.tenants[0].phone, '010-1234-5678'); assert.equal(d.contracts[0].status, 'active');
  await done();
});
test('입주: 기존 세입자의 빈 연락처·보호자를 채우고 같은 사람을 또 만들지 않는다', async () => {
  const { ask, db, page, done } = await openApp();
  await page.evaluate(() => { window.__rent.db.tenants.push({ id: 't3', name: '박빈칸', phone: '', notes: [] }); });
  const r = nm(await ask('move_in', { name: '박빈칸', room: '102', rent: 300000, phone: '010-7777-8888', guardian: '보호자이름' }));
  assert.deepEqual([r.existingTenant, r.filled, r.kept], [true, ['phone', 'guardian'], []]);
  const t = (await db()).tenants; assert.equal(t.length, 3); assert.equal(t[2].phone, '010-7777-8888'); assert.equal(t[2].guardian, '보호자이름');
  await done();
});
test('호실 여러 개 추가, 계약서 재전송, 깨진 저장소', async () => {
  const { ask, db, page, done } = await openApp();
  assert.equal(nm(await ask('add_room', { room: '103, 104' })).count, 2);
  assert.deepEqual((await db()).rooms.slice(-2).map((x) => x.name), ['103', '104']);
  assert.equal(nm(await ask('contract_doc', { room: '101', landlord: '정' })).duplicate, false);
  assert.equal(nm(await ask('contract_doc', { room: '101', landlord: '정' })).duplicate, true);
  assert.equal((await db()).contracts[0].docs.length, 1);
  await page.evaluate(() => localStorage.setItem('rentapp.v1', '{깨짐')); await page.reload();
  assert.match((await ask('add_room', { room: '105' })).error, /읽지 못해/);
  assert.equal(await page.evaluate(() => localStorage.getItem('rentapp.v1')), '{깨짐');
  await done();
});
test('보증금: 돌려주지 않은 보증금과 못 받은 잔금을 조회와 홈에 보여 준다', async () => {
  const { ask, page, done } = await openApp();
  await ask('edit_contract', { room: '201', downPay: 1000000 });
  await ask('move_out', { room: '101', endedOn: '2026-06-10' });
  const o = nm(await ask('query', { what: 'overview' }));
  assert.deepEqual(o.depositBalanceUnpaid.map((x) => x.amount), [2000000]); assert.deepEqual(o.depositNotReturned.map((x) => [x.room, x.amount]), [['101', 5000000]]);
  assert.match(await page.innerText('#main'), /돌려주지 않은 보증금/);
  await done();
});
test('파일 저장 창이 떠 있는 동안 비서가 저장한 내용을 덮어쓰지 않는다', async () => {
  const { page, db, done } = await openApp();
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('rentapp.v1')); d.contracts[0].status = 'ended'; d.contracts[0].endedOn = '2026-06-15'; localStorage.setItem('rentapp.v1', JSON.stringify(d)); window.__saved('ok'); });
  const d = await db(); assert.equal(d.contracts[0].status, 'ended'); assert.ok(d.meta.lastBackup);
  await done();
});

test('갱신 취소: 퇴실했다가 다시 입주한 계약은 갱신으로 보지 않는다', async () => {
  const { page, ask, db, done } = await openApp();
  await ask('move_in', { room: '102', name: '박철수', rent: 500000, start: '2023-01-10' });
  await ask('renew', { room: '102' });
  await ask('move_out', { room: '102', endedOn: '2025-01-09' });
  await ask('move_in', { room: '102', name: '박철수', rent: 700000, start: '2026-06-01' });
  const before = await db();
  assert.equal((await ask('cancel_renew', { room: '102' })).ok, false);
  assert.deepEqual(await db(), before);
  await page.evaluate(() => window.__rent.acts.room({ id: 'r102' }));
  assert.equal(await page.locator('[data-act=undoRenew]').count(), 0);
  // prev 가 없던 때 갱신한 계약도 날짜가 이어지면 취소할 수 있다
  await ask('renew', { room: '201' });
  await page.evaluate(() => { const d = window.__rent.db; delete d.contracts[d.contracts.length - 1].prev; window.__rent.db = d; });
  assert.equal((await ask('cancel_renew', { room: '201' })).data.end, '2026-06-30');
  await done();
});

test('입주: 이전 계약 기간과 겹치면 거절, 값을 바꿔 다시 보내면 다른 항목을 알린다', async () => {
  const { ask, done } = await openApp();
  await ask('move_out', { room: '101', endedOn: '2026-06-10' });
  assert.match((await ask('move_in', { room: '101', name: '새사람', rent: 1, start: '2026-01-05' })).error, /겹쳐요/);
  assert.equal((await ask('move_in', { room: '101', name: '새사람', rent: 500000, deposit: 5000000, start: '2026-06-10' })).ok, true);
  const again = await ask('move_in', { room: '101', name: '새사람', rent: 500000, deposit: 9000000, start: '2026-06-10' });
  assert.deepEqual([again.data.duplicate, again.data.differs, again.data.deposit], [true, ['deposit'], 5000000]);
  assert.equal((await ask('move_in', { room: '101', name: '새사람', rent: 500000, start: '2026-06-10' })).data.differs, undefined);
  await done();
});

test('바로 저장은 비서가 맡긴 명령만: 다른 앱이 보낸 인텐트는 거절하고, 맡긴 내용대로 한 번만 실행한다', async () => {
  const { page, db, done } = await openApp();
  const before = await db();
  const send = (intent, approved) => page.evaluate(([c, a]) => {
    let kept = a ? JSON.stringify({ v: 1, auto: true, ts: Date.now(), ...a }) : '';
    window.Android.takeApproved = (id) => { if (!kept || JSON.parse(kept).id !== id) return ''; const r = kept; kept = ''; return r; };
    window.__replies.length = 0;
    window.__assistant({ v: 1, ts: Date.now(), auto: true, ...c });
    return window.__replies[0];
  }, [intent, approved]);
  const evil = await send({ id: 'e1', op: 'move_out', room: '101' });
  assert.equal(evil.ok, false); assert.match(evil.error, /저장하지 않았어요/);
  assert.equal((await send({ id: 'e2', op: 'move_out', room: '101' }, { id: 'other', op: 'move_out', room: '101' })).ok, false, 'id 가 다르면 거절');
  assert.equal((await send({ id: 'e3', op: 'query', what: 'rooms' })).ok, false);
  assert.equal((await send({ id: 'e4' }, { id: 'e4', op: 'add_room', room: '301', ts: 1 })).ok, false, '오래된 명령');
  assert.deepEqual(await db(), before);
  // 인텐트가 다른 내용을 담아도 맡긴 명령만 실행한다
  assert.equal((await send({ id: 'g1', op: 'move_out', room: '101' }, { id: 'g1', op: 'add_room', room: '301' })).what, 'add_room');
  assert.equal((await db()).contracts[0].status, 'active');
  await done();
});

test('납부일이 입주일 다음 날이어도 1년치는 정확히 12개월치', async () => {
  const { page, ask, done } = await openApp();
  const total = () => page.evaluate(() => { const { db, allMonths, mstat } = window.__rent; const c = db.contracts[db.contracts.length - 1]; return allMonths(c).reduce((s, m) => s + mstat(c, m).due, 0); });
  for (const [start, payDay] of [['2026-01-15', 16], ['2026-01-31', 1], ['2026-01-15', 14], ['2026-01-15', 15], ['2026-01-15', 1]]) {
    await ask('move_in', { room: '102', name: '박철수', rent: 310000, start, payDay });
    assert.ok(Math.abs(await total() - 3720000) <= 1, `${start} ${payDay}: ${await total()}`);
    await ask('renew', { room: '102' });
    assert.ok(Math.abs(await total() - 3720000) <= 1, `갱신 ${start} ${payDay}: ${await total()}`);
    await page.evaluate(() => { const d = window.__rent.db; d.contracts = d.contracts.filter((c) => c.roomId !== 'r102'); window.__rent.db = d; });
  }
  await done();
});

test('월세 0원은 확인을 거쳐야 저장된다 (비서·화면)', async () => {
  const { page, ask, db, done } = await openApp();
  assert.match((await ask('change_terms', { room: '101', rent: 0 })).error, /0원/);
  assert.equal((await ask('move_in', { room: '102', name: '박철수', rent: 0 })).ok, false);
  assert.equal((await ask('move_in', { room: '102', name: '박철수', rent: 0, rentFree: true, deposit: 100000000 })).ok, true);
  await page.evaluate(() => window.__rent.acts.chgTerms({ id: 'c101' }));
  await page.fill('#f_rent', '');
  await page.locator('.sheet [data-f=save]').click();
  assert.equal((await db()).contracts[0].changes, undefined, '처음에는 알리기만 한다');
  await page.locator('.sheet [data-f=save]').click();
  assert.equal((await db()).contracts[0].changes[0].rent, 0);
  await done();
});

test('청구액보다 더 받은 돈은 비서 회신과 화면에 보이고, 입금은 한 건 그대로다', async () => {
  const { page, ask, db, done } = await openApp();
  await ask('move_in', { room: '102', name: '박철수', rent: 500000, fee: 30000, start: '2026-04-08', payDay: 25 });
  const pay = { room: '102', amount: 530000, paidOn: '2026-04-25' };
  const r = (await ask('record_payment', pay)).data;
  assert.deepEqual([r.billed, r.remaining, r.status, r.overpaid], [290646, 0, 'paid', 239354]);
  assert.match(r.notice, /239,354원 더/);
  const again = (await ask('record_payment', pay)).data;
  assert.deepEqual([again.duplicate, again.overpaid], [true, 239354]);
  const d = await db();
  const c = d.contracts.find((x) => x.roomId === 'r102');
  assert.equal(d.payments.filter((p) => p.contractId === c.id).length, 1);
  await page.evaluate((id) => window.__rent.acts.contract({ id }), c.id);
  assert.match(await page.locator('body').innerText(), /239,354원 더 받음/);
  await page.evaluate((id) => window.__rent.acts.pay({ c: id, ym: '2026-03' }), c.id);
  assert.match(await page.locator('.sheet').innerText(), /더 받은 금액\s*239,354원[\s\S]*가계부의 예전 월세 수입도 지워야/);
  // 딱 맞거나 모자라면 나오지 않는다
  const next = (await ask('record_payment', { ...pay, paidOn: '2026-05-25' })).data;
  assert.deepEqual([next.remaining, 'overpaid' in next, 'notice' in next], [0, false, false]);
  assert.equal('overpaid' in (await ask('record_payment', { ...pay, amount: 1000, paidOn: '2026-06-01' })).data, false);
  await done();
});

test('한 달치를 낸 뒤 중간에 퇴실하면 마지막 기간에 더 받은 돈을 알린다', async () => {
  const { ask, done } = await openApp();
  await ask('move_in', { room: '102', name: '박철수', rent: 310000, start: '2026-05-01' });
  await ask('record_payment', { room: '102', amount: 310000, paidOn: '2026-05-20' });
  assert.equal((await ask('move_out', { room: '102', endedOn: '2026-05-16' })).data.lastPeriod.overpaid > 0, true);
  await done();
});

test('돌려줄 보증금: 잔금을 받은 기록이 없으면 계약금까지만, 잔금 날짜를 적으면 전액', async () => {
  const { page, ask, done } = await openApp();
  const over = async () => (await ask('query', { what: 'overview' })).data.depositNotReturned;
  const home = async () => { await page.evaluate(() => window.__rent.acts.tab({ t: 'home' })); return page.locator('body').innerText(); };
  await ask('move_in', { room: '102', name: '박철수', rent: 500000, deposit: 10000000, downPay: 1000000, start: '2026-01-10' });
  const out = (await ask('move_out', { room: '102', endedOn: '2026-06-10' })).data;
  assert.equal(out.depositToReturn, 1000000); assert.match(out.notice, /9,000,000원/);
  assert.deepEqual((await over()).map((x) => [x.amount, x.balanceNotRecorded]), [[1000000, 9000000]]);
  assert.match(await home(), /1,000,000원\s*잔금 9,000,000원 받은 기록 없음/);
  await page.locator('[data-act=depRet]').click();
  assert.match(await page.locator('.sheet').last().innerText(), /1,000,000원[\s\S]*잔금 입금일을 먼저/);
  await page.evaluate(() => window.__back());
  await ask('edit_contract', { room: '102', balPaidOn: '2026-01-10', depositReturned: false });
  assert.deepEqual((await over()).map((x) => [x.amount, x.balanceNotRecorded]), [[10000000, undefined]]);
  assert.doesNotMatch(await home(), /받은 기록 없음/);
  await done();
});

test('갱신해도 못 받은 잔금이 사라지지 않는다 (비서·화면, 보증금 변경, 갱신 취소)', async () => {
  const { page, ask, db, done } = await openApp();
  const unpaid = async () => ((await ask('query', { what: 'overview' })).data.depositBalanceUnpaid || []).map((x) => x.amount);
  const last = async () => { const c = (await db()).contracts.at(-1); return [c.deposit, c.downPay, c.downPaidOn, c.balPaidOn]; };
  const join = { room: '102', name: '박철수', rent: 500000, deposit: 10000000, downPay: 1000000, downPaidOn: '2025-06-01', start: '2025-06-20' };
  await ask('move_in', join);
  assert.equal((await ask('renew', { room: '102' })).data.balance, 9000000);
  assert.deepEqual(await unpaid(), [9000000]);
  assert.deepEqual(await last(), [10000000, 1000000, '2025-06-01', '']);
  // 갱신한 뒤 받은 잔금은 갱신을 취소해도 남는다
  await ask('edit_contract', { room: '102', balPaidOn: '2026-06-14' });
  assert.equal((await ask('cancel_renew', { room: '102' })).data.balancePaidOn, '2026-06-14');
  // 다 받은 계약: 보증금이 그대로면 기록만 옮기고, 올리면 올린 금액만 못 받은 돈이다
  await ask('renew', { room: '102' });
  assert.deepEqual(await last(), [10000000, 1000000, '2025-06-01', '2026-06-14']);
  await ask('cancel_renew', { room: '102' }); await ask('renew', { room: '102', deposit: 12000000 });
  assert.deepEqual(await last(), [12000000, 10000000, '', '']); assert.deepEqual(await unpaid(), [2000000]);
  // 잔금을 못 받은 채 보증금을 바꾸면 받은 계약금만 빼고 남은 돈이 잔금이다 (화면에서 갱신)
  await page.evaluate(() => { const d = window.__rent.db; d.contracts = d.contracts.filter((c) => c.roomId !== 'r102'); window.__rent.db = d; });
  await ask('move_in', join);
  const id = (await db()).contracts.at(-1).id;
  await page.evaluate((i) => window.__rent.acts.renew({ id: i }), id);
  assert.match(await page.locator('.sheet').innerText(), /못 받은 잔금\(9,000,000원\)은 새 계약으로/);
  await page.fill('#f_deposit', '12000000');
  await page.locator('.sheet [data-f=save]').click();
  assert.deepEqual(await last(), [12000000, 1000000, '2025-06-01', '']); assert.deepEqual(await unpaid(), [11000000]);
  // 받은 계약금 이하로 줄이면 남은 잔금이 없다
  await ask('cancel_renew', { room: '102' }); await ask('renew', { room: '102', deposit: 1000000 });
  assert.deepEqual(await last(), [1000000, 0, '', '']); assert.deepEqual(await unpaid(), []);
  await done();
});

test('갱신하며 올린 보증금: 받은 날짜가 없으면 못 받은 돈으로, 있으면 받은 돈으로 (비서)', async () => {
  const { ask, db, done } = await openApp();
  const ov = async () => (await ask('query', { what: 'overview' })).data;
  // 계약금 없이 한 번에 받은 계약
  await ask('move_in', { room: '102', name: '박철수', rent: 500000, deposit: 10000000, start: '2025-06-01' });
  assert.match((await ask('renew', { room: '102', balPaidOn: '2026-06-14' })).error, /넣을 수 없어요/);
  assert.match((await ask('renew', { room: '102', deposit: 12000000, balPaidOn: '2099-01-01' })).error, /오늘보다 뒤/);
  assert.equal((await db()).contracts.filter((c) => c.roomId === 'r102').length, 1);
  const r = (await ask('renew', { room: '102', deposit: 12000000 })).data;
  assert.equal(r.balance, 2000000); assert.match(r.notice, /2,000,000원을 받은 기록이 없어/);
  assert.deepEqual((await ov()).depositBalanceUnpaid.map((x) => x.amount), [2000000]);
  // 못 받은 채 퇴실하면 돌려줄 돈은 받은 돈까지만
  const out = (await ask('move_out', { room: '102' })).data;
  assert.equal(out.depositToReturn, 10000000); assert.match(out.notice, /올린 보증금 2,000,000원/);
  assert.equal((await ov()).depositNotReturned.at(-1).amount, 10000000);
  await ask('reopen', { room: '102' });
  // 받았다고 적은 뒤 갱신을 취소하면 사라지는 기록을 알린다
  await ask('edit_contract', { room: '102', balPaidOn: '2026-06-15' });
  assert.deepEqual((await ov()).depositBalanceUnpaid || [], []);
  const back = (await ask('cancel_renew', { room: '102' })).data;
  assert.equal(back.deposit, 10000000); assert.match(back.notice, /올려 받은 2,000,000원은 이전 계약에 남지 않으니/);
  // 받은 날짜를 함께 주면 바로 받은 돈
  const paid = (await ask('renew', { room: '102', deposit: 12000000, balPaidOn: '2026-06-14' })).data;
  assert.equal(paid.balancePaidOn, '2026-06-14'); assert.equal(paid.notice, undefined);
  assert.deepEqual((await ask('renew', { room: '102', start: paid.start, deposit: 12000000, balPaidOn: '2026-06-13' })).data.differs, ['balPaidOn']);
  // 한 번 더 올리면 1,200만 원까지는 받은 돈
  assert.equal((await ask('renew', { room: '102', start: '2027-06-20', deposit: 15000000 })).data.balance, 3000000);
  await done();
});

test('잔금을 못 받은 채 보증금을 바꿔 갱신한 뒤 적은 입금일: 취소할 때 알리고 옮기지 않는다', async () => {
  const { page, ask, db, done } = await openApp();
  await ask('move_in', { room: '102', name: '박철수', rent: 500000, deposit: 10000000, downPay: 1000000, start: '2025-06-20' });
  await ask('renew', { room: '102', deposit: 12000000 });
  await ask('edit_contract', { room: '102', balPaidOn: '2026-06-15' });
  const id = (await db()).contracts.at(-1).id;
  await page.evaluate((i) => window.__rent.acts.undoRenew({ id: i }), id);
  assert.match(await page.locator('.sheet').innerText(), /잔금 입금일\(.*\)은 지워져요\. 받은 돈이 있으면 이전 계약에 다시/);
  await page.locator('.sheet [data-f=no]').click();
  const back = (await ask('cancel_renew', { room: '102' })).data;
  assert.equal(back.balance, 9000000); assert.equal(back.balancePaidOn, null); assert.match(back.notice, /이전 계약에 다시 적어/);
  await done();
});

test('갱신 화면: 보증금을 올렸을 때만 받은 날짜를 묻는다', async () => {
  const { page, ask, db, done } = await openApp();
  await ask('move_in', { room: '102', name: '박철수', rent: 500000, deposit: 10000000, start: '2025-06-20' });
  const id = (await db()).contracts.at(-1).id, w = page.locator('#w_balPaidOn');
  const open = () => page.evaluate((i) => window.__rent.acts.renew({ id: i }), id);
  await open(); assert.equal(await w.isVisible(), false);
  await page.fill('#f_deposit', '12000000');
  assert.equal(await w.isVisible(), true); assert.match(await w.innerText(), /올린 금액을 받은 날짜[\s\S]*2,000,000원 올렸어요/);
  await page.fill('#f_balPaidOn', '2099-01-01'); await page.locator('.sheet [data-f=save]').click();
  assert.equal(await page.locator('.sheet').count(), 1); // 앞으로 받을 날짜는 받지 않는다
  await page.fill('#f_deposit', '10000000'); assert.equal(await w.isVisible(), false);
  await page.fill('#f_deposit', '12000000'); await page.fill('#f_balPaidOn', '');
  await page.locator('.sheet [data-f=save]').click();
  const c = (await db()).contracts.at(-1);
  assert.deepEqual([c.deposit, c.downPay, c.balPaidOn, c.depUp], [12000000, 10000000, '', true]);
  await page.evaluate((i) => window.__rent.acts.contract({ id: i }), c.id);
  assert.match(await page.locator('body').innerText(), /기존 금액[\s\S]*올린 금액[\s\S]*미입금/);
  await done();
});

test('올려서 갱신한 계약의 보증금을 비서로 낮추면 받은 돈도 줄이고 차액을 알린다 (계약금 계약은 거절)', async () => {
  const { ask, db, done } = await openApp();
  const ov = async () => (await ask('query', { what: 'overview' })).data, last = async () => (await db()).contracts.at(-1);
  const edit = (v) => ask('edit_contract', { room: '102', ...v });
  await ask('move_in', { room: '102', name: '박철수', rent: 500000, deposit: 10000000, start: '2025-06-01' });
  await ask('renew', { room: '102', deposit: 12000000 });
  // 올린 금액을 못 받은 채 1,100만: 받은 돈 1,000만은 그대로
  let r = await edit({ deposit: 11000000 });
  assert.deepEqual([r.data.balance, r.data.notice, (await last()).downPay], [1000000, undefined, 10000000]);
  assert.match((await edit({ deposit: 9000000, downPay: 9500000 })).error, /기존 보증금이 보증금보다 커요/);
  assert.equal((await last()).deposit, 11000000);
  // 900만: 이미 받은 1,000만 중 100만이 줄어든다
  r = await edit({ deposit: 9000000 });
  assert.match(r.data.notice, /10,000,000원 중 1,000,000원이 줄었어요/);
  assert.deepEqual([(await last()).deposit, (await last()).downPay, r.data.balance], [9000000, 9000000, undefined]);
  assert.deepEqual((await ov()).depositBalanceUnpaid || [], []);
  // 같은 요청을 다시 보내도 또 줄지 않는다
  r = await edit({ deposit: 9000000 });
  assert.equal(r.data.notice, undefined); assert.equal((await last()).downPay, 9000000);
  // 퇴실하면 돌려줄 돈은 900만
  await ask('move_out', { room: '102' });
  assert.equal((await ov()).depositNotReturned.at(-1).amount, 9000000);
  await ask('reopen', { room: '102' });
  // 올린 금액까지 받은 뒤 낮추면 그만큼도 알린다
  await edit({ deposit: 12000000 }); await edit({ balPaidOn: '2026-06-10' });
  assert.match((await edit({ deposit: 11000000 })).data.notice, /12,000,000원 중 1,000,000원이/);
  await done();
});

test('계약금을 나눠 받은 계약은 보증금을 계약금보다 낮게 고칠 수 없다', async () => {
  const { ask, db, done } = await openApp();
  await ask('move_in', { room: '102', name: '박철수', rent: 500000, deposit: 10000000, downPay: 1000000, start: '2025-06-01' });
  assert.match((await ask('edit_contract', { room: '102', deposit: 500000 })).error, /계약금이 보증금보다 커요/);
  const c = (await db()).contracts.at(-1); assert.deepEqual([c.deposit, c.downPay], [10000000, 1000000]);
  await done();
});
