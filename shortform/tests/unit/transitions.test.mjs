// 장면 전환: 효과 목록·명세·전환 위치. 실제 그림은 tests/e2e/transitions.mjs 가 만든 영상에서 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSpec, normalizeSpec, schema } from '../../src/core/spec.js';
import { planTimeline } from '../../src/core/plan.js';
import { prepareSegments, srcTime } from '../../src/render/draw.js';
import { makePlan } from '../../src/remix/core.js';
import { TRANSITIONS } from '../../src/render/transitions-data.js';

const info = (duration) => ({ duration, width: 1280, height: 720, hasAudio: false });
const clip = (path, duration, start = 0, end = null) => ({ media: { path, start, end }, info: info(duration) });
const make = (spec, base, clips) => planTimeline(normalizeSpec({ sources: clips.map((c) => c.media), ...spec }), { base, clips, bgm: null });

test('효과 목록과 명세의 선택지가 같고 모두 MIT 원본에서 왔다', () => {
  assert.deepEqual(schema.properties.transition.enum, ['cut', ...TRANSITIONS.map((x) => x.id)]);
  assert.equal(new Set(TRANSITIONS.map((x) => x.name)).size, TRANSITIONS.length);
  for (const x of TRANSITIONS) {
    assert.match(x.code, /License: MIT/, x.id);
    assert.match(x.code, /vec4 transition\s*\(/, x.id);
    assert.doesNotMatch(x.code, /^\s*uniform /m, x.id);
  }
});

test('없는 전환과 범위를 벗어난 길이는 오류', () => {
  assert.equal(checkSpec({ sources: ['a.mp4'], transition: 'cube', transition_seconds: 0.5 }).errors.length, 0);
  assert.match(checkSpec({ sources: ['a.mp4'], transition: 'nope' }).errors[0], /중 하나여야/);
  assert.match(checkSpec({ sources: ['a.mp4'], transition_seconds: 9 }).errors[0], /2 이하여야/);
});

test('고르지 않으면 전과 같다', () => {
  const plan = make({}, null, [clip('a.mp4', 2), clip('b.mp4', 2)]);
  assert.equal(plan.transition, null);
  const segs = prepareSegments(plan);
  assert.deepEqual(segs.map((s) => [s.k0 + 0, s.k1]), [[0, 60], [60, 120]]);
  assert.equal(segs.joins.length, 0);
});

test('몽타주: 컷 앞뒤로 반씩, 영상 길이는 그대로', () => {
  const plan = make({ transition: 'cube', transition_seconds: 1 }, null, [clip('a.mp4', 9, 1, 3), clip('b.mp4', 2)]);
  assert.equal(plan.duration, 4);
  const segs = prepareSegments(plan);
  assert.deepEqual(segs.joins.map((j) => [j.a.index, j.b.index, j.k0, j.k1]), [[0, 1, 45, 75]]);
  // 잘라 낸 부분(3초 뒤, 0초 앞)은 보이지 않고 멈춘 화면이 나온다
  assert.ok(srcTime(segs[0], 74, 30) < 3 && srcTime(segs[0], 74, 30) > 2.9);
  assert.equal(srcTime(segs[1], 45, 30), 0);
  assert.equal(srcTime(segs[1], 75, 30), 0.5);
  assert.equal(prepareSegments(plan, { joins: false }).joins.length, 0);
});

test('프레임 사이에 걸친 컷에서도 컷 직전 화면이 되풀이되지 않는다', () => {
  // 말 없는 구간을 빼면 컷이 프레임 경계에 딱 맞지 않는다
  const plan = makePlan([{ start: 0.95, end: 3.367 }, { start: 4.733, end: 6.7 }, { start: 7.417, end: 9 }], { width: 360, height: 640, hasAudio: false });
  for (const s of prepareSegments(plan))
    for (let k = s.k0 + 1; k < s.k1; k++) {
      const step = srcTime(s, k, plan.fps) - srcTime(s, k - 1, plan.fps);
      assert.ok(Math.abs(step - 1 / plan.fps) < 1e-9, `${k}번째 프레임이 ${step.toFixed(4)}초만 나아감`);
      assert.ok(srcTime(s, k, plan.fps) < s.src + s.t1 - s.t0);
    }
});

test('짧은 클립에서는 전환끼리 겹치지 않는다', () => {
  const plan = make({ transition: 'fade', transition_seconds: 2 }, null, [clip('a.mp4', 2), clip('b.mp4', 0.4), clip('c.mp4', 2)]);
  const { joins } = prepareSegments(plan);
  assert.equal(joins.length, 2);
  assert.ok(joins[0].k1 <= joins[1].k0);
});

test('컷어웨이는 들어갈 때와 나올 때, 분할과 작은 창은 클립끼리만', () => {
  const base = clip('base.mp4', 10);
  const cut = prepareSegments(make({ base: 'base.mp4', template: 'cutaway', transition: 'wipe' }, base, [clip('a.mp4', 2), clip('b.mp4', 2)]));
  assert.deepEqual(cut.joins.map((j) => [j.a.kind, j.b.kind]), [['base', 'clip'], ['clip', 'base'], ['base', 'clip'], ['clip', 'base']]);
  for (const template of ['split', 'pip']) {
    const { joins } = prepareSegments(make({ base: 'base.mp4', template, transition: 'wipe' }, base, [clip('a.mp4', 4), clip('b.mp4', 4)]));
    assert.deepEqual(joins.map((j) => [j.a.kind, j.b.kind]), [['clip', 'clip'], ['clip', 'clip']], template);
  }
});
