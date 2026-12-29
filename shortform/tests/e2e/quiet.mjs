// 말 없는 구간 빼기: 서버를 켜지 않고 dist/를 열어 실제 영상으로 확인한다. ffmpeg·ffprobe와 크롬이 필요하다. 먼저 npm run build를 실행한다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dist = fileURLToPath(new URL('../../dist', import.meta.url)),
  shots = process.env.TEST_OUTPUT_DIR || '';
const work = mkdtempSync(join(tmpdir(), 'quiet-')),
  video = join(work, '말하는 영상.mp4');
// 1~3초와 4.5~6초에만 소리가 나는 8초 영상
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=8', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*330*t)*(between(t,1,3)+between(t,4.5,6))':s=44100:d=8", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video]);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', headless: true });
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 860 }, acceptDownloads: true }),
      errors = [],
      outside = [];
    await context.route('**/*', async (r) => {
      const u = new URL(r.request().url());
      if (u.protocol === 'blob:') return r.continue();
      if (u.host !== 'site.test') return outside.push(u.href), r.abort();
      const p = u.pathname + (u.pathname.endsWith('/') ? 'index.html' : '');
      try {
        await r.fulfill({ body: await readFile(join(dist, p.replace('/shorts', ''))), contentType: types[extname(p)] || 'application/octet-stream' });
      } catch {
        await r.fulfill({ status: 404, body: '' });
      }
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('https://site.test/shorts/');
    await page.locator('#openRemix').click();
    await page.locator('#video').setInputFiles(video);
    await page.getByText('원본을 열었습니다').waitFor({ timeout: 60000 });
    await page.locator('[data-tab="1"]').click();
    await page.locator('[data-act=quiet]').click();
    const result = page.locator('[data-quiet-result]');
    await result.waitFor({ timeout: 60000 });
    assert.match(await result.textContent(), /3군데/);
    await page.locator('[data-quiet=padding]').fill('0.3');
    await page.locator('[data-quiet=padding]').press('Tab');
    if (shots) await page.screenshot({ path: join(shots, `quiet-${width}.png`) });
    const expected = Number((await result.textContent()).match(/([\d.]+)초가 됩니다/)[1]);
    assert.ok(Math.abs(expected - 4.7) < 0.35, `남는 길이 ${expected}`);
    await page.locator('[data-act=quietCut]').click();
    await page.getByText('실행 취소로 되돌릴').waitFor();
    assert.match(await page.locator('#panel h3').textContent(), new RegExp(expected.toFixed(1).replace('.', '\\.')));
    await page.locator('[data-act=undo]').click();
    assert.match(await page.locator('#panel h3').textContent(), /8\.0초/);
    await page.locator('[data-act=quietCut]').click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const wide = await page.evaluate(() => {
      const root = document.querySelector('[data-remix]').shadowRoot;
      return [...root.querySelectorAll('.card,.grid,input,select')].some((e) => e.getBoundingClientRect().right > innerWidth + 1);
    });
    assert.equal(wide, false);
    const wait = page.waitForEvent('download', { timeout: 120000 });
    await page.locator('[data-act=save]').click();
    const file = join(work, `out-${width}.bin`);
    await (await wait).saveAs(file);
    const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
    assert.ok(Math.abs(seconds - expected) < 0.2, `저장한 길이 ${seconds}`);
    // 저장한 영상에는 0.9초 넘는 무음(원본에는 1초·1.5초·2초가 있다)이 남지 않는다(말 앞뒤로 남긴 0.3초 두 번과 0.1초 단위 측정 오차).
    const quiet = execFileSync('sh', ['-c', 'ffmpeg -hide_banner -i "$1" -af silencedetect=n=-40dB:d=0.9 -f null - 2>&1 | grep -c silence_start || true', '-', file]).toString().trim();
    assert.equal(quiet, '0');
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, []);
    console.log('PASS', width, `8초 → ${seconds.toFixed(2)}초`);
    await context.close();
  }
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}
