import { clamp, captions, compose, makePlan } from './core.js';
import { cropPoints } from './vision.js';
import { mixAudio } from '../render/media.js';
import { pickEngine, exportVideo } from '../render/export.js';

function label(ctx, text, y, size, accent) {
  ctx.font = `bold ${size}px "SamsungOne", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = [''];
  for (const ch of text) {
    if (ch === '\n' || ctx.measureText(lines.at(-1) + ch).width > 606) lines.push('');
    if (ch !== '\n') lines[lines.length - 1] += ch;
  }
  lines.slice(0, 5).forEach((line, i) => {
    const cy = y + (i - (Math.min(5, lines.length) - 1) / 2) * size * 1.35,
      w = ctx.measureText(line).width;
    ctx.fillStyle = accent ? '#aaefce' : '#090d13e8';
    ctx.fillRect(360 - w / 2 - 13, cy - size * 0.67, w + 26, size * 1.34);
    ctx.fillStyle = accent ? '#10281f' : 'white';
    ctx.fillText(line, 360, cy);
  });
}
export function painter(rows, track, mode, hook) {
  const cues = captions(rows);
  return (ctx, seg, frame, t, width) => {
    ctx.save();
    ctx.scale(width / 720, width / 720);
    const points = cropPoints(track, seg.src + t - seg.t0, mode);
    const h = 1280 / points.length;
    points.forEach((point, i) => {
      const sw = Math.min(frame.w, (frame.h * 720) / h),
        sh = (sw * h) / 720;
      const sx = clamp(frame.w * point - sw / 2, 0, frame.w - sw);
      ctx.drawImage(frame.img, sx, (frame.h - sh) * 0.32, sw, sh, 0, h * i, 720, h);
    });
    if (points.length > 1) {
      ctx.fillStyle = '#101719';
      ctx.fillRect(0, 638, 720, 4);
    }
    const cue = cues.find((c) => c.start <= t && t < c.end);
    if (cue) label(ctx, cue.text, 974, 42, false);
    if (hook?.title && t < 3) label(ctx, hook.title, 216, 46, true);
    ctx.restore();
  };
}

export async function encode({ file, info, rows, track, mode, hook }, signal, status) {
  const timeline = compose(rows, hook);
  const plan = makePlan(timeline, info, painter(timeline, track, mode, hook));
  if (plan.duration > 600) throw Error('내보내기는 한 편에 10분까지 가능합니다. 구간을 줄여 주세요.');
  const engine = await pickEngine(plan.width, plan.height);
  if (engine.kind === 'none') throw Error(engine.note);
  signal.throwIfAborted();
  status('대사 순서에 맞춰 소리를 정리합니다.');
  const mixed = await mixAudio(
    plan,
    () => file,
    () => {
      throw Error('음성을 읽을 수 없어 저장을 중단했습니다. AAC 오디오로 변환하세요.');
    },
  );
  signal.throwIfAborted();
  return exportVideo({
    plan,
    fileOf: () => file,
    mixed,
    engine,
    signal,
    onProgress: (f) => status(`${engine.label} · ${Math.round(f * 100)}%`),
  });
}
