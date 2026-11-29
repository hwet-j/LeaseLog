import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const root = new URL('..', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');

test('화면에 보이는 앱 버전(index.html APP_VERSION)이 apktool.yml 의 versionName 과 같다', () => {
  const html = read('assets/index.html');
  const yml = read('apktool.yml');
  const shown = /var APP_VERSION = '([^']+)'/.exec(html)?.[1];
  const real = /versionName:\s*([^\s]+)/.exec(yml)?.[1];
  assert.ok(shown && real, '버전 문자열을 찾지 못했어요');
  assert.equal(shown, real);
  assert.ok(!/월세 관리 v1\.6/.test(html), '예전 버전 문구가 남아 있어요');
});
