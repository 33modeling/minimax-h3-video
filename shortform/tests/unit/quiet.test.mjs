import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EnvelopeMeter, soundRegions, silentSpans, cutRows, savedSeconds } from '../../src/remix/quiet.js';
import { captions, lengthOf, srt, transcript } from '../../src/remix/core.js';

const rate = 8000;
/** [길이(초), 크기]를 이어 붙인 소리의 크기 목록 */
const envelope = (parts) => {
  const meter = new EnvelopeMeter(rate);
  for (const [seconds, level] of parts) {
    const data = new Float32Array(Math.round(seconds * rate));
    for (let i = 0; i < data.length; i++) data[i] = level * Math.sin((2 * Math.PI * 220 * i) / rate);
    meter.push([data]);
  }
  return meter.out;
};
const near = (a, b, d = 0.11) => assert.ok(Math.abs(a - b) <= d, `${a} ≈ ${b}`);

test('소리가 있는 구간의 시작과 끝을 0.1초 안쪽으로 찾는다', () => {
  const regions = soundRegions(envelope([[1, 0], [2, 0.3], [1.5, 0.001], [1, 0.2], [1, 0]]));
  assert.equal(regions.length, 2);
  near(regions[0][0], 1);
  near(regions[0][1], 3);
  near(regions[1][0], 4.5);
  near(regions[1][1], 5.5);
});
test('기준을 낮추면 작은 소리도 말로 남긴다', () => {
  const env = envelope([[1, 0.3], [1, 0.008], [1, 0.3]]);
  assert.equal(soundRegions(env, -40).length, 2);
  assert.equal(soundRegions(env, -50).length, 1);
});
test('소리가 늦게 시작하는 영상은 빈 시간을 채워 시각을 맞춘다', () => {
  const meter = new EnvelopeMeter(rate);
  meter.padTo(2);
  meter.push([new Float32Array(rate).fill(0.2)]);
  near(soundRegions(meter.out)[0][0], 2);
});
test('말 앞뒤 여유를 남기고, 영상의 처음과 끝은 끝까지 뺀다', () => {
  const spans = silentSpans([[1, 2], [4, 5]], [{ start: 0, end: 7 }], { minSilence: 0.5, padding: 0.2 });
  assert.deepEqual(spans, [{ from: 0, to: 0.8 }, { from: 2.2, to: 3.8 }, { from: 5.2, to: 7 }]);
  assert.equal(silentSpans([[1, 2], [2.4, 5]], [{ start: 1, end: 5 }], { minSilence: 0.5, padding: 0 }).length, 0);
});
test('고른 구간 밖은 건드리지 않는다', () => {
  const spans = silentSpans([[1, 2]], [{ start: 1.5, end: 3 }, { start: 8, end: 8.3 }], { minSilence: 0.5, padding: 0.1 });
  assert.deepEqual(spans, [{ from: 2.1, to: 3 }]);
});
test('빼고 나면 길이가 정확히 줄고 자막은 하나로 이어진다', () => {
  const rows = transcript([{ start: 1, end: 5, text: '한 문장' }], 0, 6);
  const spans = [{ from: 0, to: 0.8 }, { from: 2, to: 3 }, { from: 5.2, to: 6 }];
  const next = cutRows(rows, spans);
  assert.ok(Math.abs(lengthOf(rows) - savedSeconds(rows, spans) - lengthOf(next)) < 1e-6);
  assert.deepEqual(captions(next), [{ start: 0.2, end: 3.2, text: '한 문장' }]);
  assert.equal(srt(next).match(/-->/g).length, 1);
});
test('나뉜 토막의 순서를 바꾸면 자막도 따로 나온다', () => {
  const [a, b] = cutRows([{ start: 0, end: 4, text: '말' }], [{ from: 1, to: 2 }]);
  assert.equal(captions([b, { start: 9, end: 10, text: '' }, a]).length, 2);
});
test('겹치지 않는 줄은 그대로 두고 통째로 조용한 줄은 없앤다', () => {
  const rows = [{ start: 0, end: 1, text: '가' }, { start: 1, end: 3, text: '' }, { start: 3, end: 4, text: '나' }];
  assert.deepEqual(cutRows(rows, [{ from: 1, to: 3 }]), [rows[0], rows[2]]);
  assert.deepEqual(cutRows(rows, []), rows);
});
