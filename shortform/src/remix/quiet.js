// 말 없는 구간 찾기. 소리 크기 재기와 구간 계산은 FableCut(https://github.com/ronak-create/FableCut, MIT)의
// ducking.js·silence.js를 이 편집기의 원본 시간 구간에 맞게 옮긴 것이다. 고지문은 THIRD_PARTY_NOTICES.md에 있다.
import { AudioBufferSink } from 'mediabunny';

const HOP = 0.05; // 소리 크기를 재는 간격(초)
const WIN = 0.1; // 한 번에 재는 길이(초)
const MIN_SOUND = 0.08; // 이보다 짧은 소리는 잡음으로 본다
const MIN_CUT = 0.05;
const ms = (t) => Math.round(t * 1000) / 1000;
export const LEVELS = { '-50': '아주 작은 소리도 남기기', '-40': '보통', '-30': '주변 소리가 있는 녹음' };
export const QUIET_DEFAULTS = { threshold: -40, minSilence: 0.5, padding: 0.15 };

/** 여러 채널의 소리 크기(RMS)를 흘려 받으며 HOP마다 한 값씩 남긴다. */
export class EnvelopeMeter {
  constructor(sampleRate) {
    this.rate = sampleRate;
    this.hopN = Math.max(1, Math.round(HOP * sampleRate));
    this.winN = Math.max(this.hopN, Math.round(WIN * sampleRate));
    this.ring = new Float64Array(this.winN);
    this.idx = 0;
    this.sum = 0;
    this.n = 0;
    this.out = [];
  }
  add(power) {
    this.sum += power - this.ring[this.idx];
    this.ring[this.idx] = power;
    this.idx = (this.idx + 1) % this.winN;
    if (++this.n % this.hopN === 0) this.out.push(Math.sqrt(Math.max(0, this.sum) / Math.min(this.n, this.winN)));
  }
  push(channels) {
    const length = channels[0]?.length || 0;
    for (let i = 0; i < length; i++) {
      let power = 0;
      for (const data of channels) power += data[i] * data[i];
      this.add(power);
    }
  }
  /** 소리가 비어 있는 시간은 0으로 채워 시각이 밀리지 않게 한다. */
  padTo(seconds) {
    const target = Math.round(seconds * this.rate);
    while (this.n < target) this.add(0);
  }
}

/** 기준보다 큰 소리가 이어지는 구간 [시작, 끝] 목록(원본 초). */
export function soundRegions(envelope, threshold = QUIET_DEFAULTS.threshold) {
  const limit = 10 ** (threshold / 20);
  const out = [];
  let from = -1;
  for (let i = 0; i <= envelope.length; i++) {
    const on = i < envelope.length && envelope[i] >= limit;
    if (on && from < 0) from = i;
    if (!on && from >= 0) {
      const start = Math.max(0, (from + 1) * HOP - WIN),
        end = i * HOP;
      if (end - start >= MIN_SOUND) out.push([start, end]);
      from = -1;
    }
  }
  return out;
}

const union = (list) => {
  const out = [];
  for (const [s, e] of list.filter((r) => r[1] > r[0]).sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && s <= last[1] + 1e-6) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
};

/** 편집본에 쓰인 원본 구간 안에서 뺄 수 있는 조용한 곳. 말 앞뒤에는 padding만큼 남긴다. */
export function silentSpans(sound, rows, { minSilence = 0.5, padding = 0.15 } = {}) {
  const regions = union(sound),
    out = [];
  for (const [rs, re] of union(rows.map((r) => [r.start, r.end]))) {
    let t = rs;
    const gaps = [];
    for (const [s, e] of regions) {
      if (e <= rs || s >= re) continue;
      if (s > t) gaps.push([t, s]);
      t = Math.max(t, e);
    }
    if (t < re) gaps.push([t, re]);
    for (const [a, b] of gaps) {
      if (b - a < minSilence - 1e-9) continue;
      const from = ms(a > rs + 1e-6 ? a + padding : a),
        to = ms(b < re - 1e-6 ? b - padding : b);
      if (to - from > MIN_CUT) out.push({ from, to });
    }
  }
  return out;
}

/** 대본 줄에서 조용한 곳을 뺀다. 한 줄이 여러 토막이 되면 자막은 이어서 보이도록 cont로 표시한다. */
export function cutRows(rows, spans) {
  return rows.flatMap((row) => {
    let pieces = [[row.start, row.end]];
    for (const { from, to } of spans)
      pieces = pieces.flatMap(([a, b]) =>
        to <= a || from >= b ? [[a, b]] : [[a, Math.min(b, from)], [Math.max(a, to), b]],
      );
    return pieces
      .filter(([a, b]) => b - a > 0.04)
      .map(([start, end], i) => ({ ...row, start: ms(start), end: ms(end), ...(i ? { cont: true } : {}) }));
  });
}
export const savedSeconds = (rows, spans) =>
  rows.reduce(
    (sum, r) => sum + spans.reduce((n, s) => n + Math.max(0, Math.min(r.end, s.to) - Math.max(r.start, s.from)), 0),
    0,
  );

/** 원본 전체의 소리 크기를 잰다. 메모리에 소리를 모두 올리지 않는다. */
export async function measure(media, signal, status) {
  if (!media.audio || !(await media.audio.canDecode())) throw Error('이 영상에서 읽을 수 있는 소리가 없습니다.');
  let meter = null,
    shown = -1;
  for await (const { buffer, timestamp } of new AudioBufferSink(media.audio).buffers()) {
    signal.throwIfAborted();
    meter ||= new EnvelopeMeter(buffer.sampleRate);
    meter.padTo(timestamp);
    meter.push(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)));
    const percent = Math.min(99, Math.floor((timestamp / media.info.duration) * 100));
    if (percent !== shown) status(`소리 크기를 재고 있습니다. ${(shown = percent)}%`);
  }
  if (!meter) throw Error('이 영상에서 읽을 수 있는 소리가 없습니다.');
  meter.padTo(media.info.duration);
  return Float32Array.from(meter.out);
}
