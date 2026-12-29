export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const lengthOf = (rows) => rows.reduce((sum, r) => sum + r.end - r.start, 0);
const ms = (t) => Math.round(1000 * t) / 1000;
export function clock(t, full = false) {
  const ticks = Math.round(t * 1000);
  const digits = [Math.floor(ticks / 3600000), Math.floor(ticks / 60000) % 60, Math.floor(ticks / 1000) % 60].map(
    (i) => String(i).padStart(2, '0'),
  );
  if (!full && digits[0] === '00') digits.shift();
  return digits.join(':') + (full ? ',' + String(ticks % 1000).padStart(3, '0') : '');
}

// Retain the pauses as actual editable source ranges. Never duplicate overlapping audio.
export function transcript(cues, from, to) {
  const rows = [];
  let cursor = from;
  for (const cue of [...cues].sort((a, b) => a.start - b.start)) {
    const start = Math.max(cursor, Number(cue.start)),
      end = Math.min(to, Number(cue.end));
    if (!(end > start)) continue;
    if (start > cursor) rows.push({ start: cursor, end: start, text: '' });
    rows.push({ start, end, text: String(cue.text || '') });
    cursor = end;
  }
  if (cursor < to) rows.push({ start: cursor, end: to, text: '' });
  return rows;
}

export function slice(rows, a, b) {
  let t = 0;
  return rows.flatMap((r) => {
    const p = t;
    t += r.end - r.start;
    const start = ms(r.start + Math.max(0, a - p)),
      end = ms(r.end - Math.max(0, t - b));
    return end > start ? [{ ...r, start, end }] : [];
  });
}

export function captions(rows) {
  let t = 0;
  const out = [];
  for (const r of rows) {
    const start = t;
    t = ms(t + r.end - r.start);
    const text = r.text.trim(),
      prev = out.at(-1);
    // 조용한 곳을 빼서 나뉜 한 줄은 자막 하나로 이어 보인다.
    if (r.cont && prev && prev.text === text && prev.end === start) prev.end = t;
    else if (text) out.push({ start, end: t, text });
  }
  return out;
}
export function srt(rows) {
  return captions(rows)
    .map((c, i) => `${i + 1}\n${clock(c.start, true)} --> ${clock(c.end, true)}\n${c.text}\n`)
    .join('\n');
}

export function highlights(duration, cues, cuts) {
  const results = [];
  const lengths = [15, 30, 60].filter((t) => t <= duration);
  for (const len of lengths.length ? lengths : [duration]) {
    const anchors = [0, duration - len, ...cuts, ...cues.flatMap((c) => [c.start, c.end - len])];
    for (let t = len / 2; t < duration - len; t += len / 2) anchors.push(t);
    const starts = [...new Set(anchors.map((t) => ms(clamp(t, 0, duration - len))))].sort((a, b) => a - b);
    const sorted = [...cues].sort((a, b) => a.start - b.start);
    const candidates = [];
    let first = 0,
      change = 0;
    for (const start of starts) {
      const end = ms(start + len);
      while (first < sorted.length && sorted[first].end <= start) first++;
      while (change < cuts.length && cuts[change] < start) change++;
      const lines = [];
      for (let i = first; i < sorted.length && sorted[i].start < end; i++) lines.push(sorted[i]);
      let n = 0;
      while (cuts[change + n] < end) n++;
      const whole = lines.filter((c) => c.start >= start && c.end <= end);
      const hook = /[?？!！]|왜 |결국|비결|결과|반전|어떻게|\b(why|how|secret)\b/i.test(whole[0]?.text || '');
      const score =
        Number(hook) * 3 +
        Math.min(4, n) +
        Math.min(5, whole.length) -
        (lines.length - whole.length) * 4 +
        Number(Math.abs(cuts[change] - start) < 0.4);
      const reasons = [
        hook ? '질문·강조로 시작' : '',
        lines.length ? `완전한 문장 ${whole.length}개` : '',
        n ? `장면 전환 ${n}회` : '',
        lines.length > whole.length ? '경계에서 대사 잘림' : '',
      ].filter(Boolean);
      candidates.push({
        start,
        end,
        score,
        reason: reasons.join(' · ') || '길이 기준',
        title: whole[0]?.text || lines[0]?.text || '',
      });
    }
    const picks = [];
    for (const c of candidates.sort((a, b) => b.score - a.score)) {
      if (picks.every((p) => Math.abs(p.start - c.start) >= len * 0.65)) picks.push(c);
      if (picks.length === 3) break;
    }
    results.push(...picks);
  }
  return results;
}

// Every version shares exactly the same timeline from second 3 onwards.
export function hooks(rows) {
  const duration = lengthOf(rows);
  if (duration < 3 - 1e-6) return [];
  const max = Math.max(0, duration - 3);
  const lines = captions(rows);
  const strong = lines.find((c) => c.start >= Math.min(max / 3, 3) && c.start < max && /[?？!！]/.test(c.text));
  return [0, strong?.start ?? max / 2, max].map((t, i) => {
    const head = slice(rows, t, t + 3);
    const text = head.find((r) => r.text)?.text;
    return {
      t: ms(t),
      title: ['처음부터', '잠깐, 여기서', '결과 먼저'][i] + (text ? ' · ' + text.slice(0, 26) : ''),
    };
  });
}
export function compose(rows, hook) {
  if (!hook) return rows;
  if (hook.t < 0 || hook.t + 3 > lengthOf(rows) + 0.001) throw Error('도입부 구간을 확인하세요.');
  return [...slice(rows, hook.t, hook.t + 3), ...slice(rows, 3, Infinity)];
}

export function makePlan(rows, info, paint, width = 720) {
  const height = (width * 16) / 9;
  const segments = [];
  let t = 0;
  for (const r of rows) {
    const t0 = t;
    t = ms(t0 + r.end - r.start);
    const prev = segments.at(-1);
    if (prev && Math.abs(prev.src + t0 - prev.t0 - r.start) < 0.0001) prev.t1 = t;
    else
      segments.push({
        t0,
        t1: t,
        src: r.start,
        z: 0,
        srcW: info.width,
        srcH: info.height,
        rect: { x: 0, y: 0, w: width, h: height },
        cover: { sw: info.width, sh: info.height },
        contain: { w: width },
      });
  }
  return {
    segments,
    duration: t,
    width,
    height,
    fps: 24,
    quality: { bitrate: width === 720 ? 4500000 : 650000 },
    paint,
    audio: info.hasAudio ? segments.map(({ t0, t1, src }) => ({ t0, t1, src, gain: 1, loop: false })) : [],
  };
}
