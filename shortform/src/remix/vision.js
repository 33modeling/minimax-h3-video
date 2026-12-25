import { clamp } from './core.js';

const props = {
  bottle: '물병|유리병|bottle',
  cup: '찻잔|머그|커피잔|컵|cup',
  umbrella: '우산|umbrella',
  book: '책|book',
  chair: '의자|chair',
  backpack: '배낭|백팩|backpack',
  handbag: '핸드백|handbag',
  laptop: '노트북|laptop',
  'cell phone': '휴대폰|스마트폰|휴대전화|cell phone|smartphone',
  bicycle: '자전거|bicycle',
  car: '자동차|승용차|car',
  suitcase: '캐리어|여행 가방|suitcase',
  clock: '시계|clock',
  dog: '강아지|반려견|dog',
  cat: '고양이|cat',
  ball: '공|ball',
  apple: '사과|apple',
  banana: '바나나|banana',
  scissors: '가위|scissors',
  vase: '꽃병|vase',
};
const colors = {
  red: '빨간|붉은|빨강|빨갛|red',
  blue: '파란|파랑|남색|푸른|navy|blue',
  black: '검정|검은|검다|black',
  white: '흰|하얀|하양|흰색|white',
  green: '녹색|초록|green',
  yellow: '노란|노랑|yellow',
};
const names = { red: '빨강', blue: '파랑', green: '초록', yellow: '노랑', black: '검정', white: '흰색' };
function mentions(text, words) {
  return words
    .split('|')
    .some((w) => (/^[a-z]/.test(w) ? new RegExp('\\b' + w + '\\b', 'i').test(text) : text.includes(w)));
}
export function parseBoard(input) {
  const rows = input?.board?.scenes ?? input?.scenes ?? input?.shots ?? input;
  if (!Array.isArray(rows) || !rows.length) throw Error('콘티의 scenes 또는 shots 배열을 확인하세요.');
  let cursor = 0;
  return rows.map((s, i) => {
    const start = Number(s.start ?? cursor),
      end = Number(s.end ?? start + Number(s.duration));
    if (!(Number.isFinite(end) && start >= 0 && end > start))
      throw Error(`${i + 1}장면의 시작 시각과 길이를 초 단위로 입력하세요.`);
    cursor = end;
    return {
      start,
      end,
      prompt: [s.visual, s.videoPrompt || s.prompt || s.description, s.action].filter(Boolean).join(' '),
      props: Array.isArray(s.props) ? s.props.join(', ') : String(s.props || ''),
      wardrobe: String(s.wardrobe || ''),
      direction: String(s.direction || ''),
      character: String(s.character || ''),
    };
  });
}

export function expectations(scene) {
  const prompt = scene.prompt || '';
  const known = Object.keys(props);
  const explicit = scene.props
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const objects = explicit.length
    ? explicit.map((p) => known.find((k) => mentions(p, props[k])) || p)
    : known.filter((k) =>
        mentions(
          prompt,
          props[k]
            .split('|')
            .filter((w) => w.length > 1)
            .join('|'),
        ),
      );
  const cloth =
    scene.wardrobe ||
    prompt.match(
      /(?:빨간|붉은|파란|남색|초록|녹색|검은|흰색?|노란|black|red|blue|green|yellow|white)\s*(?:코트|옷|셔츠|상의|재킷|티셔츠|coat|shirt|jacket)/i,
    )?.[0] ||
    '';
  const color = Object.keys(colors).find((k) => mentions(cloth, colors[k]));
  const dir = scene.direction || prompt;
  const direction = /오른쪽으로|우측으로|왼쪽에서 오른쪽|^오른쪽$|^(?:right)$|(?:to |toward )right\b/i.test(dir)
    ? 1
    : /왼쪽으로|좌측으로|오른쪽에서 왼쪽|^왼쪽$|^left$|(?:to |toward )left\b/i.test(dir)
      ? -1
      : 0;
  return { objects: [...new Set(objects)], color, direction, cloth };
}

