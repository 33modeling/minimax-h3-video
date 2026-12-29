// 한 프레임 그리기. 미리보기·내보내기·실시간 녹화가 모두 이 함수를 쓴다.
// 좌표는 plan 의 출력 픽셀 좌표 그대로이고, 미리보기는 ctx 변환으로 줄여 그린다.
// 장면 전환이 걸린 프레임만 WebGL 을 쓰고(transitions.js), 나머지는 canvas 2D 로 그린다(사용자 GPU 가 약함).
// 흐림은 작은 캔버스를 확대해 낸다.
import { drawTransition } from './transitions.js';

export const FONT_STACK = '"SamsungOne", "Noto Sans CJK KR", "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
const BLUR_DIV = 16; // shorts/render.py 와 같은 값
const DARKEN_ALPHA = 0.3; // render.py DARKEN 0.7 과 같은 밝기

// 세그먼트마다 프레임 번호 범위 [k0, k1) 를 붙여 z·시작 순으로 정렬한다.
// 장면 전환을 고르면 segs.joins 에 컷마다 { a, b, k0, k1 } 를 둔다. 영상 길이와 소리·자막 시각은 그대로다.
export function prepareSegments(plan, { joins = true } = {}) {
  const fps = plan.fps;
  const segs = plan.segments
    .map((s, id) => ({ ...s, id, k0: Math.ceil(s.t0 * fps - 1e-6), k1: Math.ceil(s.t1 * fps - 1e-6) }))
    .filter((s) => s.k1 > s.k0)
    .sort((a, b) => a.z - b.z || a.t0 - b.t0);
  segs.joins = joins && plan.transition ? findJoins(segs, plan) : [];
  return segs;
}

// 컷을 가운데 두고 앞뒤로 반씩 전환한다. 컷 전에는 다음 장면의 첫 화면이, 컷 뒤에는 앞 장면의 마지막 화면이 멈춰 있어
// 잘라 낸 부분이 보이지 않는다. 클립이 짧으면 전환끼리 겹치지 않게 줄인다.
function findJoins(segs, plan) {
  const base = segs.find((s) => s.kind === 'base');
  const clips = segs.filter((s) => s.kind === 'clip');
  const size = new Map(clips.map((s) => [s.id, s.k1 - s.k0]));
  const want = Math.round((plan.transition.seconds * plan.fps) / 2);
  const cuts = [];
  clips.forEach((s, i) => {
    const before = clips[i - 1];
    const next = clips[i + 1];
    if (before && before.k1 === s.k0) cuts.push({ a: before, b: s, at: s.k0, room: Math.min(size.get(before.id), size.get(s.id)) });
    if (plan.template !== 'cutaway' || !base) return;
    if (s.k0 > 0 && !(before && before.k1 === s.k0)) cuts.push({ a: base, b: s, at: s.k0, room: Math.min(size.get(s.id), before ? s.k0 - before.k1 : s.k0) });
    if (s.k1 < base.k1 && !(next && next.k0 === s.k1)) cuts.push({ a: s, b: base, at: s.k1, room: Math.min(size.get(s.id), (next ? next.k0 : base.k1) - s.k1) });
  });
  const out = [];
  for (const { a, b, at, room } of cuts) {
    const half = Math.min(want, Math.floor(room / 2));
    if (half > 0) out.push({ a, b, k0: at - half, k1: at + half });
  }
  for (const j of out) {
    j.a.k1 = Math.max(j.a.k1, j.k1);
    j.b.k0 = Math.min(j.b.k0, j.k0);
  }
  return out;
}

export function frameCount(plan) {
  return Math.max(1, Math.round(plan.duration * plan.fps));
}

export function activeAt(segs, k) {
  return segs.filter((s) => k >= s.k0 && k < s.k1);
}

// 세그먼트 안에서 프레임 k 가 가리키는 원본 시각(초)
export function srcTime(seg, k, fps) {
  // 전환 동안에는 구간의 첫 화면·마지막 화면에 멈춘다. 마지막 화면은 전환이 없을 때 컷 바로 앞에 나오는 프레임이다.
  const last = Math.max(0, (Math.ceil(seg.t1 * fps - 1e-6) - 1) / fps - seg.t0);
  return Math.max(0, seg.src + Math.min(last, Math.max(0, k / fps - seg.t0)));
}

