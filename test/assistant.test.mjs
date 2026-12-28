// AI 비서 연동 계층 테스트 (Playwright, Node). 실행: node --test test/assistant.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const URL = 'file://' + path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/index.html');

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const TODAY = ymd(new Date());
const START = ymd(addDays(-70));

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });

/** 호실 101(입주중), 102(공실), 201(입주중), 다른 건물의 101 도 있는 상태의 앱을 연다. */
async function openApp({ twoBuildings = false, snap = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: 'ko-KR' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((snap) => {
    window.__cmd = null;
    window.Android = {
      ...(snap ? { saveSnapshot(json) { (window.__snaps = window.__snaps || []).push(json); } } : {}),
      takeCommand() { const c = window.__cmd; window.__cmd = null; return c || ''; },
      replyAssistant(id, json) { (window.__replies = window.__replies || []).push({ id, json }); },
      openUri() {}, share() {}, copy() {}, exit() { window.__exited = (window.__exited || 0) + 1; },
    };
  }, snap);
  await page.goto(URL);
  await page.evaluate(({ START, twoBuildings }) => {
    const props = [{ id: 'p1', name: '행복빌라', addr: '', account: '', memo: '' }];
    const rooms = [
      { id: 'r101', propId: 'p1', name: '101', kind: '', notes: [] },
      { id: 'r102', propId: 'p1', name: '102', kind: '', notes: [] },
      { id: 'r201', propId: 'p1', name: '201', kind: '', notes: [] },
    ];
    if (twoBuildings) {
      props.push({ id: 'p2', name: '푸른빌라', addr: '', account: '', memo: '' });
      rooms.push({ id: 'r101b', propId: 'p2', name: '101', kind: '', notes: [] });
    }
    const end = new Date(START + 'T00:00:00'); end.setFullYear(end.getFullYear() + 1);
    const mk = (id, roomId, tenantId) => ({
      id, roomId, tenantId, status: 'active', endedOn: null, depositReturned: false, deposit: 5000000, downPay: 0,
      rent: 450000, fee: 50000, start: START, end: end.toISOString().slice(0, 10), payDay: Number(START.slice(8)),
    });
    window.__rent.db = {
      props, rooms, utils: [], files: [], payments: [],
      tenants: [{ id: 't1', name: '김민수', phone: '010-1234-5678', notes: [] }, { id: 't2', name: '이영희', phone: '010-2222-3333', notes: [] }],
      contracts: [mk('c101', 'r101', 't1'), mk('c201', 'r201', 't2')],
      meta: { lastBackup: null, created: new Date().toISOString(), schema: 2 },
    };
  }, { START, twoBuildings });
  return { page, errors, ctx };
}
const cmd = (o) => ({ v: 1, id: 'id-' + Math.random().toString(36).slice(2), ts: Date.now(), ...o });
const send = (page, c) => page.evaluate((c) => window.__assistant(c), c);
const title = (page) => page.locator('.sheet h3').first().innerText();
const db = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__rent.db)));
const sheets = (page) => page.locator('.sheet').count();

