// 장면 전환: 효과 12개가 모두 그려지는지, 만든 영상 파일의 프레임에 실제로 들어가는지 확인한다. 1280·390px.
// 웹 서버를 열지 않고 요청을 가로채 dist 를 준다. 사용: npm run build && node tests/e2e/transitions.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { TRANSITIONS } from '../../src/render/transitions-data.js';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = process.env.E2E_OUT || mkdtempSync(join(tmpdir(), 'shorts-transitions-'));
const HOST = 'https://shorts.test';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.txt': 'text/plain' };
// 빨강 장면은 2초 뒤 초록으로 바뀐다. 초록을 잘라 냈으니 만든 영상에 초록이 나오면 안 된다.
const red = join(OUT, 'red.mp4');
const blue = join(OUT, 'blue.mp4');
const enc = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=360x640:r=24:d=2', '-f', 'lavfi', '-i', 'color=c=lime:s=360x640:r=24:d=2', '-filter_complex', '[0][1]concat=n=2', ...enc, red]);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=360x640:r=24:d=2', ...enc, blue]);
const errors = [];
const outside = [];
let ok = 0;
const step = (t) => console.log(`ok ${++ok} - ${t}`);
const NOGL = () => {
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    return /webgl/.test(type) ? null : get.call(this, type, ...rest);
  };
};
// 그래픽 메모리가 모자랄 때처럼 WebGL 버퍼만 절반 크기로 만든다
const SMALL = () => {
  const asked = new WeakMap();
  const get = HTMLCanvasElement.prototype.getContext;
  for (const side of ['width', 'height']) {
    const real = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, side);
    Object.defineProperty(HTMLCanvasElement.prototype, side, {
      configurable: true,
      get() {
        return asked.get(this)?.[side] ?? real.get.call(this);
      },
      set(v) {
        const mine = asked.get(this);
        if (mine) mine[side] = v;
        real.set.call(this, mine ? v / 2 : v);
      },
    });
  }
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    if (/webgl/.test(type) && !asked.has(this)) asked.set(this, {});
    return get.call(this, type, ...rest);
  };
};
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable', headless: true, args: ['--no-sandbox', '--mute-audio', '--enable-unsafe-swiftshader'] });
const W = 360;
const H = 640;
try {
  for (const [width, gl] of [[1280, true], [390, true], [1280, false], [1280, 'small']]) {
    const what = gl === 'small' ? '작은 버퍼' : gl ? '있음' : '없음';
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    await ctx.addInitScript(() => localStorage.setItem('shorts.tourSeen.v1', '1'));
    if (!gl) await ctx.addInitScript(NOGL);
    if (gl === 'small') await ctx.addInitScript(SMALL);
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
    page.on('console', (m) => (m.type() === 'error' || /겹치기/.test(m.text())) && errors.push(m.text()));
    const ready = () => page.waitForFunction(() => !document.querySelector('#makeBtn').disabled, null, { timeout: 30000 });
    // 미리보기의 빨강·파랑 비율
    const look = () =>
      page.locator('#preview').evaluate((c) => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let r = 0;
        let b = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] > 60) r++;
          if (d[i + 2] > 60) b++;
        }
        return [r, b].map((n) => (n * 4) / d.length);
      });
    await page.goto(HOST + '/shorts/');
    await page.locator('#jsonDetails').evaluate((el) => (el.open = true));
    await page.setInputFiles('#mediaFiles', [red, blue]);
    await page.fill('#jsonText', JSON.stringify({ sources: [{ path: 'red.mp4', end: 2 }, 'blue.mp4'], resolution: `${W}x${H}`, fps: 24, quality: 'high' }));
    await ready();
    assert.equal(await page.locator('#setTransition option').count(), TRANSITIONS.length + 1);
    assert.equal(await page.isVisible('#setTransitionSeconds'), false);
    await page.selectOption('#setTransition', 'fade');
    await page.selectOption('#setTransitionSeconds', '1');
    const seen = [];
    for (const x of gl === true ? TRANSITIONS : TRANSITIONS.slice(0, 1)) {
      await page.selectOption('#setTransition', x.id);
      await page.waitForFunction((id) => JSON.parse(document.querySelector('#jsonText').value).transition === id, x.id);
      await page.waitForTimeout(500);
      await ready();
      const [r, b] = await look();
      if (x.id !== 'fade-black') assert.ok(r > 0.02 || b > 0.02, `${x.id}: 빈 화면`);
      assert.ok(r < 0.999 || b > 0.02, `${x.id}: 앞 장면만 보임`);
      assert.ok(b < 0.999 || r > 0.02 || x.id === 'fade-black', `${x.id}: 뒤 장면만 보임 ${r} ${b}`);
      seen.push(`${x.id} ${r.toFixed(2)}/${b.toFixed(2)}`);
      if (width === 1280 && gl === true) await page.locator('#preview').screenshot({ path: join(OUT, `preview-${x.id}.png`) });
    }
    assert.match(await page.textContent('#transitionNote'), /1곳에 넣어요/);
    step(`미리보기 ${seen.length}개 · WebGL ${what} @${width} · ${seen.join(', ')}`);
    await page.locator('#settingsPanel').screenshot({ path: join(OUT, `settings-${width}.png`) });
    const box = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, small: ['setTransition', 'setTransitionSeconds'].filter((id) => document.getElementById(id).getBoundingClientRect().height < document.getElementById('setResolution').getBoundingClientRect().height - 1) }));
    assert.ok(box.over <= 0, `가로 넘침 ${box.over}`);
    assert.deepEqual(box.small, []);

    // 만든 파일에서 프레임을 뽑아 본다. 닦기는 가운데에서 왼쪽이 파랑, 오른쪽이 빨강이다.
    for (const id of gl === true ? ['wipe', 'cube'] : ['wipe']) {
      await page.selectOption('#setTransition', id);
      await page.waitForTimeout(500);
      await ready();
      await page.evaluate(() => (document.querySelector('#resultBox').hidden = true));
      await page.click('#makeBtn');
      await page.waitForFunction(() => !document.querySelector('#resultBox').hidden, null, { timeout: 120000 });
      const bytes = await page.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector('#downloadLink').href)).arrayBuffer())]);
      const made = join(OUT, `made-${id}-${width}${gl === true ? '' : `-${gl || 'nogl'}`}`);
      writeFileSync(made, Buffer.from(bytes));
      const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', made, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e9 });
      const size = W * H * 3;
      assert.equal(raw.length / size, 96, '영상 길이는 4초 그대로');
      const at = (k, x, y = H / 2) => [...raw.subarray(k * size + (y * W + x) * 3, k * size + (y * W + x) * 3 + 3)];
      const share = (k, c) => {
        let n = 0;
        for (let i = k * size + c; i < (k + 1) * size; i += 3) if (raw[i] > 60) n++;
        return n / (W * H);
      };
      for (let k = 0; k < 96; k++) assert.ok(share(k, 1) < 0.02, `${k}번째 프레임에 잘라 낸 초록이 보임`);
      assert.ok(share(35, 0) > 0.99 && share(35, 2) < 0.01, '전환 전은 빨강만');
      assert.ok(share(60, 2) > 0.99 && share(60, 0) < 0.01, '전환 뒤는 파랑만');
      assert.ok(share(48, 0) > 0.05 && share(48, 2) > 0.05, '가운데에는 두 장면이 함께 보임');
      if (id === 'wipe' && gl) {
        assert.ok(at(48, 40)[2] > 150 && at(48, 40)[0] < 80, `왼쪽 ${at(48, 40)}`);
        assert.ok(at(48, 320)[0] > 150 && at(48, 320)[2] < 80, `오른쪽 ${at(48, 320)}`);
      }
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', made, '-vf', "select='between(n,36,59)*not(mod(n-36,4))',scale=120:-1,tile=6x1", '-frames:v', '1', `${made}.png`]);
      step(`만든 영상의 프레임 확인 · ${id} · WebGL ${what} @${width}`);
    }
    await page.selectOption('#setTransition', 'cut');
    await page.waitForTimeout(400);
    assert.equal(JSON.parse(await page.inputValue('#jsonText')).transition, undefined);
    await ctx.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
  step('페이지 오류·외부 요청 없음');
  console.log(`${ok} passed · ${OUT}`);
} finally {
  await browser.close();
}
