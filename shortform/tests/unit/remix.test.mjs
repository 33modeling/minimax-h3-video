import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlights, transcript, hooks, compose, lengthOf, srt, slice, makePlan } from '../../src/remix/core.js';
import {
  focusTrack,
  cropPoints,
  parseBoard,
  compareScene,
  expectations,
  torsoColor,
} from '../../src/remix/vision.js';

const cues = [
  { start: 0, end: 3, text: '왜 그럴까요?' },
  { start: 4, end: 10, text: '여기부터' },
  { start: 11, end: 15, text: '결과' },
];
test('rank dialogue and cuts for three lengths without overrunning short videos', () => {
  const picks = highlights(88, cues, [4, 8, 12, 45]);
  assert.deepEqual([...new Set(picks.map((c) => c.end - c.start))], [15, 30, 60]);
  assert.equal(picks[0].start, 0);
  assert.match(picks[0].reason, /전환 3회/);
  assert.ok(picks.every((c) => c.end <= 88 && c.start >= 0));
  assert.equal(highlights(8, [], [])[0].end, 8);
});
test('trim overlaps and keep silence, then move and delete aligned ranges', () => {
  const rows = transcript([...cues, { start: 9, end: 11, text: '겹침' }], 1, 15);
  assert.deepEqual(
    rows.map((r) => [r.start, r.end]),
    [
      [1, 3],
      [3, 4],
      [4, 10],
      [10, 11],
      [11, 15],
    ],
  );
  const edit = [rows[4], rows[0], rows[2]];
  const plan = makePlan(edit, { width: 800, height: 600, hasAudio: true });
  assert.deepEqual(
    plan.audio.map((a) => [a.src, a.t0, a.t1]),
    [
      [11, 0, 4],
      [1, 4, 6],
      [4, 6, 12],
    ],
  );
  assert.match(srt(edit), /00:00:04,000 --> 00:00:06,000\n왜/);
  assert.equal(makePlan(rows, { width: 1, height: 1 }).segments.length, 1);
});
test('only first three seconds change even when a hook crosses cuts', () => {
  const rows = transcript(cues, 0, 15).reverse();
  assert.equal(hooks(rows).length, 3);
  for (const v of hooks(rows)) {
    const edited = compose(rows, v);
    assert.equal(lengthOf(edited), 15);
    assert.deepEqual(slice(edited, 3, 15), slice(rows, 3, 15));
    assert.equal(edited[0].start, slice(rows, v.t, v.t + 3)[0].start);
  }
  assert.deepEqual(hooks([{ start: 0, end: 2 }]), []);
});
test('speaker motion alone during silence cannot trigger a split, turn-taking can', () => {
  const samples = [
    [0, 0],
    [0.08, 0],
    [0, 0.1],
  ].map(([a, b], i) => ({
    time: i / 5,
    voice: true,
    faces: [
      { x: 0.15, mouth: a },
      { x: 0.8, mouth: b },
    ],
  }));
  const track = focusTrack(samples);
  assert.deepEqual(cropPoints(track, 0.2, 'auto'), [0.15]);
  assert.deepEqual(cropPoints(track, 0.4, 'auto'), [0.15, 0.8]);
  assert.equal(focusTrack(samples.map((f) => ({ ...f, voice: false }))).at(-1).split, null);
  assert.deepEqual(cropPoints(track, 3, 'auto'), [0.5]);
  assert.deepEqual(cropPoints([], 1, 'split'), [0.25, 0.75]);
});
test('review H3 scenes for missing props, changed torso color, reversed motion and unknowns', () => {
  const [first, next] = parseBoard({
    board: {
      scenes: [{ duration: 5, videoPrompt: '파란 코트를 입고 우산을 들고 오른쪽으로 걷는다.' }, { duration: 4 }],
    },
  });
  assert.equal(next.start, 5);
  assert.equal(expectations(first).color, 'blue');
  const frames = [0.7, 0.5, 0.25].map((x) => ({ x, color: torsoColor([200, 20, 20]), objects: ['cup'] }));
  assert.deepEqual(compareScene(first, frames).notes, [
    '우산 미검출',
    '상의 색상 확인 · 파랑 → 빨강',
    '이동 방향 반대 · 화면 왼쪽으로 이동',
  ]);
  assert.match(compareScene(next, frames, 'blue').notes[0], /상의/);
  assert.match(compareScene(first, []).notes[0], /판정 보류/);
  assert.throws(() => parseBoard([{ start: 1, end: 0 }]));
});
