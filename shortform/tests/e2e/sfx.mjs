// 효과음 칸: 듣기 → 넣기 → 시각·크기 고치기 → 실제 영상으로 만들어 소리가 나는 순간 확인. 1280·390px.
// 웹 서버를 열지 않고 요청을 가로채 dist 를 준다. 사용: npm run build && node tests/e2e/sfx.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = process.env.E2E_OUT || mkdtempSync(join(tmpdir(), 'shorts-sfx-'));
const HOST = 'https://shorts.test';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.txt': 'text/plain' };
const clip = join(OUT, 'base.mp4');
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', clip]);
const errors = [];
const outside = [];
let ok = 0;
const step = (t) => console.log(`ok ${++ok} - ${t}`);
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable', headless: true, args: ['--no-sandbox', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
try {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
    await ctx.addInitScript(() => {
      localStorage.setItem('shorts.tourSeen.v1', '1');
      window.played = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        window.played.push(this.src);
        return play.call(this);
      };
    });
    await ctx.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== HOST) {
        outside.push(u.href);
        return route.abort();
      }
      if (u.pathname === '/creative-ai/client.mjs') return route.fulfill({ contentType: 'text/javascript', body: 'export async function getConnection(){return {configured:false,standalone:true};}' });
      if (u.pathname.startsWith('/fonts/')) return route.fulfill({ status: 204, body: '' });
      const file = join(ROOT, 'dist', decodeURIComponent(u.pathname).replace(/^\/shorts\//, '') || 'index.html');
      try {
        await route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: await readFile(file) });
      } catch {
        await route.fulfill({ status: 404, body: '' });
      }
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    const json = async () => JSON.parse(await page.inputValue('#jsonText'));
    await page.goto(HOST + '/shorts/');
    await page.locator('#jsonDetails').evaluate((el) => (el.open = true));
    await page.setInputFiles('#mediaFiles', clip);
    await page.fill('#jsonText', JSON.stringify({ base: 'base.mp4', resolution: '360x640', fps: 24, quality: 'low', captions: ['효과음 확인'] }));
    await page.waitForFunction(() => !document.querySelector('#makeBtn').disabled, null, { timeout: 30000 });

    await page.click('#sfxPanel summary');
    assert.equal(await page.locator('.sfx-row').count(), 14);
    await page.click('[data-sound="whoosh-fast-soft"] .sfx-play');
    assert.match((await page.evaluate(() => window.played))[0], /\/shorts\/sfx\/whoosh-fast-soft\.mp3$/);
    // 앞 소리가 나기 전에 다른 소리를 누르면 앞 소리만 그친다. 재생하지 못했다는 말이 나오면 안 된다.
    await page.evaluate(() => ['whoosh-fast-soft', 'swish-medium', 'move-spin'].forEach((id) => document.querySelector(`[data-sound="${id}"] .sfx-play`).click()));
    await page.waitForTimeout(600);
    assert.equal(await page.textContent('.sfx-note'), '');
    await page.selectOption('.sfx-group', '긴장과 강조');
    await page.fill('.sfx-time', '1.5');
    await page.click('[data-sound="impact-heavy-hard"] .sfx-add');
    await page.waitForFunction(() => document.querySelectorAll('.sfx-placed li').length === 1);
    assert.match(await page.textContent('.sfx-note'), /1\.5초에 ‘쿵, 짧게’ 소리를 넣었습니다/);
    assert.deepEqual((await json()).sfx, [{ sound: 'impact-heavy-hard', at: 1.5, volume: 0.6 }]);
    step(`들어 보고 넣기 @${width}`);

    await page.locator('#scrub').evaluate((el) => {
      el.value = '500';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(700);
    await page.click('.sfx-fields button');
    assert.ok(Math.abs(Number(await page.inputValue('.sfx-time')) - 2) < 0.1, '보고 있는 장면의 시각');
    await page.selectOption('.sfx-group', '글자와 그림 등장');
    await page.click('[data-sound="tone-ding-high"] .sfx-add');
    await page.waitForFunction(() => document.querySelectorAll('.sfx-placed li').length === 2);
    await page.click('[aria-label="딩 빼기"]');
    await page.waitForFunction(() => document.querySelectorAll('.sfx-placed li').length === 1);
    await page.fill('[aria-label="쿵, 짧게 시각(초)"]', '2.5');
    await page.press('[aria-label="쿵, 짧게 시각(초)"]', 'Enter');
    await page.locator('[aria-label="쿵, 짧게 크기"]').evaluate((el) => {
      el.value = '1';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.deepEqual((await json()).sfx, [{ sound: 'impact-heavy-hard', at: 2.5, volume: 1 }]);
    const order = await page.evaluate(() => ['intro', 'filesPanel', 'settingsPanel', 'sfxPanel', 'recoveryPanel'].map((id) => document.getElementById(id).getBoundingClientRect().top));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), '효과음 칸이 제자리(모양·화질 다음)에 없음');
    step(`시각·크기 고치기와 빼기 @${width}`);
    await page.locator('#sfxPanel').screenshot({ path: join(OUT, `sfx-${width}.png`) });
    const box = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, small: [...document.querySelectorAll('#sfxPanel button, #sfxPanel select')].filter((n) => n.offsetParent && n.getBoundingClientRect().height < 43).length }));
    assert.ok(box.over <= 0, `가로 넘침 ${box.over}`);
    assert.equal(box.small, 0);

    await page.waitForFunction(() => !document.querySelector('#makeBtn').disabled, null, { timeout: 30000 });
    await page.click('#makeBtn');
    await page.waitForFunction(() => !document.querySelector('#resultBox').hidden, null, { timeout: 120000 });
    const bytes = await page.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector('#downloadLink').href)).arrayBuffer())]);
    const made = join(OUT, `made-${width}`);
    writeFileSync(made, Buffer.from(bytes));
    const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', made, '-ac', '1', '-ar', '8000', '-f', 'f32le', '-'], { maxBuffer: 1e8 });
    const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) if (Math.abs(pcm[i]) > Math.abs(pcm[peak])) peak = i;
    assert.ok(Math.abs(pcm[peak]) > 0.2, '만든 영상에 효과음이 없음');
    assert.ok(Math.abs(peak / 8000 - 2.5) < 0.1, `효과음이 난 순간 ${peak / 8000}초`);
    step(`만든 영상의 ${(peak / 8000).toFixed(2)}초에 효과음 @${width}`);
    await ctx.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
  step('페이지 오류·외부 요청 없음');
  console.log(`${ok} passed · ${OUT}`);
} finally {
  await browser.close();
}
