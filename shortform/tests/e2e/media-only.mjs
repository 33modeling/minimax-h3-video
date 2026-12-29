// 작업 JSON 없이 파일만 넣기: 영상을 넣으면 설정을 건드리지 않아도 만들 수 있고, 못 만들 때는 무엇이 더 필요한지 알려 주는지 확인한다. 1280·390px.
// 웹 서버를 열지 않고 요청을 가로채 dist 를 준다. 사용: npm run build && node tests/e2e/media-only.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = process.env.E2E_OUT || mkdtempSync(join(tmpdir(), 'shorts-media-only-'));
const HOST = 'https://shorts.test';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.txt': 'text/plain' };
const file = (name) => join(OUT, name);
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
ff('-f', 'lavfi', '-i', 'color=c=red:s=360x640:r=30:d=2', '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=2', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file('one.mp4'));
ff('-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=30:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file('two.mp4'));
ff('-f', 'lavfi', '-i', 'sine=f=220:r=48000:d=5', '-c:a', 'aac', file('song.m4a'));
ff('-f', 'lavfi', '-i', 'color=c=green:s=360x640', '-frames:v', '1', file('photo.png'));
const probe = (path) => {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', path]));
  const v = j.streams.find((s) => s.codec_type === 'video');
  return { size: `${v.width}x${v.height}`, sound: j.streams.some((s) => s.codec_type === 'audio'), seconds: Number(j.format.duration) };
};
const errors = [];
const outside = [];
let ok = 0;
const step = (t) => console.log(`ok ${++ok} - ${t}`);
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable', headless: true, args: process.env.CHROME_ARGS?.split(' ') || ['--no-sandbox', '--mute-audio'] });
try {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
    await ctx.addInitScript(() => localStorage.setItem('shorts.tourSeen.v1', '1'));
    await ctx.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.protocol === 'blob:') return route.continue();
      if (u.origin !== HOST) {
        outside.push(u.href);
        return route.abort();
      }
      if (u.pathname === '/creative-ai/client.mjs') return route.fulfill({ contentType: 'text/javascript', body: 'export async function getConnection(){return {configured:false,standalone:true};}' });
      if (u.pathname.startsWith('/fonts/')) return route.fulfill({ status: 204, body: '' });
      const path = join(ROOT, 'dist', decodeURIComponent(u.pathname).replace(/^\/shorts\//, '') || 'index.html');
      try {
        await route.fulfill({ contentType: MIME[extname(path)] || 'application/octet-stream', body: await readFile(path) });
      } catch {
        await route.fulfill({ status: 404, body: '' });
      }
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    const message = (re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#messages').innerText), re.source, { timeout: 15000 }).catch(async () => assert.fail(`안내에 ${re} 없음: ${await page.innerText('#messages')}`));
    const ready = () => page.waitForFunction(() => !document.querySelector('#makeBtn').disabled, null, { timeout: 15000 }).catch(async () => assert.fail(`만들기 단추가 켜지지 않음: ${await page.innerText('#messages')}`));
    const off = async () => assert.equal(await page.isDisabled('#makeBtn'), true, '만들 수 없는데 단추가 켜짐');
    const chip = (name) => page.locator(`#chipsMedia li[data-name="${name}"]`);
    await page.goto(HOST + '/shorts/');

    await message(/영상을 넣으면 바로 만들 수 있어요/);
    await off();
    await page.setInputFiles('#mediaFiles', file('song.m4a'));
    await message(/음악만으로는 만들 수 없어요.*2번 칸에 영상을/);
    await off();
    await page.setInputFiles('#mediaFiles', file('photo.png'));
    await message(/그림과 음악만으로는 만들 수 없어요.*2번 칸에 영상을.*이야기 JSON.*prompt/);
    await off();
    await chip('song.m4a').locator('.chip-x').click();
    await message(/그림만으로는 만들 수 없어요/);
    await off();
    await chip('photo.png').locator('.chip-x').click();
    await message(/영상을 넣으면 바로 만들 수 있어요/);
    step(`음악·그림만 있으면 더 필요한 것을 알려 준다 @${width}`);

    // 영상만: 설정을 하나도 바꾸지 않고 만든다
    await page.setInputFiles('#mediaFiles', file('one.mp4'));
    await ready();
    assert.equal(await page.inputValue('#jsonText'), '');
    assert.match(await chip('one.mp4').innerText(), /클립 1/);
    await message(/준비됐어요/);
    const make = async (name) => {
      const [saved] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#makeBtn')]);
      await saved.saveAs(file(name));
      await message(/완성했어요/);
      return probe(file(name));
    };
    const one = await make(`one-${width}.mp4`);
    assert.equal(one.size, '720x1280');
    assert.equal(one.sound, true);
    assert.ok(Math.abs(one.seconds - 2) < 0.1, `영상 길이 ${one.seconds}`);
    assert.doesNotMatch(await page.textContent('#recoveryMessage'), /저장 공간/);
    step(`영상 하나만 넣고 바로 만들기 @${width}`);

    // 새로 고쳐도 넣은 영상이 남고 바로 만들 수 있다
    await page.reload();
    await ready();
    assert.equal(await chip('one.mp4').count(), 1);
    await page.setInputFiles('#mediaFiles', [file('two.mp4'), file('song.m4a')]);
    await page.waitForFunction(() => /3\.0초/.test(document.querySelector('#planSum').textContent), null, { timeout: 15000 });
    await ready();
    assert.match(await chip('two.mp4').innerText(), /클립 2/);
    assert.match(await chip('song.m4a').innerText(), /배경음/);
    const both = await make(`both-${width}.mp4`);
    assert.ok(Math.abs(both.seconds - 3) < 0.1, `영상 길이 ${both.seconds}`);
    step(`새로 고침 뒤에도 남고, 영상 둘과 음악을 이어 만들기 @${width}`);

    // 이미 만든 작업이 있으면 영상 만들기에서 넘긴 영상은 새 작업에서 받는다
    const bytes = [...(await readFile(file('two.mp4')))];
    await page.evaluate(async (list) => {
      const db = await new Promise((done, fail) => {
        const r = indexedDB.open('creative-handoff', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'key' });
        r.onsuccess = () => done(r.result);
        r.onerror = () => fail(r.error);
      });
      await new Promise((done, fail) => {
        const tx = db.transaction('items', 'readwrite');
        tx.objectStore('items').put({ key: 'shorts-video-input', v: 1, from: 'video-maker', at: new Date().toISOString(), title: '받은 영상', file: new File([new Uint8Array(list)], 'sent.mp4', { type: 'video/mp4' }) });
        tx.oncomplete = done;
        tx.onerror = () => fail(tx.error);
      });
      db.close();
      location.hash = '#from=video';
    }, bytes);
    await chip('sent.mp4').waitFor();
    await ready();
    assert.equal(await page.locator('#chipsMedia li').count(), 1, '앞 작업의 영상이 섞임');
    assert.ok((await page.locator('#recoveryLibrary option').count()) >= 3, '앞 작업이 작업 목록에 없음');
    step(`만든 뒤 넘겨받은 영상은 새 작업으로 @${width}`);

    // 설정을 바꾸면 그때 작업 JSON 이 생기고, JSON 을 지워도 영상이 있으니 계속 만들 수 있다
    await page.selectOption('#setFps', '60');
    await page.locator('#chipsJson li').waitFor();
    await ready();
    // 영상을 먼저 넣고 작업 JSON 을 붙인 뒤, 붙인 글이 반영되기 전에 설정을 바꾸거나 만들기를 눌러도 붙인 글대로 된다
    await page.locator('#jsonDetails').evaluate((x) => (x.open = true));
    await page.fill('#jsonText', JSON.stringify({ sources: ['sent.mp4'], resolution: '360x640', quality: 'low' }));
    await page.selectOption('#setFps', '24');
    await ready();
    assert.deepEqual(JSON.parse(await page.inputValue('#jsonText')), { sources: ['sent.mp4'], resolution: '360x640', quality: 'low', fps: 24 });
    await page.fill('#jsonText', JSON.stringify({ sources: ['sent.mp4'], resolution: '540x960', quality: 'low' }));
    assert.equal((await make(`typed-${width}.mp4`)).size, '540x960');
    step(`붙인 JSON 이 바로 쓰인다 @${width}`);
    await page.click('#chipsJson .chip-x');
    await page.waitForFunction(() => !document.querySelector('#chipsJson li'));
    await ready();
    assert.equal(await page.inputValue('#setFps'), '30');
    await chip('sent.mp4').locator('.chip-x').click();
    await message(/영상을 넣으면 바로 만들 수 있어요/);
    await off();
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, '가로 넘침');
    await page.locator('#slots').screenshot({ path: file(`slots-${width}.png`) });
    step(`설정에서 만든 JSON 을 지워도 영상으로 만들 수 있다 @${width}`);
    await ctx.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
  step('페이지 오류·외부 요청 없음');
  console.log(`${ok} passed · ${OUT}`);
} finally {
  await browser.close();
}
