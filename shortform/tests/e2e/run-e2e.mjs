// 웹 e2e: 빌드 결과를 vite preview 로 띄우고 헤드리스 크롬(google-chrome)으로 실제 화면을 끝까지 돌린다.
// 결과 영상은 ffprobe 로 해상도·fps·길이·오디오를 확인하고, 확인용 프레임은 .tmp/e2e/ 에 남긴다.
// AI 서버·Claude 는 tests/e2e/fake-servers.mjs 의 가짜 서버로 대신한다.
// 사용: npm run build && npm run e2e  [-- --only templates,phone,...]
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startH3video, startSglang, startAnthropic, jsonReply } from './fake-servers.mjs';
import { makeZip } from '../fixtures/zip.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.E2E_OUT || join(ROOT, '.tmp/e2e');
const MEDIA = join(ROOT, '.tmp/media');
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const ONLY = arg('only', '');
const PORT = Number(arg('port', 4290));
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const VP = { xl: { width: 1440, height: 900 }, desktop: { width: 1280, height: 900 }, wide: { width: 1400, height: 900 }, phone: { width: 390, height: 844 }, narrow: { width: 320, height: 640 } };
const media = (...names) => names.map((n) => join(MEDIA, n));

mkdirSync(OUT, { recursive: true });
execFileSync('bash', [join(ROOT, 'tests/fixtures/make_media.sh'), MEDIA], { stdio: 'ignore' });
const GEN = join(MEDIA, 'gen.mp4');
if (!existsSync(GEN)) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=orange:s=432x768:r=24:d=4,drawbox=x=116:y=284:w=200:h=200:color=black:t=fill',
    '-f', 'lavfi', '-i', 'sine=f=523:r=32000:d=4', '-ac', '2', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', GEN]);
}
const genMp4 = readFileSync(GEN);
if (!existsSync(join(ROOT, 'dist/index.html'))) execFileSync('npx', ['vite', 'build'], { cwd: ROOT, stdio: 'inherit' });

// vite preview 는 npx 아래 손자 프로세스로 뜬다 → 프로세스 그룹째 끈다
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: ROOT,
  detached: true,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
});
const killServer = () => {
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    /* 이미 끝남 */
  }
};
process.on('exit', killServer);
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('preview 서버가 뜨지 않음')), 20000);
  server.stdout.on('data', (d) => {
    if (String(d).replace(/\x1b\[[0-9;]*m/g, '').includes(`:${PORT}`)) {
      clearTimeout(t);
      res();
    }
  });
});
const BASE = `http://localhost:${PORT}/`;

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const failures = [];
const results = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
  return ok;
};

function probe(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration', '-of', 'json', file]).toString());
  const v = j.streams.find((s) => s.codec_type === 'video') || {};
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const [fn, fd] = String(v.r_frame_rate || '0/1').split('/').map(Number);
  return { w: v.width, h: v.height, vcodec: v.codec_name, acodec: a && a.codec_name, fps: Math.round((fn / fd) * 100) / 100, dur: Number(j.format.duration) };
}

async function newPage(tag, { vp = 'desktop', query = '', tour = false, allow = [] } = {}) {
  const ctx = await browser.newContext({ viewport: VP[vp], acceptDownloads: true, deviceScaleFactor: 1 });
  if (!tour) await ctx.addInitScript(() => localStorage.setItem('shorts.tourSeen.v1', '1'));
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !allow.some((a) => m.text().includes(a))) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(BASE + query);
  return {
    page,
    done: async () => {
      check(errors.length === 0, `${tag}: 콘솔 오류 ${errors.length}개 — ${errors.slice(0, 3).join(' | ')}`);
      await ctx.close();
    },
  };
}

async function loadJob(page, tag, job, files = []) {
  const p = join(OUT, `job-${tag}.json`);
  writeFileSync(p, JSON.stringify(job, null, 2));
  await page.setInputFiles('#jsonFile', p);
  if (files.length) await page.setInputFiles('#mediaFiles', files);
}

async function waitReady(page, tag) {
  try {
    await page.waitForFunction(() => !document.getElementById('makeBtn').disabled, null, { timeout: 30000 });
  } catch {
    throw new Error(`${tag}: 만들기 버튼이 켜지지 않음 — ${await page.locator('#messages').innerText()}`);
  }
}

async function makeAndDownload(page, tag, timeout = 180000) {
  const t0 = Date.now();
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout }).catch(async () => {
      const st = await page.evaluate(() => [document.getElementById('progressText').textContent, document.getElementById('messages').innerText, document.getElementById('failText').textContent]);
      throw new Error(`${tag}: 다운로드 없음 — ${st.join(' | ')}`);
    }),
    page.click('#makeBtn'),
  ]);
  const file = join(OUT, `${tag}.${dl.suggestedFilename().split('.').pop()}`);
  await dl.saveAs(file);
  const info = probe(file);
  results.push(`${tag}: ${info.vcodec} ${info.w}x${info.h} ${info.fps}fps + ${info.acodec || '오디오 없음'} · ${info.dur.toFixed(2)}초 · ${((Date.now() - t0) / 1000).toFixed(1)}초`);
  return { file, info };
}

