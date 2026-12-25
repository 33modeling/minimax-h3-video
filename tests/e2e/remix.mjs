// No listening socket. Chrome intercepts the built app files in this test only.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';
import assert from 'node:assert/strict';

const tmp = await mkdtemp(join(tmpdir(), 'remix-'));
const video = join(tmp, 'scenes.mp4');
execFileSync('ffmpeg', [
  '-loglevel',
  'error',
  ...['blue', 'green', 'red'].flatMap((c, i) => [
    '-f',
    'lavfi',
    '-i',
    'color=' + c + ':s=480x270:r=24:d=' + (i === 1 ? 8 : 7),
  ]),
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=630:duration=22',
  '-filter_complex',
  '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
  '-map',
  '[v]',
  '-map',
  '3:a',
  '-c:v',
  'libx264',
  '-c:a',
  'aac',
  video,
]);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  args: ['--autoplay-policy=no-user-gesture-required'],
});
const roots = { 'video-maker': resolve('dist-ui'), shorts: resolve('shortform/dist') };
const types = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
};
const fixture = (name, txt) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(txt) });
try {
  for (const [app, root] of Object.entries(roots)) {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on('console', (m) => {
      if (m.type() === 'warning' && m.text().includes('wasm')) console.log(m.text().slice(0, 180));
    });
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (url.hostname !== 'remix.invalid') return route.abort();
      if (path === '/creative-ai/client.mjs')
        return route.fulfill({
          contentType: 'text/javascript',
          body: 'export async function getConnection(){return {configured:false,standalone:true}}',
        });
      if (!path.startsWith('/' + app + '/')) return route.fulfill({ status: 204 });
      const file = join(root, path.slice(app.length + 2) || 'index.html');
      try {
        return await route.fulfill({
          contentType: types[extname(file)] || 'application/octet-stream',
          body: await readFile(file),
        });
      } catch {
        return route.fulfill({ status: 404, body: '{}' });
      }
    });
    await page.goto('https://remix.invalid/' + app + '/');
    const $ = (s) => page.locator(s);
    const click = (act) => $('[data-act="' + act + '"]').click();
    const tab = (i) => $('[data-tab="' + i + '"]').click();
    const stat = () => $('#status').last().innerText();
    const idle = async () => {
      await page.waitForFunction(
        () => !document.querySelector('div[data-remix]')?.shadowRoot?.querySelector('main')?.inert,
      );
    };
    if(app==='video-maker'){
      await $('#promptLibrary .library-summary').click();
      await $('#promptLibrary [name=subject]').fill('파란 코트를 입은 여행자');
      await $('#promptLibrary button[type=submit]').click();
      await $('#promptLibrary [data-review]').click();
      assert.match(await $('dialog [data-field=prompt]').first().inputValue(),/여행자/);
      await click('close');
    }
    await $('#openRemix').click();
    await $('dialog #video').setInputFiles(video);
    await idle();
    await $('dialog #view').waitFor();
    await $('dialog #subs').setInputFiles(
      fixture(
        'demo.srt',
        '1\n00:00:00,000 --> 00:00:07,000\n왜 그럴까요?\n\n2\n00:00:07,000 --> 00:00:15,000\n두 번째\n\n3\n00:00:15,000 --> 00:00:22,000\n마지막',
      ),
    );
    await idle();
    await click('scan');
    await idle();
    console.log(app, await stat());
    assert.match(await $('dialog #panel').innerText(), /전환 2회/);
    await click('pick:0:15');
    await click('up:1');
    assert.equal(await $('[data-text="0"]').inputValue(), '두 번째');
    await click('delete:1');
    await click('undo');
    await click('delete:1');
    await tab(2);
    await click('track');
    await idle();
    console.log(await stat());
    assert.match(await $('dialog #panel').innerText(), /얼굴 검출 0 \/ 40/);
    await $('[data-mode="split"]').click();
    await tab(3);
    await $('dialog #board').setInputFiles(
      fixture(
        'board.json',
        JSON.stringify({
          board: { scenes: [{ duration: 7, videoPrompt: '빨간 우산을 든 여행자가 오른쪽으로 걷는다.' }] },
        }),
      ),
    );
    await idle();
    await click('review');
    await idle();
    console.log(await stat());
    assert.match(await $('[data-result]').innerText(), /우산 미검출/);
    await tab(4);
    await click('pickHook:1');
    await click('compare');
    await page.waitForTimeout(900);
    const pixels = await $('[data-demo]').evaluateAll((cs) =>
      cs.map((c) => c.getContext('2d').getImageData(45, 90, 1, 1).data[1]),
    );
    assert.ok(
      pixels.every((p) => p > 90),
      String(pixels),
    );
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 840 });
      for (let i = 0; i < 5; i++) {
        await tab(i);
        const over = await $('dialog #panel').evaluate((el) =>
          [el, el.parentNode, el.parentNode.parentNode, el.getRootNode().querySelector('dialog')].some(
            (n) => n.scrollWidth > n.clientWidth + 2,
          ),
        );
        assert.equal(over, false, app + ' ' + width + ' ' + i);
      }
      await page.waitForFunction(() =>
        Array.from(document.querySelector('div[data-remix]').shadowRoot.querySelectorAll('[data-demo]')).every(
          (c) => c.getContext('2d').getImageData(45, 90, 1, 1).data[1] > 90,
        ),
      );
      assert.ok(
        await $('dialog #view').evaluate(
          (c) =>
            !c.clientHeight ||
            c.getBoundingClientRect().bottom <=
              c.getRootNode().querySelector('[data-act=play]').getBoundingClientRect().top,
        ),
      );
      if (process.env.SCREENSHOTS)
        await page.screenshot({ path: join(process.env.SCREENSHOTS, app + '-' + width + '.png') });
    }
    const save = async (act) => {
      const download = page.waitForEvent('download', { timeout: 60000 });
      await click(act);
      const d = await download;
      const dest = join(tmp, d.suggestedFilename());
      await d.saveAs(dest);
      return dest;
    };
    const sub = await readFile(await save('srt'), 'utf8');
    assert.match(sub, /00:00:08,000/);
    assert.ok(!sub.includes('왜'));
    const dest = await save('save');
    const info = JSON.parse(
      execFileSync('ffprobe', ['-loglevel', 'error', '-show_streams', '-show_format', '-of', 'json', dest]),
    );
    assert.ok(info.streams.some((s) => s.codec_type === 'audio' && parseFloat(s.duration) > 7.9));
    assert.ok(info.streams.some((s) => s.width === 720 && s.height === 1280));
    assert.ok(Math.abs(+info.format.duration - 8) < 0.1);
    console.log(
      'export',
      extname(dest),
      info.format.duration,
      info.streams.map((s) => s.codec_name),
    );
    await click('close');
    await $('#openRemix').click();
    await page.keyboard.press('Escape');
    assert.equal(await $('dialog #view').count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
  await rm(tmp, { recursive: true, force: true });
}
