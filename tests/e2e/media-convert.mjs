// npm run build && node tests/e2e/media-convert.mjs — 웹 서버 없이 변환하고 내려받은 파일을 검사한다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

const host = 'https://video.test', prefix = process.env.H3_PREFIX || '/video-maker/';
const build = resolve(process.env.H3_BUILD || join(import.meta.dirname, '../../dist-ui'));
const work = await mkdtemp(join(tmpdir(), 'media-convert-'));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
const make = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args], { cwd: work });
const probe = path => JSON.parse(execFileSync('ffprobe', [
  '-v', 'error', '-show_entries', 'stream=codec_name,width,height:format=duration', '-of', 'json', path,
]));

async function test(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, locale: 'ko-KR' });
  const errors = [];
  await context.addInitScript(origin => localStorage.setItem('h3video.server', origin), host);
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== host || request.method() !== 'GET') {
      errors.push(request.method() + ' ' + url.pathname);
      return route.abort();
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { projects: [], jobs: [], items: [] } });
    if (!url.pathname.startsWith(prefix)) return route.fulfill({ status: 204 });
    const file = join(build, url.pathname.slice(prefix.length) || 'index.html');
    try {
      await route.fulfill({ contentType: mime[extname(file)], body: await readFile(file) });
    } catch {
      errors.push(url.pathname);
      await route.fulfill({ status: 404 });
    }
  });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.setDefaultTimeout(10000);
  await page.goto(host + prefix + (width === 820 ? '#media-convert' : ''));
  if (width !== 820) await page.locator('#media-convert').click();
  const dialog = page.getByRole('dialog', { name: '파일 형식 변환' });
  const choose = path => dialog.locator('input').setInputFiles(join(work, path));
  const select = dialog.locator('select'), status = dialog.getByRole('status');
  const run = dialog.getByRole('button', { name: '변환 시작' });
  const link = dialog.locator('[download]');
  async function convert(ext, codecs) {
    await select.selectOption(ext);
    assert.equal(await link.isVisible(), false);
    await run.click();
    await dialog.locator('#convert:enabled').waitFor();
    assert.equal(await status.textContent(), '변환을 마쳤습니다.', ext + ' ' + await status.textContent());
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    const target = join(work, width + '.' + ext);
    assert.ok(download.suggestedFilename().endsWith('-변환.' + ext));
    await download.saveAs(target);
    const data = probe(target);
    assert.deepEqual(data.streams.map(s => s.codec_name).sort(), codecs.sort());
    if (codecs.includes('h264') || codecs.includes('vp9')) {
      const video = data.streams.find(s => s.width);
      assert.deepEqual([video.width, video.height], [144, 96]);
    }
    assert.ok(Math.abs(Number(data.format.duration) - 1) < .13, ext + ' ' + data.format.duration);
    const preview = dialog.locator('video:visible, audio:visible');
    await preview.evaluate(async player => { player.muted = true; await player.play(); player.pause(); });
  }

  await choose('입력.mp4');
  await convert('webm', ['vp9', 'opus']);
  if (process.env.E2E_OUT) {
    await mkdir(process.env.E2E_OUT, { recursive: true });
    await page.screenshot({ path: join(process.env.E2E_OUT, width + '.png') });
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.deepEqual(await dialog.locator('button:visible,select:visible,.file:visible,summary:visible').evaluateAll(
    nodes => nodes.filter(n => n.offsetHeight < 44).map(n => n.textContent)), []);
  await convert('m4a', ['aac']);
  await convert('wav', ['pcm_s16le']);
  await choose(width + '.wav');
  await status.filter({ hasText: '소리 파일입니다.' }).waitFor();
  assert.ok(await select.locator('option[value=mp4]').evaluate(el => el.disabled));
  await convert('ogg', ['opus']);
  await choose(width + '.webm');
  await convert('mp4', ['h264', 'aac']);
  await choose('silent.mp4');
  await status.filter({ hasText: '소리가 없는' }).waitFor();
  assert.ok(await select.locator('option[value=wav]').evaluate(el => el.disabled));
  await convert('webm', ['vp9']);
  await dialog.locator('input').setInputFiles({ name: 'broken.mp4', mimeType: 'video/mp4', buffer: Buffer.from('bad') });
  await status.filter({ hasText: '읽을 수 없습니다' }).waitFor();
  assert.ok(await run.isDisabled());
  assert.ok(!await link.isVisible());
  await choose('입력.mp4');
  await dialog.locator('#convert:enabled').waitFor();
  await dialog.evaluate(el => {
    el.querySelector('#convert').click();
    el.querySelector('#stop').click();
  });
  await status.filter({ hasText: '중지했습니다' }).waitFor();
  assert.ok(!await link.isVisible());
  await convert('wav', ['pcm_s16le']);
  await dialog.locator('summary').first().click();
  await dialog.locator('summary').nth(1).click();
  assert.match(await dialog.locator('#mpl').innerText(), /Mozilla Public License Version 2.0/);
  await dialog.locator('#close').click();
  await page.locator('[data-converter]').waitFor({ state: 'detached' });
  await page.locator('#openRemix').click();
  await page.getByRole('dialog', { name: '숏츠 편집실' }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
  console.log(width + 'px · 변환 파일 7개, 미리보기, 손상 파일, 중지·재시도, 고지, 숏츠 편집실 확인');
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable', args: ['--mute-audio'] });
try {
  make('-f', 'lavfi', '-i', 'testsrc2=size=144x96:rate=12:duration=1', '-f', 'lavfi', '-i', 'sine=frequency=510:duration=1',
       '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-threads', '1', '입력.mp4');
  make('-i', '입력.mp4', '-an', '-c:v', 'copy', 'silent.mp4');
  for (const width of process.env.WIDTH ? [+process.env.WIDTH] : [390, 820, 1280]) await test(browser, width);
} finally {
  await browser.close();
  await rm(work, { recursive: true, force: true });
}