// 끌어 놓기 흉내: 파일을 숨은 input 으로 페이지에 넣고 DataTransfer 에 담아 drop 이벤트를 보낸다
async function dropFiles(page, files, sel = '#dropZone') {
  await page.evaluate(() => {
    const i = document.createElement('input');
    i.type = 'file';
    i.multiple = true;
    i.id = '__stash';
    i.hidden = true;
    document.body.append(i);
  });
  await page.setInputFiles('#__stash', files);
  await page.evaluate((sel) => {
    const stash = document.getElementById('__stash');
    const dt = new DataTransfer();
    for (const f of stash.files) dt.items.add(f);
    stash.remove();
    const t = document.querySelector(sel);
    t.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
    t.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    t.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, sel);
}
const chips = (page, id) => page.$$eval(`#${id} li`, (ls) => ls.map((l) => l.innerText.replace(/\s+/g, ' ').trim()));
const png = (name, color, size = '320x240') => {
  const f = join(MEDIA, name);
  if (!existsSync(f)) execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=${size}`, '-frames:v', '1', f]);
  return f;
};

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const frame = (file, t, out) => execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=240:-2', out]);

function composeJob(template, extra = {}) {
  const job = {
    template,
    fit: 'blur',
    title: `${template} 템플릿 확인`,
    captions: ['첫 번째 자막입니다', { text: '두 번째 자막', start: 3, end: 5 }, '끝까지 보세요'],
    bgm: 'bgm.m4a',
    bgm_volume: 0.25,
    output: `e2e-${template}.mp4`,
    ...extra,
  };
  if (template === 'montage') job.sources = ['src1.mp4', { path: 'src2.mp4', start: 0.5, end: 2.5 }, 'src3.mp4'];
  else {
    job.base = 'base.mp4';
    job.sources = ['src1.mp4', { path: 'src2.mp4', start: 0.5, end: 2.5 }];
  }
  return job;
}
const composeFiles = (template) => (template === 'montage' ? media('src1.mp4', 'src2.mp4', 'src3.mp4', 'bgm.m4a') : media('base.mp4', 'src1.mp4', 'src2.mp4', 'bgm.m4a'));

// 자동 업로드: Google 로그인 도구·YouTube API 를 가짜로 바꿔 끼운다
async function fakeYoutube(page, seen) {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PUT,OPTIONS', 'access-control-expose-headers': 'Location' };
  await page.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'text/javascript', body: `window.google={accounts:{oauth2:{initTokenClient:(c)=>({requestAccessToken:()=>setTimeout(()=>c.callback({access_token:'e2e-token',expires_in:3600,scope:'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly'}),10)}),revoke:(t,cb)=>cb&&cb()}}};` }));
  await page.route('https://www.googleapis.com/youtube/v3/channels**', (r) => r.request().method() === 'OPTIONS' ? r.fulfill({ status: 204, headers: cors }) : r.fulfill({ headers: cors, json: { items: [{ id: 'UC1', snippet: { title: '시험 채널' } }] } }));
  await page.route('https://www.googleapis.com/upload/youtube/v3/videos**', async (r) => {
    const q = r.request();
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (q.method() === 'POST') { seen.init = { auth: q.headers()['authorization'], body: q.postDataJSON() }; return r.fulfill({ status: 200, headers: { ...cors, Location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=e2e' } }); }
    seen.bytes = (q.postDataBuffer() || Buffer.alloc(0)).length;
    return r.fulfill({ headers: cors, json: { id: 'e2eVid', status: { privacyStatus: seen.init?.body?.status?.privacyStatus || 'private', uploadStatus: 'uploaded' } } });
  });
}

const scenarios = {
  // 템플릿 4종(데스크톱): MP4 H.264+AAC 720x1280, 3.5초 프레임을 한 줄로 모아 둔다
  async templates() {
    const frames = [];
    for (const t of ['cutaway', 'split', 'pip', 'montage']) {
      const { page, done } = await newPage(`templates-${t}`);
      await loadJob(page, t, composeJob(t), composeFiles(t));
      await waitReady(page, t);
      const { file, info } = await makeAndDownload(page, `desktop-${t}`);
      check(info.vcodec === 'h264' && info.acodec === 'aac' && info.w === 720 && info.h === 1280 && Math.abs(info.dur - 8) < 0.2, `${t}: 결과 형식 이상 ${JSON.stringify(info)}`);
      const f = join(OUT, `f-${t}.png`);
      frame(file, 3.5, f);
      frames.push(f);
      check((await page.locator('#statusBox li.done').count()) >= 4, `${t}: 단계 표시에 완료 체크가 없음`);
      if (t === 'cutaway') await page.screenshot({ path: join(OUT, 'desktop-done.png') });
      await done();
    }
    execFileSync('ffmpeg', ['-y', '-v', 'error', ...frames.flatMap((f) => ['-i', f]), '-filter_complex', `hstack=${frames.length}`, join(OUT, 'templates-strip.png')]);
  },

  // 폰 390: 업로드→만들기→다운로드 + 가로 넘침. 320: 패널을 다 연 상태에서 넘침
  async phone() {
    const { page, done } = await newPage('phone', { vp: 'phone' });
    await loadJob(page, 'phone', composeJob('cutaway'), composeFiles('cutaway'));
    await waitReady(page, 'phone');
    const { info } = await makeAndDownload(page, 'phone-cutaway');
    check(info.w === 720 && info.h === 1280 && info.acodec, `phone: 결과 이상 ${JSON.stringify(info)}`);
    await page.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
    check((await overflow(page)) <= 0, `phone 390: 가로 넘침 ${await overflow(page)}px`);
    await page.screenshot({ path: join(OUT, 'phone-done.png'), fullPage: true });
    await done();
    const n = await newPage('narrow', { vp: 'narrow' });
    await loadJob(n.page, 'narrow', composeJob('pip'), composeFiles('pip'));
    await waitReady(n.page, 'narrow');
    await n.page.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
    await n.page.selectOption('#setResolution', 'custom');
    await n.page.selectOption('#setFit', 'crop');
    await n.page.check('input[name=aiMode][value=sglang]');
    await n.page.waitForTimeout(200);
    check((await overflow(n.page)) <= 0, `narrow 320: 가로 넘침 ${await overflow(n.page)}px`);
    await n.done();
  },

  // 표지 PNG: 고른 프레임 + 제목(자막 모양 설정). 1440·390·320px 에서 숏폼·유튜브 크기와 빨간 제목 위치를 본다
  async cover() {
    for (const vp of ['xl', 'phone', 'narrow']) {
      const { page, done } = await newPage(`cover-${vp}`, { vp }); // 허브 글꼴·creative-ai 는 vite.config.js 의 hub-shared-files 가 내준다
      await loadJob(page, `cover-${vp}`, composeJob('cutaway', { caption_style: { position: 'top', color: '#ff0000', border_color: '#000000', border_width: 4 } }), composeFiles('cutaway'));
      await waitReady(page, `cover-${vp}`);
      check((await page.inputValue('#coverTitle')) === 'cutaway 템플릿 확인', `cover ${vp}: 제목이 작업 JSON 에서 채워지지 않음`);
      await page.locator('#scrub').evaluate((x) => { x.value = '400'; x.dispatchEvent(new Event('input', { bubbles: true })); });
      const pixels = () => page.evaluate(async () => {
        const img = document.getElementById('coverPreview');
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data;
        const prev = window.__coverBare; window.__coverBare = d;
        if (!prev || prev.length !== d.length) return null;
        // 제목 없는 표지와 비교해 바뀐 빨간 픽셀이 어디에 있는지 센다
        let top = 0, rest = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 220 && d[i + 1] < 40 && d[i + 2] < 40 && Math.abs(d[i + 1] - prev[i + 1]) + Math.abs(d[i + 2] - prev[i + 2]) + Math.abs(d[i] - prev[i]) > 30) ((i / 4 / c.width) < c.height * 0.35 ? top++ : rest++);
        return { top, rest };
      });
      for (const [size, w, h] of [['shorts', 1080, 1920], ['youtube', 1280, 720]]) {
        await page.selectOption('#coverSize', size);
        let red = null;
        for (const title of ['', '표지 제목 확인']) {
          await page.fill('#coverTitle', title);
          const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#coverExport')]);
          const file = join(OUT, `cover-${vp}-${size}${title ? '' : '-bare'}.png`);
          await dl.saveAs(file);
          const info = probe(file);
          check(dl.suggestedFilename() === `cover-${w}x${h}.png` && info.w === w && info.h === h, `cover ${vp} ${size}: 크기 이상 ${JSON.stringify(info)} ${dl.suggestedFilename()}`);
          await page.waitForFunction((s) => document.getElementById('coverPreview').dataset.size === s, size);
          red = await pixels();
        }
        check(red && red.top > 100 && red.rest < red.top / 20, `cover ${vp} ${size}: 빨간 제목이 위쪽에 없음 ${JSON.stringify(red)}`);
      }
      check((await page.locator('#coverMessage').textContent()).includes('1280×720'), `cover ${vp}: 완료 안내 없음`);
      check((await overflow(page)) <= 0, `cover ${vp}: 가로 넘침 ${await overflow(page)}px`);
      const box = await page.locator('#coverExport').boundingBox();
      check(box && box.height >= 44, `cover ${vp}: 버튼 높이 44px 미만`);
      check((await page.locator('#coverTitle').evaluate((x) => parseFloat(getComputedStyle(x).fontSize))) >= 16, `cover ${vp}: 입력 글자 16px 미만`);
      await page.locator('#coverTools').screenshot({ path: join(OUT, `cover-ui-${vp}.png`) });
      await done();
    }
  },

  // 해상도 프리셋·직접 입력 + fps·품질 선택이 JSON 과 결과에 반영되는지
  async presets() {
    const { page, done } = await newPage('presets');
    await loadJob(page, 'presets', composeJob('split', { output: 'square.mp4' }), composeFiles('split'));
    await waitReady(page, 'presets');
    await page.selectOption('#setResolution', '1080x1080');
    await page.selectOption('#setFps', '24');
    await page.selectOption('#setQuality', 'low');
    await waitReady(page, 'presets');
    const txt = await page.inputValue('#jsonText');
    check(/"resolution": "1080x1080"/.test(txt) && /"fps": 24/.test(txt) && /"quality": "low"/.test(txt), 'presets: 화면 설정이 JSON 에 안 들어감');
    const a = await makeAndDownload(page, 'preset-1080x1080');
    check(a.info.w === 1080 && a.info.h === 1080 && Math.abs(a.info.fps - 24) < 0.1, `presets: 1080x1080@24 아님 ${JSON.stringify(a.info)}`);
    await page.selectOption('#setResolution', 'custom');
    await page.fill('#setResolutionCustom', '600 x 1000');
    await page.press('#setResolutionCustom', 'Enter');
    await page.locator('#setFps').focus();
    await waitReady(page, 'presets-custom');
    const b = await makeAndDownload(page, 'preset-600x1000');
    check(b.info.w === 600 && b.info.h === 1000, `presets: 직접 입력 600x1000 아님 ${JSON.stringify(b.info)}`);
    await page.selectOption('#setResolution', 'custom');
    await page.fill('#setResolutionCustom', '541x960');
    await page.press('#setResolutionCustom', 'Enter');
    await page.locator('#setFps').focus();
    await page.waitForTimeout(300);
    check(/짝수/.test(await page.locator('#messages').innerText()), 'presets: 홀수 해상도 오류 문구 없음');
    await done();
  },

  // 취소 버튼: 인코딩 중 취소 → 다운로드 없음, 다시 만들 수 있음
  async cancel() {
    const { page, done } = await newPage('cancel');
    await loadJob(page, 'cancel', composeJob('cutaway', { resolution: '1080x1920' }), composeFiles('cutaway'));
    await waitReady(page, 'cancel');
    let downloaded = false;
    page.on('download', () => (downloaded = true));
    await page.click('#makeBtn');
    await page.waitForFunction(() => /프레임/.test(document.getElementById('progressText').textContent), null, { timeout: 30000 });
    await page.click('#cancelBtn');
    await page.waitForFunction(() => !document.getElementById('makeBtn').disabled, null, { timeout: 15000 });
    await page.waitForTimeout(500);
    const msg = await page.locator('#messages').innerText();
    check(!downloaded && /취소/.test(msg), `cancel: 취소가 안 됨 (다운로드 ${downloaded}, ${msg})`);
    await done();
  },

  // 잘못된 JSON → 한국어 오류
  async invalid() {
    const { page, done } = await newPage('invalid');
    await page.click('#jsonDetails summary');
    await page.fill('#jsonText', '{ "base": "base.mp4", ');
    await page.waitForTimeout(700);
    check(/JSON 문법 오류: .*(1줄 \d+번째 글자|중간에 끝났어요)/.test(await page.locator('#messages').innerText()), `invalid: 문법 오류 위치를 쉬운 말로 안 알림 — ${await page.locator('#messages').innerText()}`);
    await page.fill('#jsonText', '{ "base": "base.mp4", "template": "zoom", "tittle": "x" }');
    await page.waitForTimeout(700);
    const m = await page.locator('#messages').innerText();
    check(/중 하나여야 합니다/.test(m) && /혹시 'title'/.test(m), `invalid: 스키마 오류 문구 이상 — ${m}`);
    await page.fill('#jsonText', '{ "base": "base.mp4" }');
    await page.waitForTimeout(700);
    check(/2번 칸\(내 영상·그림·음악\)에 같이 넣어/.test(await page.locator('#messages').innerText()), 'invalid: 빠진 파일 안내 없음');
    check((await chips(page, 'chipsMedia')).some((c) => /base\.mp4 빠짐/.test(c)), 'invalid: 빠진 파일이 2번 칸에 빨간 칩으로 안 나옴');
    await done();
  },

  // 설정 내보내기 → 새 화면에서 불러오기 왕복
  async roundtrip() {
    const a = await newPage('roundtrip-a');
    await loadJob(a.page, 'roundtrip', composeJob('cutaway'), composeFiles('cutaway'));
    await waitReady(a.page, 'roundtrip');
    // 템플릿 카드: 누르기 + 키보드(라디오 묶음이라 화살표로 옮김)
    await a.page.click('#setTemplate label:has(input[value=split])');
    await a.page.focus('#setTemplate input[value=split]');
    await a.page.keyboard.press('ArrowRight');
    await a.page.waitForTimeout(200);
    check(/"template": "pip"/.test(await a.page.inputValue('#jsonText')) && (await a.page.evaluate(() => document.activeElement.value)) === 'pip', 'roundtrip: 템플릿 카드 키보드 선택이 JSON 에 안 들어감');
    await a.page.selectOption('#setFit', 'crop');
    await a.page.selectOption('#setResolution', '1080x1350');
    const [dl] = await Promise.all([a.page.waitForEvent('download'), a.page.click('#exportBtn')]);
    const p = join(OUT, 'exported.json');
    await dl.saveAs(p);
    const ex = JSON.parse(readFileSync(p, 'utf8'));
    check(ex.template === 'pip' && ex.fit === 'crop' && ex.resolution === '1080x1350' && ex.base === 'base.mp4' && ex.captions.length === 3, `roundtrip: 내보낸 JSON 이상 ${JSON.stringify(ex).slice(0, 200)}`);
    await a.done();
    const b = await newPage('roundtrip-b');
    await b.page.setInputFiles('#importFile', p);
    await b.page.waitForTimeout(300);
    const v = await b.page.evaluate(() => [document.querySelector('input[name=tpl]:checked').value, document.getElementById('setFit').value, document.getElementById('setResolution').value]);
    check(v.join() === 'pip,crop,1080x1350', `roundtrip: 불러온 설정 이상 ${v}`);
    await b.done();
  },

  // AI: h3video 웹 서버(진행률 있음) → 생성 → 합성 → 다운로드, 같은 명세 다시 만들기는 생성 재사용
  async recovery() {
    const fake=await startH3video(genMp4);const {page,done}=await newPage('saved-recovery');
    const job={scenes:[{prompt:'First scene',duration:4},{prompt:'Second scene',duration:4},{prompt:'Third scene',duration:4}],backend:'h3video',server:fake.url,poll:0.2,ratio:'9:16',resolution:'432x768',fps:24,title:'Saved story',output:'recovery.mp4'};
    await loadJob(page,'saved-recovery',job);await waitReady(page,'saved-recovery');await page.click('#makeBtn');await page.locator('.sc-id code').first().waitFor();await page.click('#pauseBtn');await page.waitForFunction(()=>!document.querySelector('#makeBtn').disabled);check(fake.log.filter(x=>x.kind==='submit').length===1,'pause must finish and preserve the current scene');
    await page.reload();await waitReady(page,'saved-recovery-reloaded');check((await page.locator('#recoveryMessage').textContent()).includes('1개'),'finished scene was not restored');job.scenes[1].prompt='Edited second scene';job.captions=['Edited caption'];await loadJob(page,'saved-recovery-edited',job);await waitReady(page,'saved-recovery-edited');await makeAndDownload(page,'saved-recovery-output');check(fake.log.filter(x=>x.kind==='submit').length===3,'saved first scene must be reused; only two remaining scenes should be requested');
    await page.reload();await waitReady(page,'saved-recovery-completed');check(!(await page.locator('#resultBox').isHidden()),'saved output should reopen');check((await page.locator('#recoveryMessage').textContent()).includes('3개'),'all finished scenes should restore');await makeAndDownload(page,'saved-recovery-again');check(fake.log.filter(x=>x.kind==='submit').length===3,'reload must not regenerate completed scenes');await done();fake.close();
  },
  async ai_h3video() {
    const fake = await startH3video(genMp4);
    const { page, done } = await newPage('ai-h3');
    const job = { prompt: 'A cat jumps over a fence', duration: 4, ratio: '9:16', title: 'AI 고양이', captions: ['노을', '점프!'], backend: 'h3video', server: fake.url, poll: 0.2, output: 'ai-cat.mp4', gen_size: 576 };
    await loadJob(page, 'ai-h3', job);
    await waitReady(page, 'ai-h3');
    await page.evaluate(() => {
      window.__seen = new Set();
      new MutationObserver(() => {
        document.querySelectorAll('#statusBox li.now .lbl').forEach((x) => window.__seen.add(x.textContent));
        if (document.querySelector('.sc-bar:not(.indeterminate) > div[style*="40%"]')) window.__seen.add('bar40');
        if (/⏳ \d+% 생성 중/.test(document.title)) window.__seen.add('title');
      }).observe(document.getElementById('statusBox'), { subtree: true, childList: true, characterData: true, attributes: true });
      new MutationObserver(() => {   // 진행 줄에 서버 상태가 영어(running·queued)로 나오면 안 된다
        const t = document.getElementById('progressText').textContent;
        if (/running|queued|in_progress|pending/.test(t)) window.__seen.add('english:' + t);
        if (/AI 장면 1\/1 · 생성 중/.test(t)) window.__seen.add('ko-progress');
      }).observe(document.getElementById('progressText'), { subtree: true, childList: true, characterData: true });
    });
    const { info } = await makeAndDownload(page, 'ai-h3video');
    check(info.w === 720 && info.h === 1280 && info.acodec, `ai_h3video: 결과 이상 ${JSON.stringify(info)}`);
    const seen = await page.evaluate(() => [...window.__seen]);
    const sub = fake.log.find((x) => x.kind === 'submit');
    const f = Object.fromEntries(sub.fields.map((x) => [x.name, x.value]));
    check(f.prompt === job.prompt && f.seconds === '4' && f.aspect_ratio === '9:16', `ai_h3video: 요청 필드 이상 ${JSON.stringify(f)}`);
    check(f.size === '576', `ai_h3video: 생성 크기(gen_size)를 h3video 서버에 안 보냄 ${JSON.stringify(f)}`);
    check(seen.includes('ko-progress') && !seen.some((s) => s.startsWith('english:')), `ai_h3video: 진행 줄 상태가 한국어가 아님 ${seen}`);
    check(seen.some((s) => s.startsWith('대기열')) && seen.some((s) => s.startsWith('생성 중')) && seen.includes('bar40') && seen.includes('title'), `ai_h3video: 단계·진행률 표시 이상 ${seen}`);
    check((await page.locator('.sc-id code').innerText()) === 'job1', 'ai_h3video: 작업 ID 표시 없음');
    check(/완료/.test(await page.locator('.scene-card .badge').innerText()), 'ai_h3video: 장면 카드가 완료로 안 바뀜');
    await page.screenshot({ path: join(OUT, 'ai-done.png') });
    const before = fake.log.filter((x) => x.kind === 'submit').length;
    await makeAndDownload(page, 'ai-h3video-again');
    check(fake.log.filter((x) => x.kind === 'submit').length === before, 'ai_h3video: 다시 만들 때 생성을 또 요청함');
    await done();
    fake.close();
  },

  // JSON 한번에: 동화책 콘티 JSON(숏폼 명세 아님) + 쪽 그림 → 장면 수·길이를 알아서 → 쪽마다 첫 프레임으로 생성 → 합성
  async ai_story() {
    const fake = await startH3video(genMp4);
    const { page, done } = await newPage('ai-story');
    for (const [n, c] of [['page-01', 'red'], ['page-02', 'green'], ['page-03', 'blue'], ['extra-99', 'white']]) {
      const f = join(MEDIA, `${n}.png`);
      if (!existsSync(f)) execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${c}:s=320x240`, '-frames:v', '1', f]);
    }
    await page.locator('#aiPanel summary').click();
    await page.fill('#aiServer', fake.url);
    await page.locator('#aiServer').dispatchEvent('change');
    const conti = { guide: 'g', opts: { ratio: '4:3' }, book: { title: '토토의 우산', style: { prompt: 'watercolor' }, characters: [{ name: 'Toto', prompt: 'a hedgehog' }],
      cover: { scene: 'Toto waves' }, pages: [
        { page: 1, text: '숲 가장자리에 아기 고슴도치 토토가 살았어요.\n토토는 늘 혼자 놀았어요.', shot: 'wide', characters: ['Toto'], scene: 'Toto sits alone' },
        { page: 2, text: '같이 쓰자!', characters: ['Toto'], scene: 'Toto smiles' },
        { page: 3, text: '', characters: [], scene: 'A rainbow' }] } };
    await loadJob(page, 'ai-story', conti, media('extra-99.png', 'page-03.png', 'page-01.png', 'page-02.png'));
    await waitReady(page, 'ai-story');
    const msg = await page.locator('#messages').innerText();
    check(/동화책 콘티 → 숏폼: 토토의 우산 · 장면 3개 · 합계 21초\(쪽 글 읽는 시간\) · 그림 3장 연결 · 쓰지 않는 그림: extra-99\.png/.test(msg), `ai_story: 안내 이상 ${msg}`);
    const spec = JSON.parse(await page.locator('#jsonText').inputValue());
    check(spec.scenes.map((x) => `${x.image}:${x.duration}`).join(',') === 'page-01.png:10,page-02.png:5,page-03.png:6' && spec.ratio === '4:3', `ai_story: 명세 이상 ${JSON.stringify(spec.scenes)}`);
    const list = (await chips(page, 'chipsMedia')).join(' / ');
    check(!spec.sources && /extra-99\.png 쓰지 않음/.test(list), `ai_story: 안 쓰는 그림이 참고로 붙거나 '쓰지 않음' 표시가 없음 ${list}`);
    check(/page-01\.png 장면 1 첫 프레임/.test(list) && /page-03\.png 장면 3 첫 프레임/.test(list), `ai_story: 파일 칩 역할 이상 ${list}`);
    check(/이야기 JSON → 장면 3개/.test((await chips(page, 'chipsJson')).join()), 'ai_story: 1번 칸에 이야기 JSON 표시 없음');
    await page.screenshot({ path: join(OUT, 'ai-story-ready.png') });
    const { info } = await makeAndDownload(page, 'ai-story', 240000);
    check(info.w === 720 && info.h === 1280 && info.acodec, `ai_story: 결과 이상 ${JSON.stringify(info)}`);
    const subs = fake.log.filter((x) => x.kind === 'submit').map((x) => Object.fromEntries(x.fields.map((f) => [f.name, f.filename || f.value])));
    check(subs.map((f) => `${f.first_image}:${f.seconds}:${f.aspect_ratio}`).join(',') === 'page-01.png:10:4:3,page-02.png:5:4:3,page-03.png:6:4:3', `ai_story: 요청 이상 ${JSON.stringify(subs.map((f) => [f.first_image, f.seconds, f.aspect_ratio]))}`);
    check(subs.every((f) => !f.ref_images) && /<d>\[Korean\] 숲 가장자리에/.test(subs[0].prompt), 'ai_story: 참조가 섞이거나 내레이션이 없음');
    await done();
    fake.close();
  },

  // AI: 진행률 없음 + 상태 조회 503 한 번(재시도 표시) → 결국 완료
  async ai_flaky() {
    const fake = await startH3video(genMp4);
    const { page, done } = await newPage('ai-flaky', { allow: ['503'] });
    await loadJob(page, 'ai-flaky', { prompt: 'NOPROG FLAKY dog runs', duration: 4, backend: 'h3video', server: fake.url, poll: 0.2 });
    await waitReady(page, 'ai-flaky');
    await page.evaluate(() => {
      window.__seen = new Set();
      new MutationObserver(() => {
        if (document.querySelector('.sc-bar.indeterminate')) window.__seen.add('indeterminate');
        const r = document.querySelector('.sc-retry')?.textContent;
        if (r) window.__seen.add(r);
      }).observe(document.getElementById('statusBox'), { subtree: true, childList: true, characterData: true, attributes: true });
    });
    await makeAndDownload(page, 'ai-flaky');
    const seen = await page.evaluate(() => [...window.__seen]);
    check(seen.includes('indeterminate') && seen.includes('재시도 중(1/5)'), `ai_flaky: 불확정 막대·재시도 표시 없음 ${seen}`);
    await done();
    fake.close();
  },

  // AI: 서버 생성 실패 → 한국어 설명 + 다시 시도 버튼
  async ai_fail() {
    const fake = await startH3video(genMp4);
    const { page, done } = await newPage('ai-fail');
    await loadJob(page, 'ai-fail', { prompt: 'FAIL please', duration: 4, backend: 'h3video', server: fake.url, poll: 0.2 });
    await waitReady(page, 'ai-fail');
    await page.click('#makeBtn');
    await page.waitForSelector('#failBox:not([hidden])', { timeout: 20000 });
    const t = await page.locator('#failText').innerText();
    check(/CUDA out of memory/.test(t) && /다시 시도하세요/.test(t), `ai_fail: 실패 설명 이상 — ${t}`);
    check((await page.locator('#statusBox li.fail').count()) === 1 && (await page.locator('#retryBtn').isVisible()), 'ai_fail: 실패 단계·다시 시도 버튼 없음');
    check(/실패/.test(await page.title()), 'ai_fail: 문서 제목에 실패 표시 없음');
    await done();
    fake.close();
  },

  // AI: SGLang 직접 — 소스 있으면 ref2va 주소로(data: URI 참조), 없으면 fl2va 주소로. 취소하면 DELETE.
  async ai_sglang() {
    const fl = await startSglang(genMp4);
    const ref = await startSglang(genMp4);
    const { page, done } = await newPage('ai-sglang');
    await loadJob(page, 'ai-sg-ref', { prompt: 'Use <Video 1> as motion reference, neon rooftop', sources: ['src1.mp4'], duration: 4, backend: 'sglang', server: fl.url, ref_server: ref.url, poll: 0.2, gen_size: 576 }, media('src1.mp4'));
    await waitReady(page, 'ai-sg-ref');
    await makeAndDownload(page, 'ai-sglang-ref');
    const sub = ref.log.find((x) => x.kind === 'submit');
    check(sub && sub.body.task === 'ref2va' && sub.body.conditions[0].type === 'video' && sub.body.conditions[0].uri.startsWith('data:video/mp4;base64') && sub.body.target.short_edge === 576 && !fl.log.length,
      `ai_sglang: ref2va 라우팅·요청 이상 ${JSON.stringify(sub)} / fl=${fl.log.length}`);
    await page.setInputFiles('#mediaFiles', []);
    await loadJob(page, 'ai-sg-t2v', { prompt: 'a quiet lake at dawn', duration: 4, backend: 'sglang', server: fl.url, ref_server: ref.url, poll: 0.5 });
    await waitReady(page, 'ai-sg-t2v');
    await page.click('#makeBtn');
    await page.waitForSelector('.sc-id:not([hidden])', { timeout: 10000 });
    await page.click('#cancelBtn');
    await page.waitForFunction(() => !document.getElementById('makeBtn').disabled, null, { timeout: 10000 });
    await page.waitForTimeout(300);
    const s2 = fl.log.find((x) => x.kind === 'submit');
    check(s2 && s2.body.task === 't2va' && s2.body.conditions.length === 0, `ai_sglang: t2va 요청 이상 ${JSON.stringify(s2)}`);
    check(fl.log.some((x) => x.kind === 'delete'), 'ai_sglang: 취소 때 DELETE 를 안 보냄');
    // 취소는 '실패'가 아니라 '취소'로, 만들던 장면 카드도 '취소됨'으로 (전에는 '생성 중'·남은 시간이 멈춘 채 남았다)
    const st = await page.locator('#statusBox').innerText();
    check(/— 취소/.test(st) && !/— 실패/.test(st) && /취소됨/.test(await page.locator('.scene-card .badge').innerText()), `ai_sglang: 취소 표시 이상 — ${st}`);
    await done();
    fl.close();
    ref.close();
  },

  // AI: JSON 에 server 만 있고 backend 가 없으면(examples/scenes.json) CLI 처럼 서버에 물어 판별 → SGLang 이면 /v1/videos
  async ai_auto() {
    const fl = await startSglang(genMp4);
    // 판별용 GET /api/spec 의 404 는 브라우저가 콘솔에 남긴다(SGLang 에는 그 경로가 없음 — ai_flaky 의 503 과 같은 경우)
    const { page, done } = await newPage('ai-auto', { allow: ['404'] });
    await loadJob(page, 'ai-auto', { scenes: [{ prompt: 'Coffee pours into a cup', duration: 4 }], ratio: '9:16', server: fl.url, poll: 0.2, output: 'auto.mp4' });
    await waitReady(page, 'ai-auto');
    await makeAndDownload(page, 'ai-auto');
    check(fl.log.some((x) => x.kind === 'submit' && x.body.task === 't2va'), `ai_auto: SGLang 에 요청이 안 감 ${JSON.stringify(fl.log)}`);
    await done();
    fl.close();
  },

  // Claude 기획: 가짜 엔드포인트, 1차 응답이 검증 실패 → 오류를 붙여 1회 재요청 → 성공 (구조화 출력, CLI 와 같은 요청)
  async claude() {
    const bad = jsonReply({ prompt: 'x', template: 'zoom', captions: ['a'] });
    const good = jsonReply({ scenes: [{ prompt: 'Coffee pours into a cup, morning light', duration: 5 }], ratio: '9:16', title: '아침 커피', captions: ['커피를 내리고'], template: 'montage' });
    const fake = await startAnthropic([bad, good]);
    const { page, done } = await newPage('claude', { query: `?anthropic_base=${encodeURIComponent(fake.url)}` });
    await page.click('#claudePanel summary');
    await page.fill('#idea', '아침 커피 루틴 15초');
    await page.fill('#apiKey', 'sk-ant-test-123');
    await page.setInputFiles('#mediaFiles', media('src1.mp4'));
    await page.click('#planBtn');
    await page.waitForFunction(() => /채웠어요|실패|오류|연결/.test(document.getElementById('planOut').textContent), null, { timeout: 30000 });
    const out = await page.locator('#planOut').innerText();
    const txt = await page.inputValue('#jsonText');
    check(/시도 2회/.test(out) && /아침 커피/.test(txt), `claude: 결과 이상 — ${out}`);
    const [r1, r2] = fake.log;
    check(r1 && r1.headers['anthropic-dangerous-direct-browser-access'] === 'true' && r1.headers['x-api-key'] === 'sk-ant-test-123' && r1.body.model === 'claude-opus-5-5' &&
        r1.body.output_config.format.type === 'json_schema' && !r1.body.tools && !r1.body.tool_choice && r1.body.fallbacks === 'default' &&
        r1.headers['anthropic-beta'] === 'server-side-fallback-2026-07-01',
      'claude: 요청 헤더·모델·구조화 출력 이상');
    check(r1 && r1.body.messages[0].content.some((b) => b.type === 'image'), 'claude: 소스 프레임 이미지가 안 감');
    const last = r2 && r2.body.messages.at(-1);
    check(last && last.role === 'user' && last.content[0].type === 'text' && /검증에 실패/.test(last.content[0].text) && r2.body.messages.at(-2).role === 'assistant',
      'claude: 재요청에 오류 문장이 안 붙음');
    // 키는 저장하지 않는다: 입력·기획 뒤에도 두 저장소 어디에도 키가 없어야 한다
    const keyLeft = () => page.evaluate(() => [sessionStorage, localStorage].some((s) => Object.keys(s).some((k) => /sk-ant-test|sk-test/.test(s.getItem(k) || '')) || s.getItem('shorts.anthropicKey') !== null));
    check(!(await keyLeft()), 'claude: 키가 저장소에 남음');
    await page.click('#keyClear');
    check((await page.inputValue('#apiKey')) === '', 'claude: 키 지우기 안 됨');
    await page.fill('#apiKey', 'sk-ant-test-123');
    await page.evaluate(() => localStorage.setItem('shorts.anthropicKey', 'sk-ant-old'));   // 예전 판이 남긴 키 → 열 때 지워져야 한다
    await page.reload();
    await page.waitForSelector('#apiKey', { state: 'attached' });
    await page.waitForFunction(() => document.querySelector('#planBtn')?.textContent);
    check((await page.inputValue('#apiKey')) === '' && !(await keyLeft()) && (await page.evaluate(() => localStorage.getItem('shorts.anthropicKey'))) === null, 'claude: 새로고침 뒤 키 칸이 비지 않거나 저장소에 키가 남음');
    await done();
    fake.close();
  },

  // 입력 칸 3·4: 첫 프레임 이미지 → JSON image, 참조 이미지·영상 → JSON sources (CLI --image / --ref 와 같음)
  async slots() {
    const { page, done } = await newPage('slots');
    await page.click('#jsonDetails summary');
    await page.fill('#jsonText', JSON.stringify({ prompt: 'a cat jumps over a fence', duration: 6 }));
    await page.dispatchEvent('#jsonText', 'input');
    await page.waitForTimeout(600);
    const [img] = media('first.png');
    await page.setInputFiles('#firstImage', img);
    await page.setInputFiles('#refFiles', media('src1.mp4', 'src2.mp4'));
    await page.waitForTimeout(400);
    const j = JSON.parse(await page.inputValue('#jsonText'));
    check(j.image === 'first.png', `slots: JSON image ${j.image}`);
    check(JSON.stringify(j.sources) === JSON.stringify(['src1.mp4', 'src2.mp4']), `slots: JSON sources ${JSON.stringify(j.sources)}`);
    const roles = await chips(page, 'chipsRefs');
    check(roles.some((r) => /src1\.mp4 AI 참고 1/.test(r)), `slots: 4번 칸 역할 ${roles.join(' / ')}`);
    check((await chips(page, 'chipsImage')).some((r) => /first\.png 첫 장면 그림/.test(r)), 'slots: 3번 칸 역할 이상');
    // × 로 빼면 JSON 에서도 지운다
    await page.click('#chipsRefs li[data-name="src1.mp4"] .chip-x');
    await page.click('#chipsImage li[data-name="first.png"] .chip-x');
    await page.waitForTimeout(300);
    const k = JSON.parse(await page.inputValue('#jsonText'));
    check(k.image === undefined && JSON.stringify(k.sources) === JSON.stringify(['src2.mp4']), `slots: 뺀 파일이 JSON 에 남음 ${JSON.stringify(k)}`);
    // AI 가 아닌 작업 JSON: 4번 칸에 그림을 놓아도 클립(sources)으로 넣지 않는다 (전에는 '읽을 수 없는 형식'으로 만들기가 막혔다)
    await page.fill('#jsonText', JSON.stringify({ base: 'base.mp4', sources: ['src1.mp4'], title: '그림 참고' }));
    await page.dispatchEvent('#jsonText', 'input');
    await page.waitForTimeout(600);
    await page.setInputFiles('#mediaFiles', media('base.mp4', 'src1.mp4'));
    await page.setInputFiles('#refFiles', media('first.png'));
    await waitReady(page, 'slots-non-ai');
    const n = JSON.parse(await page.inputValue('#jsonText'));
    check(JSON.stringify(n.sources) === JSON.stringify(['src1.mp4']), `slots: AI 가 아닌데 그림이 sources 에 들어감 ${JSON.stringify(n.sources)}`);
    check(/AI로 장면을 만들 때/.test(await page.locator('#dropNote').innerText()), 'slots: 4번 칸 그림 안내 없음');
    check(!/읽을 수 없는/.test(await page.locator('#messages').innerText()), 'slots: 그림을 클립으로 읽으려 함');
    await done();
  },

  // 둘러보기(320 폭): 저절로 안 뜨고 '처음이세요?' 안내로 연다 → 말풍선이 화면 안, 키보드 조작, Esc, 다시 안 뜸 + 도움말 예시 불러오기
  async tour() {
    const { page, done } = await newPage('tour', { vp: 'narrow', tour: true });
    await page.waitForTimeout(800);
    check((await page.locator('.tour-box').count()) === 0, 'tour: 처음 열 때 둘러보기가 저절로 뜸');
    check(await page.locator('#tourHint').isVisible(), 'tour: 처음이세요? 안내가 안 보임');
    await page.screenshot({ path: join(OUT, 'hint-320.png') });
    await page.click('#tourHintGo');
    await page.waitForSelector('.tour-box', { timeout: 5000 });
    const total = Number((await page.locator('.tour-count').innerText()).split('/')[1]);
    check(total >= 6, `tour: 단계 수 ${total}`);
    for (let i = 0; i < total; i++) {
      await page.waitForTimeout(80);
      const r = await page.evaluate(() => {
        const b = document.querySelector('.tour-box').getBoundingClientRect();
        return { l: b.left, r: b.right, t: b.top, b: b.bottom, vw: document.documentElement.clientWidth, vh: innerHeight, n: document.querySelector('.tour-count').textContent };
      });
      check(r.l >= 0 && r.r <= r.vw && r.t >= 0 && r.b <= r.vh, `tour: ${r.n} 말풍선이 화면 밖 ${JSON.stringify(r)}`);
      if (i === 1) await page.screenshot({ path: join(OUT, 'tour-320.png') });
      if (i < total - 1) await page.keyboard.press('ArrowRight');
    }
    await page.keyboard.press('Escape');
    check((await page.locator('.tour-box').count()) === 0, 'tour: Esc 로 안 닫힘');
    await page.reload();
    await page.waitForTimeout(800);
    check((await page.locator('.tour-box').count()) === 0 && !(await page.locator('#tourHint').isVisible()), 'tour: 한 번 본 뒤에도 둘러보기·안내가 다시 뜸');
    await page.click('#helpBtn');
    await page.locator('#helpExamples .example').nth(1).click();
    await page.waitForTimeout(300);
    check(/tabby cat/.test(await page.inputValue('#jsonText')), 'tour: 도움말 예시 불러오기 안 됨');
    check((await overflow(page)) <= 0, `tour: 320 가로 넘침 ${await overflow(page)}px`);
    await done();
    // 안내 × 로 닫으면 다시 안 보인다(localStorage)
    const h = await newPage('hint', { tour: true });
    await h.page.click('#tourHintClose');
    await h.page.reload();
    await h.page.waitForTimeout(500);
    check(!(await h.page.locator('#tourHint').isVisible()) && (await h.page.locator('.tour-box').count()) === 0, 'hint: 닫은 안내가 다시 보임');
    await h.done();
  },

  // WebCodecs 없는 브라우저 대체 경로(강제): MediaRecorder 실시간 녹화
  async recorder() {
    const { page, done } = await newPage('recorder', { query: '?engine=recorder' });
    await loadJob(page, 'recorder', composeJob('cutaway', { output: 'rec.mp4' }), composeFiles('cutaway'));
    await waitReady(page, 'recorder');
    check(/실시간 녹화/.test(await page.locator('#engineNote').innerText()), 'recorder: 대체 경로 안내 문구 없음');
    const { info } = await makeAndDownload(page, 'recorder-cutaway', 60000);
    check(info.w === 720 && info.h === 1280 && info.acodec && Math.abs(info.dur - 8) < 0.5, `recorder: 결과 이상 ${JSON.stringify(info)}`);
    await done();
  },

  // 한꺼번에 놓기: JSON + 영상·음악·그림을 한 번에 → 칸마다 칩과 역할, 칸 위에 놓기, 쓸 수 없는 파일, AI 명세면 3·4번 칸으로
  async drop() {
    const { page, done } = await newPage('drop', { vp: 'wide' });
    await page.screenshot({ path: join(OUT, 'ui-desktop-empty.png') });
    const jp = join(OUT, 'job-drop.json');
    writeFileSync(jp, JSON.stringify(composeJob('cutaway', { output: 'drop.mp4' }), null, 2));
    const note = join(OUT, 'notes.txt');
    writeFileSync(note, 'x');
    await dropFiles(page, [jp, ...composeFiles('cutaway'), media('first.png')[0], note]);
    await waitReady(page, 'drop');
    const m = (await chips(page, 'chipsMedia')).join(' / ');
    check(/base\.mp4 기본 영상/.test(m) && /src1\.mp4 클립 1/.test(m) && /src2\.mp4 클립 2/.test(m) && /bgm\.m4a 배경음/.test(m) && /first\.png 쓰지 않음/.test(m), `drop: 2번 칸 역할 이상 ${m}`);
    check(/job-drop\.json 작업 JSON/.test((await chips(page, 'chipsJson')).join()), 'drop: 1번 칸에 JSON 이 안 들어감');
    const dn = await page.locator('#dropNote').innerText();
    check(/나눠 넣었어요: 작업 JSON 1개, 내 영상·그림·음악 5개/.test(dn) && /쓸 수 없는 파일은 뺐어요: notes\.txt/.test(dn), `drop: 안내 이상 ${dn}`);
    check(await page.locator('#chipsMedia li[data-name="base.mp4"] .chip-thumb video').count() === 1 && await page.locator('#chipsMedia li[data-name="first.png"] .chip-thumb img').count() === 1, 'drop: 영상·그림 미리보기 그림 없음');
    await page.screenshot({ path: join(OUT, 'ui-desktop-loaded.png') });
    // 넓은 화면: 미리보기는 오른쪽 칸, 끝까지 내려도 화면 안(붙어 있음)
    const lay = await page.evaluate(() => {
      scrollTo(0, document.documentElement.scrollHeight);
      const a = document.querySelector('.col-main').getBoundingClientRect();
      const b = document.getElementById('previewWrap').getBoundingClientRect();
      const mk = document.getElementById('makeBtn').getBoundingClientRect();
      return { mainRight: a.right, left: b.left, top: b.top, bottom: b.bottom, mk: mk.bottom, vh: innerHeight, y: scrollY };
    });
    check(lay.y > 300 && lay.left > lay.mainRight && lay.top >= 0 && lay.bottom <= lay.vh && lay.mk <= lay.vh, `drop: 넓은 화면 미리보기가 오른쪽에 붙어 있지 않음 ${JSON.stringify(lay)}`);
    // 칩 × 로 빼면 JSON 이 가리키는 파일은 빨간 '빠짐' 칩이 된다
    await page.click('#chipsMedia li[data-name="src1.mp4"] .chip-x');
    await page.waitForTimeout(300);
    check((await chips(page, 'chipsMedia')).some((c) => /src1\.mp4 빠짐/.test(c)) && (await page.locator('#makeBtn').isDisabled()), 'drop: 뺀 파일이 빠짐으로 안 바뀜');
    await dropFiles(page, media('src1.mp4'), '#slotMedia');
    await waitReady(page, 'drop-again');
    // 놓는 칸 아무 데나 눌러도 고르기 창, 1번 칸 × 는 JSON 비우기
    const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), page.click('#dropZone .drop-text')]);
    check(fc.isMultiple(), 'drop: 놓는 칸을 눌러도 여러 파일 고르기 창이 안 뜸');
    await page.click('#chipsJson .chip-x');
    await page.waitForFunction(() => /클립 1/.test(document.querySelector('#chipsMedia li[data-name="base.mp4"]').innerText), null, { timeout: 10000 }).catch(() => {});
    await waitReady(page, 'drop-no-json');
    check((await chips(page, 'chipsJson')).length === 0 && /base\.mp4 클립 1/.test((await chips(page, 'chipsMedia')).join()), 'drop: JSON 을 빼면 남은 영상으로 만들 수 있어야 함');
    for (const n of ['base.mp4', 'src1.mp4', 'src2.mp4']) await page.click(`#chipsMedia li[data-name="${n}"] .chip-x`);
    await page.waitForTimeout(500);
    check((await page.locator('#makeBtn').isDisabled()) && /그림과 음악만으로는 만들 수 없어요/.test(await page.locator('#messages').innerText()), 'drop: 영상이 없을 때 더 필요한 것을 안 알림');
    await done();

    // AI 명세: 이름 없는 첫 그림 → 3번 칸(JSON image), 영상 → 4번 칸(JSON sources), 음악 → 2번 칸(배경음)
    const b = await newPage('drop-ai');
    const ai = join(OUT, 'job-drop-ai.json');
    writeFileSync(ai, JSON.stringify({ prompt: 'a cat jumps', duration: 4, backend: 'h3video', server: 'http://127.0.0.1:9' }));
    await dropFiles(b.page, [ai, ...media('first.png', 'src1.mp4', 'bgm.m4a')]);
    await waitReady(b.page, 'drop-ai');
    const j = JSON.parse(await b.page.inputValue('#jsonText'));
    check(j.image === 'first.png' && JSON.stringify(j.sources) === '["src1.mp4"]', `drop-ai: JSON 에 안 들어감 ${JSON.stringify(j)}`);
    const roles = [await chips(b.page, 'chipsImage'), await chips(b.page, 'chipsRefs'), await chips(b.page, 'chipsMedia')].map((x) => x.join());
    check(/first\.png 첫 장면 그림/.test(roles[0]) && /src1\.mp4 AI 참고 1/.test(roles[1]) && /bgm\.m4a 배경음/.test(roles[2]), `drop-ai: 칸·역할 이상 ${roles.join(' | ')}`);
    // 4번 칸 위에 직접 놓기 → 그 칸으로
    await dropFiles(b.page, [png('page-01.png', 'red')], '#slotRefs');
    await b.page.waitForTimeout(400);
    const j2 = JSON.parse(await b.page.inputValue('#jsonText'));
    check(JSON.stringify(j2.sources) === '["src1.mp4","page-01.png"]', `drop-ai: 4번 칸에 놓은 그림 ${JSON.stringify(j2.sources)}`);
    await b.done();
  },

  // zip: 동화책 만들기 '파일 받기'(저장 방식) zip 을 놓기 / deflate zip 을 고르기 → book.json + 그림을 따로 놓은 것과 같이
  async zip() {
    const pages = [['cover.png', 'yellow'], ['page-01.png', 'red'], ['page-02.png', 'green'], ['page-03.png', 'blue'], ['sheet-1.png', 'white']].map(([n, c]) => [n, png(n, c)]);
    const book = { kind: 'batch', title: '토토의 우산', style: 'watercolor', width: 1152, height: 864, items: [
      { id: 'sheet-1', kind: 'sheet', image: 'images/sheet-1.png', prompt: 'character sheet' },
      { id: 'cover', kind: 'cover', label: '표지', image: 'images/cover.png', scene: 'Book cover: Toto' },
      ...[1, 2, 3].map((n) => ({ id: `page-0${n}`, kind: 'page', label: `${n}쪽`, page: n, text: ['토토는 늘 혼자 놀았어요.', '같이 쓰자!', ''][n - 1], image: `images/page-0${n}.png`, scene: `scene ${n}` })),
    ] };
    const entries = [{ name: 'book.json', data: JSON.stringify(book) }, { name: 'images/', data: '' }, ...pages.map(([n, f]) => ({ name: `images/${n}`, data: readFileSync(f) })), { name: 'index.html', data: '<!doctype html>' }];
    for (const [method, how] of [[0, 'drop'], [8, 'pick']]) {
      const zp = join(OUT, `book-${method}.zip`);
      writeFileSync(zp, makeZip(entries, { method }));
      const { page, done } = await newPage(`zip-${method}`);
      if (how === 'drop') await dropFiles(page, [zp]);
      else await page.setInputFiles('#allFiles', zp);
      await waitReady(page, `zip-${method}`);
      const dn = await page.locator('#dropNote').innerText();
      const msg = await page.locator('#messages').innerText();
      check(/^book-\d\.zip에서 6개를 꺼냈어요 \(쓰지 않는 1개는 뺌\) · 나눠 넣었어요: 작업 JSON 1개, 내 영상·그림·음악 5개/.test(dn), `zip ${method}: 꺼낸 안내 이상 ${dn}`);
      check(/동화책 만들기 book\.json → 숏폼: 토토의 우산 · 장면 4개 .* 그림 4장 연결 · 쓰지 않는 그림: sheet-1\.png/.test(msg), `zip ${method}: 이야기 안내 이상 ${msg}`);
      const spec = JSON.parse(await page.inputValue('#jsonText'));
      check(spec.scenes.map((x) => x.image).join() === 'cover.png,page-01.png,page-02.png,page-03.png', `zip ${method}: 장면 그림 ${spec.scenes.map((x) => x.image)}`);
      const list = (await chips(page, 'chipsMedia')).join(' / ');
      check(/cover\.png 장면 1 첫 프레임/.test(list) && /page-03\.png 장면 4 첫 프레임/.test(list) && /sheet-1\.png 쓰지 않음/.test(list), `zip ${method}: 칩 ${list}`);
      if (method === 0) await page.screenshot({ path: join(OUT, 'ui-zip.png') });
      await done();
    }
  },

  // 시작 3가지: 예시로 해 보기(브라우저에서 예시 영상을 만들어 끝까지 만들기), 이야기 JSON + 그림(파일 고르기), 아이디어(Claude 칸)
  async start() {
    const { page, done } = await newPage('start', { vp: 'wide' });
    await page.click('#startExample');
    await waitReady(page, 'start-example');
    const m = (await chips(page, 'chipsMedia')).join(' / ');
    check(/base\.mp4 기본 영상/.test(m) && /src1\.mp4 클립 1/.test(m) && /src2\.mp4 클립 2/.test(m) && /bgm\.m4a 배경음/.test(m), `start: 예시 파일 칩 ${m}`);
    check(/예시 파일을 넣었어요/.test(await page.locator('#dropNote').innerText()), 'start: 예시 안내 없음');
    const { info } = await makeAndDownload(page, 'start-example');
    check(info.vcodec === 'h264' && info.acodec === 'aac' && info.w === 720 && info.h === 1280 && Math.abs(info.dur - 6) < 0.2, `start: 예시 결과 이상 ${JSON.stringify(info)}`);
    check(await page.locator('#resultBox').isVisible() && /MB|KB/.test(await page.locator('#resultMeta').innerText()) && !(await page.locator('#againBtn').isDisabled()), 'start: 결과 카드(크기·다시 만들기) 없음');
    await page.click('#startIdea');
    await page.waitForTimeout(300);
    check((await page.evaluate(() => document.getElementById('claudePanel').open && document.activeElement.id)) === 'idea', 'start: 아이디어 → Claude 칸이 안 열림');
    const conti = join(OUT, 'start-conti.json');
    writeFileSync(conti, JSON.stringify({ book: { title: '짧은 이야기', style: { prompt: 'crayon' }, characters: [], pages: [{ page: 1, text: '하나', scene: 'a' }, { page: 2, text: '둘', scene: 'b' }] } }));
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#startStory')]);
    check(chooser.isMultiple(), 'start: 이야기 고르기가 여러 파일을 못 고름');
    await chooser.setFiles([conti, png('page-02.png', 'green')]);
    await page.waitForTimeout(500);
    check(/동화책 콘티 → 숏폼: 짧은 이야기 · 장면 2개 .* 그림 1장 연결/.test(await page.locator('#messages').innerText()), `start: 이야기 고르기 결과 ${await page.locator('#messages').innerText()}`);
    await done();
  },

  // 배치: 320~1440 가로 넘침 없음, 폰은 준비되면 아래 고정 만들기 단추(만들기 단추가 화면 밖일 때), 그 단추로 끝까지
  // 받아쓰기 자막: asr-studio SRT 를 '자막 불러오기'로 → captions 시각 그대로, '숏폼 자막으로 보내기'(#from=asr) 넘기기
  async captions() {
    const { page, done } = await newPage('captions');
    await loadJob(page, 'captions', composeJob('montage', { captions: ['옛 자막'] }), composeFiles('montage'));
    await waitReady(page, 'captions');
    const srt = join(OUT, '회의.srt');
    writeFileSync(srt, '\uFEFF1\r\n00:00:00,400 --> 00:00:02,100\r\n민수: 첫 줄 <중요>\r\n\r\n2\r\n00:00:03,000 --> 00:00:05,500\r\n둘째 줄\r\n\r\n3\r\n00:00:40,000 --> 00:00:41,000\r\n늦은 줄\r\n');
    await page.setInputFiles('#captionFile', srt);
    await page.waitForFunction(() => /자막 3줄/.test(document.getElementById('dropNote').textContent));
    const caps = JSON.parse(await page.inputValue('#jsonText')).captions;
    check(JSON.stringify(caps) === JSON.stringify([{ text: '민수: 첫 줄 <중요>', start: 0.4, end: 2.1 }, { text: '둘째 줄', start: 3, end: 5.5 }, { text: '늦은 줄', start: 40, end: 41 }]), `captions: SRT 가 captions 로 안 들어감 ${JSON.stringify(caps)}`);
    const note = await page.locator('#dropNote').innerText();
    check(/뒤에 있는 자막 1줄은 들어가지 않아요/.test(note), `captions: 늦은 자막 안내 없음 ${note}`);
    await waitReady(page, 'captions-after');
    check(/자막 2줄/.test(await page.locator('#planLine').innerText()), 'captions: 계획에 자막 2줄이 아님');
    // 넘기기: 지금 작업은 보관하고 새 작업에 자막만
    await page.evaluate(() => localStorage.setItem('shorts-captions-handoff', JSON.stringify({ v: 1, from: 'asr-studio', at: new Date().toISOString(), title: '넘긴 회의', segments: [{ start: 1, end: 2.5, speaker: '', text: '넘긴 줄' }] })));
    await page.goto(BASE + '#from=asr');
    await page.waitForFunction(() => /넘긴 회의/.test(document.getElementById('dropNote').textContent), null, { timeout: 10000 });
    const job = JSON.parse(await page.inputValue('#jsonText'));
    check(job.title === '넘긴 회의' && job.captions.length === 1 && job.captions[0].start === 1, `captions: 넘긴 자막 이상 ${JSON.stringify(job)}`);
    check((await page.evaluate(() => localStorage.getItem('shorts-captions-handoff'))) === null && !page.url().includes('#from=asr'), 'captions: 넘긴 값·주소가 남음');
    const lib = await page.$$eval('#recoveryLibrary option', (o) => o.map((x) => x.textContent));
    check(lib.some((t) => t.includes('montage 템플릿 확인')), `captions: 앞 작업이 작업 목록에 없음 ${lib}`);
    await done();
  },

  // 영상 만들기 '숏폼으로 보내기'(#from=video): IndexedDB 로 받은 영상을 '내 영상' 칸에, 지금 작업은 작업 목록에 보관. 옛 값은 안내만
  async videoHandoff() {
    const { page, done } = await newPage('video-handoff');
    await loadJob(page, 'video-handoff', composeJob('montage'), composeFiles('montage'));
    await waitReady(page, 'video-handoff');
    const seed = (at, name) => page.evaluate(async ({ at, name }) => {
      const db = await new Promise((ok, no) => { const q = indexedDB.open('creative-handoff', 1); q.onupgradeneeded = () => q.result.createObjectStore('items', { keyPath: 'key' }); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
      await new Promise((ok) => { const tx = db.transaction('items', 'readwrite'); tx.objectStore('items').put({ key: 'shorts-video-input', v: 1, from: 'video-maker', at, title: '바다 영상', file: new File([new Uint8Array(256)], name, { type: 'video/mp4' }) }); tx.oncomplete = ok; });
      db.close();
    }, { at, name });
    await seed(new Date(Date.now() - 3600_000).toISOString(), '옛것.mp4');
    await page.goto(BASE + '#from=video');
    await page.waitForFunction(() => /30분/.test(document.getElementById('dropNote').textContent), null, { timeout: 10000 });
    check(!(await page.locator('#chipsMedia').innerText()).includes('옛것.mp4'), 'video-handoff: 옛 영상이 들어감');
    await seed(new Date().toISOString(), '바다.mp4');
    await page.evaluate(() => { location.hash = '#from=video'; });
    await page.waitForFunction(() => /바다 영상/.test(document.getElementById('dropNote').textContent), null, { timeout: 10000 });
    const chips = await page.locator('#chipsMedia').innerText();
    check(chips.includes('바다.mp4'), `video-handoff: 내 영상 칸에 없음 ${chips}`);
    check(/앞 작업은 작업 목록에 보관/.test(await page.locator('#dropNote').innerText()) && !page.url().includes('#from=video'), 'video-handoff: 보관 안내·주소');
    const lib = await page.$$eval('#recoveryLibrary option', (o) => o.map((x) => x.textContent));
    check(lib.some((t) => t.includes('montage 템플릿 확인')), `video-handoff: 앞 작업이 작업 목록에 없음 ${lib}`);
    await done();
  },

  async layout() {
    for (const w of [320, 390, 768, 1024, 1440]) {
      const { page, done } = await newPage(`layout-${w}`);
      await page.setViewportSize({ width: w, height: 800 });
      await loadJob(page, `layout-${w}`, composeJob('split'), composeFiles('split'));
      await waitReady(page, `layout-${w}`);
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
      await page.waitForTimeout(200);
      check((await overflow(page)) <= 0, `layout ${w}: 가로 넘침 ${await overflow(page)}px`);
      // 한 줄 배치에서도 소개가 맨 위(저장한 작업 칸이 소개 위로 올라가던 문제)
      const firstTop = await page.evaluate(() => {
        const ids = [...document.querySelectorAll('main.layout section, main.layout details.panel, main.layout aside')].filter((e) => e.offsetParent);
        return ids.sort((x, y) => x.getBoundingClientRect().top - y.getBoundingClientRect().top)[0]?.id;
      });
      check(firstTop === 'intro', `layout ${w}: 맨 위 칸이 소개가 아님(${firstTop})`);
      if (w <= 820) {
        // 휴대폰 폭: 누름 대상 44px
        const small = await page.evaluate(() => [...document.querySelectorAll('button, select, summary, input:not([type=file]):not([type=hidden])')]
          .filter((e) => e.offsetParent && !e.closest('[hidden]') && !e.closest('#helpDialog,#tour'))
          .map((e) => [e.id || e.className || e.tagName, Math.round(e.getBoundingClientRect().height), e.type])
          .filter(([, h, t]) => h < 44 && t !== 'checkbox' && t !== 'radio'));
        check(!small.length, `layout ${w}: 44px 보다 작은 누름 대상 ${JSON.stringify(small.slice(0, 6))}`);
      }
      await done();
    }
    const { page, done } = await newPage('dock', { vp: 'phone' });
    await page.screenshot({ path: join(OUT, 'ui-phone-empty.png') });
    check(!(await page.locator('#dock').isVisible()), 'dock: 준비 전인데 아래 단추가 보임');
    await loadJob(page, 'dock', composeJob('cutaway', { resolution: '1080x1920', output: 'dock.mp4' }), composeFiles('cutaway'));
    await waitReady(page, 'dock');
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const b = document.getElementById('dock').getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, vh: innerHeight, shown: !document.getElementById('dock').hidden, text: document.getElementById('dockBtn').textContent };
    });
    check(r.shown && Math.abs(r.bottom - r.vh) < 1 && r.text === '만들기', `dock: 아래 고정 단추 이상 ${JSON.stringify(r)}`);
    await page.screenshot({ path: join(OUT, 'ui-phone-loaded.png') });
    const t0 = Date.now();
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 120000 }),
      (async () => {
        await page.click('#dockBtn');
        await page.waitForFunction(() => parseInt(document.getElementById('progressPct').textContent, 10) >= 20, null, { timeout: 60000 });
        await page.evaluate(() => scrollTo(0, 0));
        await page.waitForTimeout(200);
        check(/진행 보기 \d+%/.test(await page.locator('#dockBtn').innerText()) && /남은 시간 약/.test(await page.locator('#progressEta').innerText()), 'dock: 만드는 중 표시(진행 보기·남은 시간) 없음');
        await page.screenshot({ path: join(OUT, 'ui-phone-rendering.png') });
      })(),
    ]);
    const file = join(OUT, 'dock.mp4');
    await dl.saveAs(file);
    const info = probe(file);
    results.push(`dock: ${info.vcodec} ${info.w}x${info.h} ${info.fps}fps + ${info.acodec} · ${info.dur.toFixed(2)}초 · ${((Date.now() - t0) / 1000).toFixed(1)}초`);
    check(info.w === 1080 && info.h === 1920 && info.acodec === 'aac', `dock: 결과 이상 ${JSON.stringify(info)}`);
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(OUT, 'ui-phone-done.png') });
    await done();
    // 넓은 화면: 만드는 중·끝난 화면
    const d = await newPage('wide-render', { vp: 'wide' });
    await loadJob(d.page, 'wide-render', composeJob('cutaway', { resolution: '1080x1920', output: 'wide.mp4' }), composeFiles('cutaway'));
    await waitReady(d.page, 'wide-render');
    await Promise.all([
      d.page.waitForEvent('download', { timeout: 120000 }),
      (async () => {
        await d.page.click('#makeBtn');
        await d.page.waitForFunction(() => parseInt(document.getElementById('progressPct').textContent, 10) >= 20, null, { timeout: 60000 });
        await d.page.screenshot({ path: join(OUT, 'ui-desktop-rendering.png') });
      })(),
    ]);
    await d.page.waitForTimeout(800);
    await d.page.screenshot({ path: join(OUT, 'ui-desktop-done.png') });
    await d.done();
  },

  // 자동 업로드: 데스크톱은 계정 연결 + '다 만들면 바로 올리기', 폰은 양식으로 직접 올리기(가짜 Google·YouTube)
  async upload() {
    for (const vp of ['desktop', 'phone']) {
      const tag = `upload-${vp}`;
      const seen = {};
      const { page, done } = await newPage(tag, { vp });
      await fakeYoutube(page, seen);
      await page.locator('#ytSetup summary').click().catch(() => {});
      if (!(await page.locator('#ytClientId').isVisible())) await page.locator('#ytSetup summary').click();
      await page.fill('#ytClientId', 'abc');
      await page.click('#ytConnect');
      await page.waitForFunction(() => /형식/.test(document.getElementById('ytMessage').textContent));
      await page.fill('#ytClientId', '123456-e2e.apps.googleusercontent.com');
      await page.click('#ytConnect');
      await page.waitForFunction(() => document.getElementById('ytAccount').textContent.includes('시험 채널'));
      if (vp === 'desktop') {
        await page.check('#ytAuto');
        await page.evaluate(() => { document.querySelector('input[name=ytKids][value=no]').checked = true; document.querySelector('input[name=ytKids][value=no]').dispatchEvent(new Event('change')); });
      }
      await loadJob(page, tag, composeJob('cutaway', { title: '업로드 확인 영상' }), composeFiles('cutaway'));
      await waitReady(page, tag);
      await makeAndDownload(page, tag);
      if (vp === 'phone') {
        check(!(await page.locator('#ytForm').isHidden()), `${tag}: 올리기 양식이 안 보임`);
        check((await page.inputValue('#ytTitle')) === '업로드 확인 영상 #Shorts', `${tag}: 제목 기본값 ${await page.inputValue('#ytTitle')}`);
        await page.click('#ytUpload');
        await page.waitForFunction(() => /아동용/.test(document.getElementById('ytMessage').textContent));
        await page.check('input[name=ytKids][value=no]');
        await page.selectOption('#ytPrivacy', 'unlisted');
        await page.click('#ytUpload');
      }
      await page.waitForFunction(() => !!document.querySelector('#ytMessage a[href="https://youtube.com/shorts/e2eVid"]'), null, { timeout: 30000 })
        .catch(async () => { throw new Error(`${tag}: 업로드 완료 안 됨 — ${await page.locator('#ytMessage').innerText()}`); });
      check(seen.init?.auth === 'Bearer e2e-token', `${tag}: 토큰이 안 실림`);
      check(seen.init?.body?.snippet?.title === '업로드 확인 영상 #Shorts', `${tag}: 제목 ${seen.init?.body?.snippet?.title}`);
      check(seen.init?.body?.status?.privacyStatus === (vp === 'phone' ? 'unlisted' : 'private'), `${tag}: 공개 범위 ${seen.init?.body?.status?.privacyStatus}`);
      check(seen.bytes > 1000, `${tag}: 보낸 영상 크기 ${seen.bytes}`);
      check((await page.evaluate(() => Object.keys(localStorage).filter((k) => /token/i.test(k) || /e2e-token/.test(localStorage.getItem(k) || '')))).length === 0, `${tag}: 토큰이 localStorage 에 남음`);
      if (vp === 'phone') {
        check((await overflow(page)) <= 1, `${tag}: 가로 넘침`);
        const small = await page.$$eval('#uploadBox button, #uploadBox input[type=radio], #uploadBox select', (els) => els.filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44 && !(e.type === 'radio')).map((e) => e.id || e.textContent));
        check(small.length === 0, `${tag}: 44px 안 되는 단추 ${small.join(',')}`);
      }
      await page.locator('#uploadBox').screenshot({ path: join(OUT, `${tag}.png`) });
      await done();
    }
  },
};

try {
  for (const [name, fn] of Object.entries(scenarios)) {
    if (ONLY && !ONLY.split(',').includes(name)) continue;
    const t0 = Date.now();
    const before = failures.length;
    try {
      await fn();
    } catch (e) {
      failures.push(`${name}: ${e.message.split('\n')[0]}`);
    }
    console.log(`${failures.length > before ? '✗' : '·'} ${name} (${((Date.now() - t0) / 1000).toFixed(1)}초)`);
  }
} finally {
  await browser.close();
  killServer();
}
console.log(results.join('\n'));
if (failures.length) {
  console.error(`실패 ${failures.length}건:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('e2e 통과');
process.exit(0);