export function compareScene(scene, frames, previous) {
  const { objects, color, direction, cloth } = expectations(scene);
  const notes = [];
  if (frames.length < 2) return { notes: ['판정 보류 · 원본 길이와 장면 시간을 확인하세요.'] };
  for (const p of objects) {
    if (!props[p]) notes.push(`${p} · 자동 검출 대상 외`);
    else if (!frames.some((f) => f.objects.includes(p))) notes.push(`${props[p].split('|')[0]} 미검출`);
  }
  const people = frames.filter((f) => Number.isFinite(f.x));
  const votes = {};
  for (const f of people) if (f.color) votes[f.color] = (votes[f.color] || 0) + 1;
  const top = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
  const measured = top && votes[top] >= Math.max(2, people.length * 0.6) ? top : null;
  const expected = color || previous;
  if (cloth && !color) notes.push('의상 색상 미지원');
  else if (expected && !measured) notes.push('상의 색상 판정 보류');
  else if (expected && measured !== expected) notes.push(`상의 색상 확인 · ${names[expected]} → ${names[measured]}`);
  if (direction) {
    const dx = people.at(-1)?.x - people[0]?.x;
    if (people.length < 2 || Math.abs(dx) < 0.1) notes.push('이동 방향 판정 보류');
    else if (direction * dx < 0) notes.push(`이동 방향 반대 · 화면 ${dx > 0 ? '오른쪽' : '왼쪽'}으로 이동`);
  }
  if (!notes.length)
    notes.push(objects.length || expected || direction ? '표본에서 불일치 없음' : '검사 조건을 입력하세요.');
  return { notes, measured };
}

export function torsoColor([r, g, b]) {
  if (Math.max(r, g, b) < 52) return 'black';
  if (Math.min(r, g, b) > 182) return 'white';
  if (r > b * 1.45 && g > b * 1.45 && Math.abs(r - g) < 55) return 'yellow';
  if (r > Math.max(g, b) * 1.27) return 'red';
  if (b > Math.max(g, r) * 1.18) return 'blue';
  if (g > Math.max(b, r) * 1.15) return 'green';
  return null;
}

// Track lip opening changes, not identity. Large camera jumps reset the smoothing.
export function focusTrack(samples) {
  let prev = [],
    focus = 0.5,
    talking = [];
  return samples.map(({ time, faces, voice }) => {
    const sorted = faces.slice().sort((a, b) => a.x - b.x);
    const active = sorted.map((face) => {
      const old = prev.find((f) => Math.abs(f.x - face.x) < 0.15);
      const delta = old ? face.mouth - old.mouth : 0;
      // Closing the previous speaker's mouth should not mask a new onset.
      const change = delta >= 0 ? delta : -delta * 0.2;
      return { ...face, level: (old?.level || 0) * 0.48 + (voice ? change : 0) };
    });
    const speaker = [...active].sort((a, b) => b.level - a.level)[0];
    if (active.length !== 2) talking = [];
    if (voice && speaker?.level > 0.014 && active.length > 1) talking.push({ time, x: speaker.x });
    talking = talking.filter((f) => time - f.time < 3.5);
    const both = voice && active.length === 2 && active.every((f) => talking.some((t) => Math.abs(t.x - f.x) < 0.12));
    const x =
      speaker?.level > 0.014 || active.length === 1
        ? speaker.x
        : active.length
          ? active.reduce((a, f) => a + f.x, 0) / active.length
          : 0.5;
    focus = Math.abs(focus - x) > 0.22 ? x : focus * 0.38 + x * 0.62;
    prev = active;
    return { time, x: focus, split: both ? active.map((f) => f.x) : null, faces: active.map((f) => f.x) };
  });
}

export function cropPoints(track, time, mode) {
  const fixed = { left: [0.22], center: [0.5], right: [0.78] };
  if (fixed[mode]) return fixed[mode];
  let lo = 0,
    hi = track.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (track[m].time <= time) lo = m + 1;
    else hi = m;
  }
  const a = track[Math.max(0, lo - 1)],
    b = track[lo];
  if (mode === 'split') return a?.faces.length === 2 ? a.faces : [0.25, 0.75];
  if (!a || Math.abs(time - a.time) > 1) return [0.5];
  if (a.split) return a.split;
  if (!b || b.time - a.time > 1 || Math.abs(b.x - a.x) > 0.22) return [a.x];
  return [a.x + (b.x - a.x) * clamp((time - a.time) / (b.time - a.time), 0, 1)];
}