function drawSegment(ctx, seg, d, scratch) {
  const r = seg.rect;
  const c = seg.cover;
  const n = seg.contain;
  const b = seg.border || 0;
  const kx = d.w / seg.srcW;
  const ky = d.h / seg.srcH;
  if (b) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(r.x - b, r.y - b, r.w + 2 * b, r.h + 2 * b);
  }
  if (seg.fit === 'blur') {
    const bw = Math.max(2, Math.floor(r.w / BLUR_DIV));
    const bh = Math.max(2, Math.floor(r.h / BLUR_DIV));
    if (scratch.width !== bw || scratch.height !== bh) {
      scratch.width = bw;
      scratch.height = bh;
    }
    const sctx = scratch.getContext('2d');
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'medium';
    sctx.drawImage(d.img, c.sx * kx, c.sy * ky, c.sw * kx, c.sh * ky, 0, 0, bw, bh);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    ctx.drawImage(scratch, 0, 0, bw, bh, r.x, r.y, r.w, r.h);
    ctx.fillStyle = `rgba(0,0,0,${DARKEN_ALPHA})`;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(d.img, 0, 0, d.w, d.h, n.x, n.y, n.w, n.h);
  } else {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(d.img, c.sx * kx, c.sy * ky, c.sw * kx, c.sh * ky, r.x, r.y, r.w, r.h);
  }
}

function drawTitle(ctx, plan) {
  const st = plan.style.title;
  if (!plan.title.length) return;
  ctx.font = `700 ${st.fontSize}px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const ln of plan.title) {
    const w = ctx.measureText(ln.text).width;
    ctx.fillStyle = st.box;
    ctx.fillRect(Math.round(ln.cx - w / 2 - st.pad), Math.round(ln.cy - st.lineHeight / 2 - st.pad), Math.round(w + 2 * st.pad), st.lineHeight + 2 * st.pad);
    ctx.fillStyle = st.color;
    ctx.fillText(ln.text, ln.cx, ln.cy);
  }
}

function drawCaptions(ctx, plan, t) {
  const st = plan.style.caption;
  const cur = plan.captions.filter((c) => t >= c.start && t < c.end);
  if (!cur.length) return;
  ctx.font = `700 ${st.fontSize}px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  for (const c of cur) {
    for (const ln of c.lines) {
      ctx.lineWidth = st.border * 2;
      ctx.strokeStyle = st.borderColor;
      ctx.strokeText(ln.text, ln.cx, ln.cy);
      ctx.fillStyle = st.color;
      ctx.fillText(ln.text, ln.cx, ln.cy);
    }
  }
}

const layers = [];
function layer(i, seg, d, scale) {
  const c = (layers[i] ||= document.createElement('canvas'));
  const w = Math.max(1, Math.round(seg.rect.w * scale));
  const h = Math.max(1, Math.round(seg.rect.h * scale));
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const g = c.getContext('2d', { alpha: false });
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#000000';
  g.fillRect(0, 0, w, h);
  g.setTransform(w / seg.rect.w, 0, 0, h / seg.rect.h, 0, 0);
  g.translate(-seg.rect.x, -seg.rect.y);
  if (d && d.w > 0 && d.h > 0) drawSegment(g, { ...seg, border: 0 }, d, (layers.blur ||= document.createElement('canvas')));
  return c;
}

function drawJoin(ctx, plan, join, k, get, scale) {
  const { a, b, k0, k1 } = join;
  const r = b.rect;
  const edge = b.border || 0;
  if (edge) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(r.x - edge, r.y - edge, r.w + 2 * edge, r.h + 2 * edge);
  }
  ctx.fillStyle = '#000000';
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.imageSmoothingEnabled = true;
  drawTransition(ctx, plan.transition.type, layer(0, a, get(a), scale), layer(1, b, get(b), scale), (k - k0 + 0.5) / (k1 - k0), r.x, r.y, r.w, r.h);
}

// get(seg) → { img, w, h } | null  (img: canvas·VideoFrame·video 요소)
export function drawFrame(ctx, plan, segs, k, get, scratch, scale = 1) {
  const t = k / plan.fps;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, plan.width, plan.height);
  const join = segs.joins?.find((j) => k >= j.k0 && k < j.k1);
  for (const s of segs) {
    if (k < s.k0 || k >= s.k1) continue;
    if (join && (s === join.a || s === join.b)) {
      if (s === join.b || join.b.kind === 'base') drawJoin(ctx, plan, join, k, get, scale);
      continue;
    }
    const d = get(s);
    if (d && d.w > 0 && d.h > 0) {
      if (plan.paint) plan.paint(ctx, s, d, t, plan.width);
      else drawSegment(ctx, s, d, scratch);
    }
  }
  if (!plan.paint) {
    drawTitle(ctx, plan);
    drawCaptions(ctx, plan, t);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