test('납부: 값이 채워진 납부 폼이 열리고, 저장해야만 반영된다', async () => {
  const { page, errors, ctx } = await openApp();
  await send(page, cmd({ op: 'record_payment', room: '101호', paidOn: TODAY, amount: 450000, memo: '계좌이체' }));
  assert.match(await title(page), /101.*납부 등록/);
  assert.equal(await page.inputValue('#f_amount'), '450,000');
  assert.equal(await page.inputValue('#f_paidOn'), TODAY);
  assert.equal(await page.inputValue('#f_memo'), '계좌이체');
  assert.match(await page.locator('.sheet').innerText(), /비서가 전달한 요청/);
  assert.equal((await db(page)).payments.length, 0, '저장 전에는 기록되지 않아야 함');
  await page.click('[data-f=save]');
  const d = await db(page);
  assert.equal(d.payments.length, 1);
  assert.deepEqual(
    { c: d.payments[0].contractId, ym: d.payments[0].ym, amt: d.payments[0].amount, on: d.payments[0].paidOn },
    { c: 'c101', ym: START.slice(0, 7), amt: 450000, on: TODAY },
    '가장 오래된 미납 월분에 연결',
  );
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('납부: 취소하면 아무것도 기록되지 않는다', async () => {
  const { page, ctx } = await openApp();
  await send(page, cmd({ op: 'record_payment', room: '201', amount: 500000 }));
  assert.equal(await page.inputValue('#f_paidOn'), TODAY, '날짜 생략 시 오늘');
  await page.click('[data-f=cancel]');
  assert.equal((await db(page)).payments.length, 0);
  await ctx.close();
});

test('납부: 월분을 지정하면 그 월분에 연결, 범위 밖이면 거부', async () => {
  const { page, ctx } = await openApp();
  const second = (() => { const [y, m] = START.slice(0, 7).split('-').map(Number); const d = new Date(y, m, 1); return ymd(d).slice(0, 7); })();
  await send(page, cmd({ op: 'record_payment', room: '101', amount: 500000, period: second }));
  await page.click('[data-f=save]');
  assert.equal((await db(page)).payments[0].ym, second);
  await send(page, cmd({ op: 'record_payment', room: '101', amount: 1, period: '2000-01' }));
  assert.match(await title(page), /등록할 수 없어요/);
  assert.match(await page.locator('.sheet').innerText(), /청구 기간이 아니에요/);
  await ctx.close();
});

test('납부: 없는 호실·공실·잘못된 금액/날짜는 안내만 하고 기록하지 않는다', async () => {
  const { page, ctx } = await openApp();
  for (const [c, re] of [
    [{ room: '999호', amount: 1000 }, /찾을 수 없어요[\s\S]*101/],
    [{ room: '102', amount: 1000 }, /입주 중인 계약이 없어요/],
    [{ room: '101', amount: -5 }, /금액이 올바르지 않아요/],
    [{ room: '101', amount: '12abc' }, /금액이 올바르지 않아요/],
    [{ room: '101', amount: 1000, paidOn: '2026-02-30' }, /날짜 형식/],
    [{ room: '101', amount: 1000, paidOn: '11/26' }, /날짜 형식/],
  ]) {
    await send(page, cmd({ op: 'record_payment', ...c }));
    assert.match(await page.locator('.sheet').innerText(), re, JSON.stringify(c));
    await page.click('[data-f=ok]');
    assert.equal(await sheets(page), 0);
  }
  assert.equal((await db(page)).payments.length, 0);
  await ctx.close();
});

test('납부: 같은 이름 호실이 두 건물에 있으면 건물을 요구하고, 지정하면 진행', async () => {
  const { page, ctx } = await openApp({ twoBuildings: true });
  await send(page, cmd({ op: 'record_payment', room: '101', amount: 1000 }));
  assert.match(await page.locator('.sheet').innerText(), /여러 건물에 있어요/);
  await page.click('[data-f=ok]');
  await send(page, cmd({ op: 'record_payment', room: '101', building: '행복빌라', amount: 1000 }));
  assert.match(await title(page), /납부 등록/);
  await ctx.close();
});

test('요청 검증: 재전송(같은 id)·만료·형식 오류·알 수 없는 작업', async () => {
  const { page, ctx } = await openApp();
  const c = cmd({ op: 'record_payment', room: '101', amount: 1000 });
  await send(page, c);
  assert.equal(await sheets(page), 1);
  await page.click('[data-f=cancel]');
  await send(page, c); // 같은 id 재전송 → 무시
  assert.equal(await sheets(page), 0, '같은 id 는 다시 열리지 않아야 함');

  await send(page, cmd({ op: 'record_payment', room: '101', amount: 1000, ts: Date.now() - 11 * 60_000 }));
  assert.equal(await sheets(page), 0, '만료된 요청은 안내창 없이 조용히 무시');
  await send(page, { v: 2, id: 'x', ts: Date.now(), op: 'record_payment' });
  assert.match(await page.locator('.sheet').innerText(), /지원하지 않는 요청 형식/);
  await page.click('[data-f=ok]');
  await send(page, cmd({ op: 'delete_everything' }));
  assert.match(await page.locator('.sheet').innerText(), /지원하지 않는 작업/);
  assert.equal((await db(page)).payments.length, 0);
  await ctx.close();
});

test('새 요청은 열려 있던 폼을 닫고 대체한다', async () => {
  const { page, ctx } = await openApp();
  await send(page, cmd({ op: 'record_payment', room: '101', amount: 1000 }));
  await send(page, cmd({ op: 'record_payment', room: '201', amount: 2000 }));
  assert.equal(await sheets(page), 1);
  assert.match(await title(page), /201/);
  await ctx.close();
});

test('세입자+계약 등록: 새 세입자, 값이 채워진 계약 폼 → 저장', async () => {
  const { page, errors, ctx } = await openApp();
  await send(page, cmd({
    op: 'register_tenant', room: '102호', name: '박지후', phone: '01055556666', guardian: '박철수',
    deposit: 3000000, rent: 400000, fee: 30000, start: '2026-12-01', payDay: 5,
  }));
  assert.match(await page.locator('.sheet').innerText(), /102.*호실/);
  assert.equal(await page.inputValue('#f_nName'), '박지후');
  assert.equal(await page.inputValue('#f_nPhone'), '010-5555-6666');
  assert.equal(await page.inputValue('#f_deposit'), '3,000,000');
  assert.equal(await page.inputValue('#f_rent'), '400,000');
  assert.equal(await page.inputValue('#f_start'), '2026-12-01');
  assert.equal(await page.inputValue('#f_end'), '2027-11-30', '만기는 시작일 +1년-1일');
  assert.equal(await page.inputValue('#f_payDay'), '5', '납부일 지정값 유지');
  let d = await db(page);
  assert.equal(d.tenants.length, 2, '저장 전에는 등록되지 않아야 함');
  await page.click('[data-f=save]');
  d = await db(page);
  assert.equal(d.tenants.length, 3);
  const t = d.tenants.find((x) => x.name === '박지후');
  const c = d.contracts.find((x) => x.tenantId === t.id);
  assert.deepEqual(
    { room: c.roomId, dep: c.deposit, rent: c.rent, fee: c.fee, start: c.start, end: c.end, payDay: c.payDay, st: c.status },
    { room: 'r102', dep: 3000000, rent: 400000, fee: 30000, start: '2026-12-01', end: '2027-11-30', payDay: 5, st: 'active' },
  );
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('세입자+계약: 시작일만 주면 납부일은 시작일의 일자, 기존 세입자는 재사용', async () => {
  const { page, ctx } = await openApp();
  await send(page, cmd({ op: 'register_tenant', room: '102', name: '김민수', phone: '010-1234-5678', rent: 300000, start: '2026-12-17' }));
  assert.equal(await page.inputValue('#f_tenantId'), 't1', '이름+전화가 같은 기존 세입자 선택');
  assert.equal(await page.inputValue('#f_payDay'), '17');
  assert.match(await page.locator('.sheet').innerText(), /기존 세입자와 연결/);
  await page.click('[data-f=save]');
  const d = await db(page);
  assert.equal(d.tenants.length, 2, '세입자가 중복 생성되면 안 됨');
  assert.equal(d.contracts.filter((c) => c.tenantId === 't1').length, 2);
  await ctx.close();
});

test('세입자 등록: 입주 중인 호실·잘못된 값은 거부', async () => {
  const { page, ctx } = await openApp();
  for (const [c, re] of [
    [{ room: '101', name: '새사람' }, /이미 입주 중인 계약/],
    [{ room: '999', name: '새사람' }, /찾을 수 없어요/],
    [{ room: '102', name: '' }, /이름이 필요/],
    [{ room: '102', name: '새사람', rent: 'abc' }, /rent/],
    [{ room: '102', name: '새사람', start: '2026-12-01', end: '2026-11-01' }, /만기일이 계약일보다 빨라요/],
    [{ room: '102', name: '새사람', payDay: 40 }, /payDay/],
  ]) {
    await send(page, cmd({ op: 'register_tenant', ...c }));
    assert.match(await page.locator('.sheet').innerText(), re, JSON.stringify(c));
    await page.click('[data-f=ok]');
  }
  const d = await db(page);
  assert.equal(d.tenants.length, 2);
  assert.equal(d.contracts.length, 2);
  await ctx.close();
});

test('세입자만 등록(호실 없음): 값이 채워진 세입자 폼, 이미 있으면 안내', async () => {
  const { page, ctx } = await openApp();
  await send(page, cmd({ op: 'register_tenant', name: '최도윤', phone: '01077778888', guardian: '최영수' }));
  assert.match(await title(page), /세입자 추가/);
  assert.equal(await page.inputValue('#f_name'), '최도윤');
  assert.equal(await page.inputValue('#f_phone'), '010-7777-8888');
  await page.click('[data-f=save]');
  assert.ok((await db(page)).tenants.some((t) => t.name === '최도윤' && t.guardian === '최영수'));
  await send(page, cmd({ op: 'register_tenant', name: '김민수' }));
  assert.match(await title(page), /이미 등록된 세입자/);
  await ctx.close();
});

test('HTML 주입 방지: 이름·메모에 태그가 있어도 실행/렌더되지 않는다', async () => {
  const { page, errors, ctx } = await openApp();
  await send(page, cmd({ op: 'record_payment', room: '101', amount: 1000, memo: '<img src=x onerror=window.__pwn=1>' }));
  assert.equal(await page.evaluate(() => window.__pwn), undefined);
  await page.click('[data-f=cancel]');
  await send(page, cmd({ op: 'register_tenant', room: '<b>102</b>', name: '<script>window.__pwn=2</script>' }));
  assert.equal(await page.evaluate(() => window.__pwn), undefined);
  assert.equal(await page.locator('.sheet b').count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Android 브리지: takeCommand 로 전달된 요청을 폴링해 처리하고 한 번만 소비한다', async () => {
  const { page, ctx } = await openApp();
  await page.evaluate((c) => { window.__cmd = JSON.stringify(c); window.__assistantPoll(); }, cmd({ op: 'record_payment', room: '101', amount: 450000 }));
  assert.match(await title(page), /101.*납부 등록/);
  await page.click('[data-f=cancel]');
  await page.evaluate(() => window.__assistantPoll()); // 이미 소비됨 → 아무 일도 없어야 함
  assert.equal(await sheets(page), 0);
  await page.evaluate(() => { window.__cmd = '{not json'; window.__assistantPoll(); });
  assert.match(await page.locator('.sheet').innerText(), /형식이 올바르지 않아요/);
  await page.click('[data-f=ok]');
  await page.evaluate(() => { window.__cmd = 'x'.repeat(9000); window.__assistantPoll(); });
  assert.match(await page.locator('.sheet').innerText(), /너무 커요/);
  await ctx.close();
});

test('기존 동작 회귀: 화면의 납부 버튼(acts.pay)은 예전처럼 동작한다', async () => {
  const { page, errors, ctx } = await openApp();
  await page.evaluate(({ ym }) => window.__rent.acts.pay({ c: 'c101', ym }), { ym: START.slice(0, 7) });
  assert.match(await title(page), /101.*납부 등록/);
  assert.equal(await page.inputValue('#f_paidOn'), TODAY);
  assert.equal(await page.inputValue('#f_amount'), '500,000', '기본값은 남은 금액(월세+관리비)');
  assert.equal(await page.inputValue('#f_memo'), '');
  assert.doesNotMatch(await page.locator('.sheet').innerText(), /비서가 전달/);
  await page.click('[data-f=save]');
  assert.equal((await db(page)).payments.length, 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('앱 시작 시 대기 중인 요청이 있으면 바로 처리한다 (콜드 스타트)', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page = await ctx.newPage();
  const c = cmd({ op: 'register_tenant', name: '정하늘' });
  await page.addInitScript((raw) => {
    let cmd = raw;
    window.Android = { takeCommand() { const r = cmd; cmd = ''; return r; }, openUri() {}, share() {}, copy() {}, exit() {} };
  }, JSON.stringify(c));
  await page.goto(URL);
  assert.match(await title(page), /세입자 추가/);
  assert.equal(await page.inputValue('#f_name'), '정하늘');
  await ctx.close();
});

// ───────────────────────── 화면 열기 (op: show) ─────────────────────────
const prevMonth = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return ymd(d).slice(0, 7); })();
const header = (page) => page.locator('header.top h1').innerText();

async function seedPayments(page) {
  // 지난달 두 건(300,000 + 200,000), 올해 다른 달 한 건(100,000)
  await page.evaluate(({ prevMonth }) => {
    const db = window.__rent.db;
    const y = prevMonth.slice(0, 4);
    db.payments = [
      { id: 'p1', contractId: 'c101', ym: prevMonth, paidOn: `${prevMonth}-05`, amount: 300000, memo: '' },
      { id: 'p2', contractId: 'c201', ym: prevMonth, paidOn: `${prevMonth}-20`, amount: 200000, memo: '' },
      { id: 'p3', contractId: 'c101', ym: `${y}-01`, paidOn: `${y}-01-15`, amount: 100000, memo: '' },
    ];
    window.__rent.db = db;
  }, { prevMonth });
}

test('화면 열기: 월별 수입 화면을 해당 연도로 열고 요청한 달을 강조한다', async () => {
  const { page, errors, ctx } = await openApp();
  await seedPayments(page);
  await send(page, cmd({ op: 'show', screen: 'income', ym: prevMonth }));
  assert.equal(await header(page), '월별 수입');
  assert.equal(await page.locator('.mnav b').innerText(), `${prevMonth.slice(0, 4)}년`);
  const hi = page.locator('.mb.hi');
  assert.equal(await hi.count(), 1, '강조된 달은 하나');
  assert.equal((await hi.locator('.lb').innerText()), `${Number(prevMonth.slice(5, 7))}월`);
  assert.match(await hi.locator('.vl').innerText(), /500,000원/);
  assert.equal((await db(page)).payments.length, 3, '조회만 하고 데이터는 바꾸지 않음');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('화면 열기: 월 없이 연도만 주면 강조 없이 그 연도, 연도 이동하면 강조 해제', async () => {
  const { page, ctx } = await openApp();
  await send(page, cmd({ op: 'show', screen: 'income', year: 2024 }));
  assert.equal(await page.locator('.mnav b').innerText(), '2024년');
  assert.equal(await page.locator('.mb.hi').count(), 0);
  await send(page, cmd({ op: 'show', screen: 'income', ym: '2026-03' }));
  assert.equal(await page.locator('.mb.hi').count(), 1);
  await page.click('[data-act=yr][data-n="1"]');
  assert.equal(await page.locator('.mb.hi').count(), 0, '다른 연도로 가면 강조가 사라져야 함');
  await ctx.close();
});

test('화면 열기: 납부 내역은 지정한 월·필터로 열린다', async () => {
  const { page, ctx } = await openApp();
  await send(page, cmd({ op: 'show', screen: 'payments', ym: '2026-03', filter: 'unpaid' }));
  assert.equal(await header(page), '납부 내역');
  assert.equal(await page.locator('.mnav b').innerText(), '2026년 3월');
  assert.equal(await page.locator('.seg button.on').innerText(), '미납·예정');
  await ctx.close();
});

test('화면 열기: 홈·호실·세입자·공과금 화면', async () => {
  const { page, ctx } = await openApp();
  for (const [screen, title] of [['rooms', '호실'], ['tenants', '세입자'], ['utilities', '공과금'], ['home', '월세 관리']]) {
    await send(page, cmd({ op: 'show', screen }));
    assert.equal(await header(page), title, screen);
  }
  await ctx.close();
});

test('화면 열기: 열려 있던 폼을 닫고, 잘못된 값은 안내만 한다', async () => {
  const { page, ctx } = await openApp();
  await send(page, cmd({ op: 'record_payment', room: '101', amount: 1000 }));
  assert.equal(await sheets(page), 1);
  await send(page, cmd({ op: 'show', screen: 'income' }));
  assert.equal(await sheets(page), 0, '열려 있던 폼은 닫혀야 함');
  for (const [c, re] of [
    [{ screen: 'delete_all' }, /지원하지 않는 화면/],
    [{}, /지원하지 않는 화면/],
    [{ screen: 'income', ym: '2026-13' }, /월 형식/],
    [{ screen: 'income', year: 1999 }, /연도/],
    [{ screen: 'payments', filter: 'x' }, /필터/],
  ]) {
    await send(page, cmd({ op: 'show', ...c }));
    assert.match(await page.locator('.sheet').innerText(), re, JSON.stringify(c));
    await page.click('[data-f=ok]');
  }
  assert.equal((await db(page)).payments.length, 0);
  await ctx.close();
});

// ───────────────────────── 조회 (op: query) ─────────────────────────
const lastReply = (page) => page.evaluate(() => { const r = (window.__replies || []).slice(-1)[0]; return r ? { id: r.id, ...JSON.parse(r.json), raw: r.json } : null; });
const replies = (page) => page.evaluate(() => (window.__replies || []).length);
const ask = async (page, o) => { const c = cmd({ op: 'query', ...o }); await send(page, c); return { c, r: await lastReply(page) }; };

async function seedSensitive(page) {
  await seedPayments(page);
  await page.evaluate(() => {
    const db = window.__rent.db;
    db.props[0].account = '국민 123-456-789012';
    db.props[0].accNo = '123-456-789012';
    db.tenants[0] = { ...db.tenants[0], resident: '실거주홍길동', guardian: '보호자박철수', guardianRel: '부', guardianPhone: '010-9999-8888', job: '회사원', car: '12가3456', refundAcct: '신한 999-88-7777', notes: [{ id: 'n1', text: '연체 습관 비밀메모', at: '2026-01-01' }] };
    db.rooms[0].notes = [{ id: 'n2', text: '호실비밀메모', at: '2026-01-01' }];
    db.payments[0].memo = '입금메모비밀';
    window.__rent.db = db;
  });
}
const SECRETS = ['010-1234-5678', '01012345678', '123-456-789012', '실거주홍길동', '보호자박철수', '010-9999-8888', '12가3456', '999-88-7777', '비밀메모', '입금메모비밀', 'phone', 'resident', 'guardian', 'refundAcct', 'account'];

test('조회: 답을 Android.replyAssistant 로만 보내고 화면은 건드리지 않는다', async () => {
  const { page, errors, ctx } = await openApp();
  const before = await page.locator('header.top h1').innerText();
  const { c, r } = await ask(page, { what: 'overview' });
  assert.equal(r.id, c.id);
  assert.equal(r.ok, true);
  assert.equal(r.what, 'overview');
  assert.equal(await sheets(page), 0, '폼/시트를 열지 않음');
  assert.equal(await page.locator('header.top h1').innerText(), before, '화면 이동 없음');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('조회 overview: 호실·공실·이번 달 수금·미납·만기 임박', async () => {
  const { page, ctx } = await openApp();
  await seedPayments(page);
  await page.evaluate(() => { const db = window.__rent.db; db.contracts[1].end = (() => { const d = new Date(); d.setDate(d.getDate() + 30); return d.toISOString().slice(0, 10); })(); window.__rent.db = db; });
  const { r } = await ask(page, { what: 'overview' });
  const d = r.data;
  assert.equal(d.month, TODAY.slice(0, 7));
  assert.equal(d.rooms, 3); assert.equal(d.occupied, 2); assert.equal(d.vacant, 1);
  assert.deepEqual(d.vacantRooms, [{ building: '행복빌라', room: '102' }]);
  assert.ok(d.unpaidCount >= 2 && d.unpaidTotal > 0, '70일 전 입주 → 미납 존재');
  assert.equal(d.expiring.length, 1);
  assert.equal(d.expiring[0].room, '201'); assert.equal(d.expiring[0].tenant, '이영희');
  assert.equal(typeof d.receivedThisMonth, 'number'); assert.equal(typeof d.expectedThisMonth, 'number');
  await ctx.close();
});

test('조회 income: 월별 입금 합계와 청구 합계 (월별 수입 화면과 같은 값)', async () => {
  const { page, ctx } = await openApp();
  await seedPayments(page);
  const y = Number(prevMonth.slice(0, 4));
  const { r } = await ask(page, { what: 'income', year: y });
  assert.equal(r.data.year, y);
  assert.equal(r.data.months.length, 12);
  assert.equal(r.data.months.find((m) => m.ym === prevMonth).received, 500000);
  assert.equal(r.data.months.find((m) => m.ym === `${y}-01`).received, 100000 + (prevMonth === `${y}-01` ? 500000 : 0));
  // 화면의 연간 합계와 일치
  await send(page, cmd({ op: 'show', screen: 'income', year: y }));
  const shown = await page.locator('.big').first().innerText();
  const sum = r.data.months.reduce((a, m) => a + m.received, 0);
  assert.equal(shown.replace(/[^0-9]/g, ''), String(sum));
  const noYear = await ask(page, { what: 'income' });
  assert.equal(noYear.r.data.year, new Date().getFullYear());
  await ctx.close();
});

test('조회 unpaid: 미납·일부납부만, 연체 여부 포함', async () => {
  const { page, ctx } = await openApp();
  await page.evaluate(() => { const db = window.__rent.db; const c = db.contracts[0]; const ym = c.start.slice(0, 7); db.payments = [{ id: 'x', contractId: c.id, ym, paidOn: c.start, amount: 100000, memo: '' }]; window.__rent.db = db; });
  const { r } = await ask(page, { what: 'unpaid' });
  const list = r.data;
  assert.ok(list.length >= 2);
  const part = list.find((x) => x.room === '101' && x.paid === 100000);
  assert.ok(part, '일부납부 건 포함');
  assert.equal(part.charged, 500000); assert.equal(part.remaining, 400000); assert.equal(part.overdue, true);
  assert.match(part.due, /^\d{4}-\d{2}-\d{2}$/); assert.match(part.ym, /^\d{4}-\d{2}$/);
  assert.equal(part.tenant, '김민수'); assert.equal(part.building, '행복빌라');
  await ctx.close();
});

test('조회 payments: 지정한 달에 입금된 내역 (기본은 이번 달)', async () => {
  const { page, ctx } = await openApp();
  await seedPayments(page);
  const { r } = await ask(page, { what: 'payments', ym: prevMonth });
  assert.deepEqual(r.data.map((x) => [x.date, x.room, x.tenant, x.amount]), [[`${prevMonth}-05`, '101', '김민수', 300000], [`${prevMonth}-20`, '201', '이영희', 200000]]);
  const none = await ask(page, { what: 'payments' });
  assert.deepEqual(none.r.data.filter((x) => x.date.slice(0, 7) !== TODAY.slice(0, 7)), []);
  const bad = await ask(page, { what: 'payments', ym: '2026-13' });
  assert.equal(bad.r.ok, false);
  await ctx.close();
});

test('조회 rooms / tenants: 현황 요약 (연락처 없음)', async () => {
  const { page, ctx } = await openApp();
  const rooms = (await ask(page, { what: 'rooms' })).r.data;
  assert.equal(rooms.length, 3);
  const r101 = rooms.find((x) => x.room === '101');
  assert.deepEqual({ s: r101.status, t: r101.tenant, rent: r101.rent, fee: r101.fee, dep: r101.deposit }, { s: 'occupied', t: '김민수', rent: 450000, fee: 50000, dep: 5000000 });
  assert.equal(r101.start, START); assert.equal(r101.payDay, Number(START.slice(8)));
  const r102 = rooms.find((x) => x.room === '102');
  assert.deepEqual(r102, { building: '행복빌라', room: '102', status: 'vacant' });
  const tenants = (await ask(page, { what: 'tenants' })).r.data;
  assert.deepEqual(tenants.map((x) => [x.name, x.room, x.status]), [['김민수', '101', 'active'], ['이영희', '201', 'active']]);
  await ctx.close();
});

test('조회 개인정보: 연락처·주민/보호자·계좌·메모는 어떤 결과에도 없다', async () => {
  const { page, ctx } = await openApp();
  await seedSensitive(page);
  for (const what of ['overview', 'income', 'unpaid', 'payments', 'rooms', 'tenants']) {
    const { r } = await ask(page, { what, ym: prevMonth });
    assert.equal(r.ok, true, what);
    for (const sct of SECRETS) assert.ok(!r.raw.includes(sct), `${what} 결과에 "${sct}" 이(가) 들어 있음`);
  }
  await ctx.close();
});

test('조회: 잘못된 조회·값은 ok:false 로 답하고, 같은 id 재전송은 무시한다', async () => {
  const { page, ctx } = await openApp();
  assert.equal((await ask(page, { what: 'secrets' })).r.ok, false);
  assert.equal((await ask(page, {})).r.ok, false);
  assert.equal((await ask(page, { what: 'income', year: 1999 })).r.ok, false);
  const c = cmd({ op: 'query', what: 'rooms' });
  await send(page, c);
  assert.ok(await page.getByText('비서에 전달했어요').isVisible(), '답한 뒤 화면에 안내가 뜬다');
  const n = await replies(page);
  await send(page, c); // 같은 id
  assert.equal(await replies(page), n, '재전송은 답하지 않음');
  await send(page, { ...cmd({ op: 'query', what: 'rooms' }), ts: Date.now() - 11 * 60 * 1000 });
  assert.equal(await replies(page), n, '만료된 요청은 답하지 않음');
  assert.equal(await sheets(page), 0, '만료된 요청은 안내창도 띄우지 않음');
  await ctx.close();
});

test('조회: 열려 있는 폼을 닫지 않고, 결과 크기는 제한된다', async () => {
  const { page, ctx } = await openApp();
  await send(page, cmd({ op: 'record_payment', room: '101', amount: 450000 }));
  assert.equal(await sheets(page), 1);
  await ask(page, { what: 'overview' });
  assert.equal(await sheets(page), 1, '조회가 작성 중이던 폼을 닫지 않음');
  await page.click('[data-f=cancel]');
  await page.evaluate(() => {
    const db = window.__rent.db;
    for (let i = 0; i < 400; i++) db.rooms.push({ id: 'z' + i, propId: 'p1', name: 'Z' + i, kind: '', notes: [] });
    window.__rent.db = db;
  });
  const { r } = await ask(page, { what: 'rooms' });
  assert.equal(r.ok, true);
  assert.equal(r.data.truncated, true);
  assert.equal(r.data.items.length, 150);
  assert.ok(r.raw.length < 40000);
  await ctx.close();
});

test('조회: 콜드 스타트(대기 중인 요청)에서도 답한다', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page = await ctx.newPage();
  await page.addInitScript((raw) => {
    let cmd = raw;
    window.Android = { takeCommand() { const r = cmd; cmd = ''; return r; }, replyAssistant(id, json) { (window.__replies = window.__replies || []).push({ id, json }); }, openUri() {}, share() {}, copy() {}, exit() {} };
  }, JSON.stringify(cmd({ op: 'query', what: 'overview' })));
  await page.goto(URL);
  const r = await lastReply(page);
  assert.equal(r.ok, true);
  assert.equal(r.what, 'overview');
  assert.equal(await sheets(page), 0);
  await ctx.close();
});

// ───────────────────────── 백그라운드 읽기용 스냅샷 ─────────────────────────
const snapshot = (page) => page.evaluate(() => { const o = window.__assistantSnapshot(); return { o, raw: JSON.stringify(o) }; });
const snaps = (page) => page.evaluate(() => (window.__snaps || []).map((j) => JSON.parse(j)));

test('스냅샷: 개인정보(연락처·주민/보호자·계좌·메모)는 어디에도 없다', async () => {
  const { page, errors, ctx } = await openApp();
  await seedSensitive(page);
  const { raw } = await snapshot(page);
  for (const sct of SECRETS) assert.ok(!raw.includes(sct), `스냅샷에 "${sct}" 이(가) 들어 있음`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('스냅샷: 각 값이 op:query 의 data 와 정확히 같다', async () => {
  const { page, ctx } = await openApp();
  await seedPayments(page);
  const { o } = await snapshot(page);
  assert.equal(o.v, 1);
  assert.equal(o.app, 'leaselog');
  assert.ok(Math.abs(o.ts - Date.now()) < 60_000);
  const year = Number(prevMonth.slice(0, 4));
  const cases = [
    ['overview', {}, o.data.overview],
    ['income', { year }, o.data.income[String(year)]],
    ['unpaid', {}, o.data.unpaid],
    ['payments', { ym: prevMonth }, o.data.payments[prevMonth]],
    ['rooms', {}, o.data.rooms],
    ['tenants', {}, o.data.tenants],
  ];
  for (const [what, extra, snapVal] of cases) {
    const { r } = await ask(page, { what, ...extra });
    assert.deepEqual(snapVal, r.data, `${what}: 스냅샷과 조회 결과가 달라요`);
  }
  assert.ok(o.data.payments[prevMonth].length > 0, '입금이 있는 달이 들어 있음');
  assert.ok(o.data.income[String(new Date().getFullYear())], '올해 수입 포함');
  assert.ok(o.data.payments[TODAY.slice(0, 7)] !== undefined, '이번 달 납부 내역 포함');
  await ctx.close();
});

test('스냅샷: 입금이 있는 연도는 최대 5개, 월은 최대 24개이고 크기 제한을 지킨다', async () => {
  const { page, ctx } = await openApp();
  await page.evaluate(() => {
    const db = window.__rent.db;
    for (let i = 0; i < 40; i++) {
      const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i * 3);
      const ym = d.toISOString().slice(0, 7);
      db.payments.push({ id: 'x' + i, contractId: 'c101', ym, paidOn: ym + '-05', amount: 100000 + i, memo: '' });
    }
    window.__rent.db = db;
  });
  const { o, raw } = await snapshot(page);
  assert.ok(Object.keys(o.data.income).length <= 5);
  assert.ok(Object.keys(o.data.payments).length <= 24);
  assert.ok(Buffer.byteLength(raw, 'utf8') <= 350000);
  await ctx.close();
});

test('스냅샷: 목록이 아주 커도 350KB 이하로 줄어든다', async () => {
  const { page, ctx } = await openApp();
  await page.evaluate(() => {
    const db = window.__rent.db;
    const pad = (n) => String(n).padStart(2, '0');
    for (let i = 0; i < 400; i++) {
      db.rooms.push({ id: 'rr' + i, propId: 'p1', name: '가나다라마바사아자차카타파하'.repeat(3) + i, kind: '', notes: [] });
    }
    for (let m = 0; m < 24; m++) {
      const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - m);
      const ym = d.getFullYear() + '-' + pad(d.getMonth() + 1);
      for (let k = 0; k < 150; k++) db.payments.push({ id: `b${m}-${k}`, contractId: k % 2 ? 'c101' : 'c201', ym, paidOn: ym + '-' + pad(1 + (k % 27)), amount: 123456, memo: '' });
    }
    window.__rent.db = db;
  });
  const { o, raw } = await snapshot(page);
  assert.ok(Buffer.byteLength(raw, 'utf8') <= 350000, 'bytes=' + Buffer.byteLength(raw, 'utf8'));
  assert.ok(Object.keys(o.data.payments).length >= 1);
  await ctx.close();
});

test('스냅샷: 시작 후 한 번, 저장할 때마다 1초 디바운스로 Android.saveSnapshot 을 호출한다', async () => {
  const { page, errors, ctx } = await openApp();
  await page.waitForFunction(() => (window.__snaps || []).length >= 1, null, { timeout: 5000 });
  const base = (await snaps(page)).length;
  // 짧은 시간에 여러 번 저장해도 한 번만
  await page.evaluate(() => { for (let i = 0; i < 5; i++) { const db = window.__rent.db; db.meta.lastBackup = 'x' + i; window.__rent.db = db; } });
  assert.equal((await snaps(page)).length, base, '디바운스 중에는 아직 호출하지 않음');
  await page.waitForFunction((b) => (window.__snaps || []).length > b, base, { timeout: 5000 });
  await page.waitForTimeout(1500);
  assert.equal((await snaps(page)).length, base + 1, '여러 번 저장해도 한 번만 호출');
  const last = (await snaps(page)).slice(-1)[0];
  assert.equal(last.app, 'leaselog');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('스냅샷: 화면이 다시 보일 때(visibilitychange)도 갱신한다', async () => {
  const { page, ctx } = await openApp();
  await page.waitForFunction(() => (window.__snaps || []).length >= 1, null, { timeout: 5000 });
  await page.waitForTimeout(1300);
  const base = (await snaps(page)).length;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction((b) => (window.__snaps || []).length > b, base, { timeout: 5000 });
  await ctx.close();
});

test('스냅샷: Android 브릿지(saveSnapshot)가 없어도 오류 없이 동작한다 (브라우저/구버전)', async () => {
  const { page, errors, ctx } = await openApp({ snap: false });
  await page.evaluate(() => { const db = window.__rent.db; db.meta.lastBackup = 'y'; window.__rent.db = db; });
  await page.waitForTimeout(1300);
  assert.equal(await page.evaluate(() => (window.__snaps || []).length), 0);
  assert.equal(await page.evaluate(() => typeof window.__assistantSnapshot().data.overview), 'object');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('스냅샷: 비서 조회(op:query)는 그대로 동작한다 (폴백 경로)', async () => {
  const { page, ctx } = await openApp();
  const { r } = await ask(page, { what: 'overview' });
  assert.equal(r.ok, true);
  assert.equal(await sheets(page), 0);
  await ctx.close();
});

/* ───────── 수리·하자 ───────── */
const repairRec = (over = {}) => ({
  id: 'x' + Math.random().toString(36).slice(2, 7), propId: 'p1', roomId: 'r101', title: '욕실 천장 누수', kind: '누수', urgent: false, status: 'req',
  reportedOn: TODAY, schedOn: '', doneOn: '', vendor: '비밀설비', vendorTel: '010-7777-6666', cost: 0, payer: 'none', memo: '비밀수리메모', ...over,
});
const seedRepairs = (page, list) => page.evaluate((list) => { const d = window.__rent.db; d.repairs = list; window.__rent.db = d; }, list);

test('수리: 비서 요청은 값이 채워진 등록 폼을 열고, 저장해야만 기록된다', async () => {
  const { page, errors, ctx } = await openApp();
  await send(page, cmd({ op: 'register_repair', room: '101호', title: '화장실 누수', kind: '누수', memo: '천장에서 물이 떨어져요', urgent: true }));
  assert.match(await title(page), /수리·하자 등록/);
  assert.equal(await page.inputValue('#f_title'), '화장실 누수');
  assert.equal(await page.inputValue('#f_kind'), '누수');
  assert.equal(await page.inputValue('#f_loc'), 'r:r101');
  assert.equal(await page.isChecked('#f_urgent'), true);
  assert.match(await page.locator('.sheet').innerText(), /비서가 전달한 요청/);
  assert.equal(((await db(page)).repairs || []).length, 0, '저장 전에는 기록되지 않아야 함');
  await page.click('[data-f=save]');
  const d = await db(page);
  assert.equal(d.repairs.length, 1);
  assert.deepEqual({ t: d.repairs[0].title, r: d.repairs[0].roomId, p: d.repairs[0].propId, s: d.repairs[0].status, u: d.repairs[0].urgent }, { t: '화장실 누수', r: 'r101', p: 'p1', s: 'req', u: true });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('수리: 건물 공용 등록, 제목 없음·없는 호실·건물 모호함은 안내만 한다', async () => {
  const { page, ctx } = await openApp({ twoBuildings: true });
  await send(page, cmd({ op: 'register_repair', building: '푸른빌라', title: '현관 공동등 고장' }));
  assert.equal(await page.inputValue('#f_loc'), 'p:p2');
  await page.click('[data-f=cancel]');
  for (const bad of [{ room: '101', building: '행복빌라' }, { title: '' , room: '101', building: '행복빌라' }, { title: '누수', room: '999', building: '행복빌라' }, { title: '누수' }, { title: '누수', building: '없는빌라' }]) {
    await send(page, cmd({ op: 'register_repair', ...bad }));
    assert.match(await title(page), /수리·하자를 등록할 수 없어요/);
    await page.click('.sheet [data-f]').catch(() => {});
    while (await sheets(page)) { await page.keyboard.press('Escape'); await page.evaluate(() => document.querySelectorAll('.sheet-bg').forEach((e) => e.remove())); }
  }
  assert.equal(((await db(page)).repairs || []).length, 0);
  await ctx.close();
});

test('수리: 화면에서 등록 → 일정 → 완료(비용) 흐름, 호실·홈·더보기에 반영', async () => {
  const { page, errors, ctx } = await openApp();
  await page.evaluate(() => window.__rent.acts.addRepair({ room: 'r101' }));
  await page.fill('#f_title', '보일러 점검');
  await page.selectOption('#f_kind', '보일러·난방');
  await page.click('[data-f=save]');
  let d = await db(page);
  assert.equal(d.repairs.length, 1);
  const id = d.repairs[0].id;
  // 호실 상세에 수리 카드
  await page.evaluate(() => window.__rent.acts.room({ id: 'r101' }));
  assert.match(await page.locator('main').innerText(), /수리·하자[\s\S]*보일러 점검/);
  // 홈에 처리 중 카드
  await page.evaluate(() => { document.querySelector('[data-act=back]').click(); });
  assert.match(await page.locator('main').innerText(), /처리 중인 수리·하자/);
  // 일정 잡기
  await page.evaluate((id) => window.__rent.acts.rstat({ id, s: 'sched' }), id);
  await page.fill('#f_schedOn', TODAY);
  await page.fill('#f_vendor', '한빛설비');
  await page.click('[data-f=save]');
  d = await db(page);
  assert.equal(d.repairs[0].status, 'sched'); assert.equal(d.repairs[0].vendor, '한빛설비');
  // 완료
  await page.evaluate((id) => window.__rent.acts.rstat({ id, s: 'done' }), id);
  await page.fill('#f_cost', '120000');
  await page.selectOption('#f_payer', 'owner');
  await page.click('[data-f=save]');
  d = await db(page);
  assert.deepEqual({ s: d.repairs[0].status, c: d.repairs[0].cost, p: d.repairs[0].payer, on: d.repairs[0].doneOn }, { s: 'done', c: 120000, p: 'owner', on: TODAY });
  // 완료되면 홈의 처리 중 카드는 사라진다
  await page.evaluate(() => { window.__rent.render(true); });
  assert.ok(!/처리 중인 수리·하자/.test(await page.locator('main').innerText()));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('수리: 삭제하면 기록과 첨부 사진 메타가 함께 지워진다', async () => {
  const { page, ctx } = await openApp();
  const r = repairRec();
  await seedRepairs(page, [r]);
  await page.evaluate((r) => { const d = window.__rent.db; d.files = [{ id: 'f1', ownerId: r.id, kind: '하자 사진', date: '2026-11-01' }, { id: 'f2', ownerId: 'other', kind: '계약서', date: '2026-11-01' }]; window.__rent.db = d; }, r);
  await page.evaluate((id) => window.__rent.acts.editRepair({ id }), r.id);
  await page.click('[data-f=del]');
  await page.click('.sheet [data-f=yes]');
  const d = await db(page);
  assert.equal(d.repairs.length, 0);
  assert.deepEqual(d.files.map((f) => f.id), ['f2'], '다른 첨부는 그대로');
  await ctx.close();
});

test('수리: 조회(op:query what=repairs) — 상태 필터, 정렬, 연락처·업체·메모 제외', async () => {
  const { page, ctx } = await openApp();
  await seedRepairs(page, [
    repairRec({ id: 'a', title: '급한 누수', urgent: true, reportedOn: addDaysStr(-3) }),
    repairRec({ id: 'b', title: '도배', kind: '도배·장판', roomId: '', status: 'done', doneOn: TODAY, cost: 80000, payer: 'owner' }),
    repairRec({ id: 'c', title: '창문 잠금', kind: '창호·문', status: 'sched', schedOn: TODAY }),
  ]);
  const all = (await ask(page, { what: 'repairs' })).r;
  assert.equal(all.ok, true);
  assert.deepEqual(all.data.map((x) => x.title), ['급한 누수', '창문 잠금', '도배'], '처리 중(긴급 먼저) → 완료');
  assert.equal(all.data[2].room, '(건물 공용)'); assert.equal(all.data[2].cost, 80000);
  const open = (await ask(page, { what: 'repairs', status: 'open' })).r.data;
  assert.deepEqual(open.map((x) => x.title), ['급한 누수', '창문 잠금']);
  assert.deepEqual((await ask(page, { what: 'repairs', status: 'done' })).r.data.map((x) => x.title), ['도배']);
  const bad = (await ask(page, { what: 'repairs', status: 'zzz' })).r;
  assert.equal(bad.ok, false);
  const raw = JSON.stringify(all);
  for (const sct of ['010-7777-6666', '01077776666', '비밀설비', '비밀수리메모']) assert.ok(!raw.includes(sct), `조회 결과에 "${sct}" 이(가) 들어 있음`);
  assert.equal((await ask(page, { what: 'overview' })).r.data.openRepairs, 2);
  await ctx.close();
});

test('수리: 스냅샷의 repairs 가 조회 결과와 같고 개인정보가 없다', async () => {
  const { page, ctx } = await openApp();
  await seedRepairs(page, [repairRec({ title: '누수' }), repairRec({ title: '벽지', status: 'done', doneOn: TODAY, cost: 50000, payer: 'tenant' })]);
  const { o, raw } = await snapshot(page);
  const { r } = await ask(page, { what: 'repairs' });
  assert.deepEqual(o.data.repairs, r.data);
  assert.equal(o.data.overview.openRepairs, 1);
  for (const sct of ['010-7777-6666', '비밀설비', '비밀수리메모']) assert.ok(!raw.includes(sct), `스냅샷에 "${sct}" 이(가) 들어 있음`);
  await ctx.close();
});

test('수리: 화면 열기(show repairs)는 처리 중 목록을 연다, 잘못된 상태는 안내', async () => {
  const { page, ctx } = await openApp();
  await seedRepairs(page, [repairRec({ title: '누수' }), repairRec({ title: '끝난 일', status: 'done', doneOn: TODAY })]);
  await send(page, cmd({ op: 'show', screen: 'repairs' }));
  assert.equal(await page.locator('header.top h1').innerText(), '수리·하자');
  const t = await page.locator('main').innerText();
  assert.match(t, /누수/); assert.ok(!/끝난 일/.test(t));
  await send(page, cmd({ op: 'show', screen: 'repairs', status: 'done' }));
  assert.match(await page.locator('main').innerText(), /끝난 일/);
  await send(page, cmd({ op: 'show', screen: 'repairs', status: 'nope' }));
  assert.match(await title(page), /화면을 열 수 없어요/);
  await ctx.close();
});

test('수리: 백업→복원 후에도 수리 기록이 유지되고, 예전 백업(repairs 없음)도 복원된다', async () => {
  const { page, ctx } = await openApp();
  await seedRepairs(page, [repairRec({ title: '누수' })]);
  const json = await page.evaluate(() => JSON.stringify({ app: 'rentapp', version: 1, data: window.__rent.db }));
  await page.evaluate(() => { const d = window.__rent.db; d.repairs = []; window.__rent.db = d; });
  await page.evaluate(() => { window.__rent.acts.backup({}); });
  await page.fill('#rest', json);
  await page.evaluate(() => window.__rent.acts.doRestore());
  await page.click('.sheet [data-f=yes]');
  assert.equal((await db(page)).repairs.length, 1);
  const old = JSON.parse(json); delete old.data.repairs;
  await page.evaluate(() => { window.__rent.acts.backup({}); });
  await page.fill('#rest', JSON.stringify(old));
  await page.evaluate(() => window.__rent.acts.doRestore());
  await page.click('.sheet [data-f=yes]');
  assert.deepEqual((await db(page)).repairs, []);
  await ctx.close();
});

function addDaysStr(n) { return ymd(addDays(n)); }

const replyList = (page) => page.evaluate(() => (window.__replies || []).map((r) => ({ id: r.id, ...JSON.parse(r.json) })));

test('자동 저장 납부: 폼 없이 바로 저장하고 결과를 비서로 돌려준다 (같은 입금 재요청은 중복 저장 안 함)', async () => {
  const { page, errors, ctx } = await openApp();
  const c = cmd({ op: 'record_payment', auto: true, room: '101호', paidOn: TODAY, amount: 450000, memo: '계좌이체' });
  await send(page, c);
  assert.equal(await sheets(page), 0, '폼이 열리면 안 됨');
  const d = await db(page);
  assert.equal(d.payments.length, 1);
  assert.deepEqual({ ym: d.payments[0].ym, amt: d.payments[0].amount, on: d.payments[0].paidOn }, { ym: START.slice(0, 7), amt: 450000, on: TODAY });
  const r = (await replyList(page))[0];
  assert.equal(r.id, c.id);
  assert.equal(r.ok, true);
  assert.equal(r.data.amount, 450000);
  assert.equal(r.data.duplicate, false);
  assert.ok(!/010-|resident|phone/i.test(JSON.stringify(r)), '개인정보 없음');
  // 다른 요청 id 로 같은 입금을 다시 보내도 중복 저장하지 않는다
  await send(page, cmd({ op: 'record_payment', auto: true, room: '101호', paidOn: TODAY, amount: 450000, period: START.slice(0, 7) }));
  assert.equal((await db(page)).payments.length, 1);
  assert.equal((await replyList(page))[1].data.duplicate, true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('자동 저장 납부: 잘못된 요청은 저장하지 않고 오류를 돌려준다', async () => {
  const { page, ctx } = await openApp();
  await send(page, cmd({ op: 'record_payment', auto: true, room: '999', amount: 1000 }));
  assert.equal((await db(page)).payments.length, 0);
  const r = (await replyList(page))[0];
  assert.equal(r.ok, false);
  assert.match(r.error, /999/);
  await ctx.close();
});

test('자동 저장 수리: 폼 없이 등록되고 같은 날 같은 제목은 중복 등록하지 않는다', async () => {
  const { page, errors, ctx } = await openApp();
  await send(page, cmd({ op: 'register_repair', auto: true, title: '보일러 고장', room: '201', kind: '보일러', urgent: true }));
  assert.equal(await sheets(page), 0);
  let d = await db(page);
  assert.equal(d.repairs.length, 1);
  assert.deepEqual({ t: d.repairs[0].title, room: d.repairs[0].roomId, st: d.repairs[0].status, u: d.repairs[0].urgent }, { t: '보일러 고장', room: 'r201', st: 'req', u: true });
  assert.equal((await replyList(page))[0].ok, true);
  await send(page, cmd({ op: 'register_repair', auto: true, title: '보일러 고장', room: '201' }));
  d = await db(page);
  assert.equal(d.repairs.length, 1);
  assert.equal((await replyList(page))[1].data.duplicate, true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('auto 없이 보내면 기존처럼 폼이 열리고 저장 전에는 기록되지 않는다', async () => {
  const { page, ctx } = await openApp();
  await send(page, cmd({ op: 'register_repair', title: '창문 파손', room: '101' }));
  assert.equal(await sheets(page), 1);
  assert.equal(((await db(page)).repairs || []).length, 0);
  assert.equal((await replyList(page)).length, 0);
  await ctx.close();
});

const relJson = (ver) => ({ tag_name: 'latest', assets: [{ name: `rent-manager-v${ver}.apk`, browser_download_url: `https://github.com/hwet-j/leaselog/releases/download/latest/rent-manager-v${ver}.apk` }] });

async function openMore(release) {
  const { page, errors, ctx } = await openApp();
  await page.route('https://api.github.com/**', (route) => release === 'fail' ? route.fulfill({ status: 500, body: '{}' }) : route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(relJson(release)) }));
  await page.evaluate(() => { window.__opened = []; window.Android.openUri = (u) => window.__opened.push(u); });
  await page.click('[data-act=tab][data-t=more]');
  return { page, errors, ctx };
}

test('버전 비교와 릴리스 파싱 (순수 함수)', async () => {
  const { page, ctx } = await openApp();
  const r = await page.evaluate(() => ({ a: window.__rent.cmpVer('1.13.0', '1.12.9'), b: window.__rent.cmpVer('1.12.0', '1.12.0'), c: window.__rent.cmpVer('1.9.0', '1.10.0'),
    ok: window.__rent.parseLatest({ assets: [{ name: 'rent-manager-v1.14.0.apk', browser_download_url: 'https://github.com/x/y.apk' }] }),
    bad: window.__rent.parseLatest({ assets: [{ name: 'rent-manager-v1.14.0.apk', browser_download_url: 'http://evil/y.apk' }, { name: 'other.apk', browser_download_url: 'https://github.com/o.apk' }] }) }));
  assert.equal(r.a, 1); assert.equal(r.b, 0); assert.equal(r.c, -1);
  assert.deepEqual(r.ok, { ver: '1.14.0', url: 'https://github.com/x/y.apk' });
  assert.equal(r.bad, null);
  await ctx.close();
});

test('더보기: 새 버전 확인 → 새 버전이면 안내하고 받기 버튼이 그 APK 주소를 연다', async () => {
  const { page, errors, ctx } = await openMore('9.0.0');
  assert.match(await page.evaluate(() => document.body.innerText), /아직 확인하지 않았어요/);
  await page.click('[data-act=checkUpdate]');
  await page.waitForFunction(() => /새 버전이 있어요 · v9\.0\.0/.test(document.body.innerText));
  await page.click('[data-act=updateApp]');
  assert.deepEqual(await page.evaluate(() => window.__opened), ['https://github.com/hwet-j/leaselog/releases/download/latest/rent-manager-v9.0.0.apk']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('더보기: 같은 버전이면 최신, 실패하면 안내, 확인 전 받기는 릴리스 페이지', async () => {
  let t = await openMore('1.13.0');
  await t.page.click('[data-act=checkUpdate]');
  await t.page.waitForFunction(() => /최신 버전이에요/.test(document.body.innerText));
  await t.ctx.close();
  t = await openMore('fail');
  await t.page.click('[data-act=checkUpdate]');
  await t.page.waitForFunction(() => /확인하지 못했어요/.test(document.body.innerText));
  await t.ctx.close();
  t = await openMore('9.0.0');
  await t.page.click('[data-act=updateApp]');
  assert.deepEqual(await t.page.evaluate(() => window.__opened), ['https://github.com/hwet-j/leaselog/releases/tag/latest']);
  await t.ctx.close();
});

test('백그라운드 입력(bg+auto): 저장·회신 뒤 스스로 닫고, 일반 auto 는 닫지 않는다', async () => {
  const { page, errors, ctx } = await openApp();
  await send(page, cmd({ op: 'record_payment', auto: true, room: '101호', paidOn: TODAY, amount: 450000 }));
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.__exited || 0), 0, 'bg 가 아니면 닫지 않음');
  await send(page, cmd({ op: 'record_payment', auto: true, bg: true, room: '101호', paidOn: TODAY, amount: 300000 }));
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => window.__exited || 0), 1, 'bg 면 회신 직후 닫음');
  assert.equal((await db(page)).payments.length, 2);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('다른 화면이 같은 저장소에 쓰면(비서 백그라운드 입력) 다시 보일 때 새 데이터를 읽는다', async () => {
  const { page, errors, ctx } = await openApp();
  await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('rentapp.v1'));
    d.payments.push({ id: 'ext1', contractId: d.contracts[0].id, ym: d.contracts[0].start.slice(0, 7), paidOn: d.contracts[0].start, amount: 111, memo: '' });
    localStorage.setItem('rentapp.v1', JSON.stringify(d));
    window.dispatchEvent(new Event('focus'));
  });
  assert.ok((await db(page)).payments.some((p) => p.id === 'ext1'));
  assert.deepEqual(errors, []);
  await ctx.close();
});
