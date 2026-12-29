// 효과음: 목록·검증·배치, 그리고 CLI(ffmpeg)로 실제로 섞었을 때 정해 둔 순간에 들리는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, statSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSpec, normalizeSpec, SFX } from '../../src/core/spec.js';
import { planTimeline } from '../../src/core/plan.js';
import { apiSchema } from '../../src/core/claude.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DIR = join(ROOT, '../src/h3video/studio/sfx');
const base = { media: { path: 'b.mp4', start: 0, end: null }, info: { duration: 6, width: 1280, height: 720, hasAudio: false } };
const audio = (sfx) => planTimeline(normalizeSpec({ base: 'b.mp4', sfx }), { base, clips: [], bgm: null });

test('목록의 소리는 파일이 모두 있고 이름이 겹치지 않는다', () => {
  assert.equal(SFX.size, 95);
  assert.equal(new Set([...SFX.values()].map((s) => s.name)).size, 95);
  for (const s of SFX.values()) {
    assert.ok(existsSync(join(DIR, s.id + '.mp3')) && statSync(join(DIR, s.id + '.mp3')).size < 100_000, s.id);
    assert.ok(s.sync >= 0 && s.sync <= s.duration, s.id);
  }
});

test('소리가 닿는 순간을 적은 시각에 맞춘다', () => {
  const s = SFX.get('whoosh-slow-soft');
  const [a] = audio([{ sound: s.id, at: 2 }]).audio;
  assert.equal(a.t0, Math.round((2 - s.sync) * 1000) / 1000);
  assert.equal(a.gain, 0.6);
  const [b] = audio([{ sound: s.id, at: 0 }]).audio;
  assert.deepEqual([b.t0, b.src], [0, s.sync]);
});

test('없는 소리는 오류, 영상 뒤의 소리는 빼고 알린다', () => {
  assert.match(checkSpec({ base: 'b.mp4', sfx: [{ sound: 'nope', at: 1 }] }).errors[0], /sfx\[0\]: 'nope' 효과음이 없습니다/);
  assert.match(checkSpec({ base: 'b.mp4', sfx: [{ sound: 'tone-ding-high' }] }).errors[0], /'at' 항목이 필요합니다/);
  const late = audio([{ sound: 'tone-ding-high', at: 6 }]);
  assert.equal(late.audio.length, 0);
  assert.match(late.warnings[0], /영상보다 뒤라 넣지 않습니다/);
});

test('AI 기획에 보내는 양식에는 효과음을 넣지 않는다', () => assert.equal('sfx' in apiSchema().properties, false));

test('CLI 로 만든 영상에서 정해 둔 시각에 소리가 난다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shorts-sfx-'));
  try {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=24:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', join(dir, 'b.mp4')]);
    writeFileSync(join(dir, 'job.json'), JSON.stringify({ base: 'b.mp4', resolution: '360x640', sfx: [{ sound: 'impact-heavy-hard', at: 2, volume: 1 }] }));
    execFileSync('python3', ['-m', 'shorts', 'run', join(dir, 'job.json'), '-o', join(dir, 'out.mp4')], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
    const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', join(dir, 'out.mp4'), '-ac', '1', '-ar', '8000', '-f', 'f32le', '-']);
    const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) if (Math.abs(pcm[i]) > Math.abs(pcm[peak])) peak = i;
    assert.ok(Math.abs(pcm[peak]) > 0.2, '소리 없음');
    assert.ok(Math.abs(peak / 8000 - 2) < 0.08, `가장 큰 순간 ${peak / 8000}초`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
