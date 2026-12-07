// 자동 업로드(YouTube): 제목·요청 본문·이어 올리기 흐름
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortsTitle, cleanTags, videoResource, metaFromSpec, checkClientId, uploadVideo, startUpload, shortsWarnings, UPLOAD_URL, TITLE_MAX } from '../../src/app/youtube-upload.js';

test('제목에 #Shorts 를 한 번만 붙이고 100자를 넘지 않는다', () => {
  assert.equal(shortsTitle('바다 산책'), '바다 산책 #Shorts');
  assert.equal(shortsTitle('바다 산책 #shorts'), '바다 산책 #shorts');
  assert.equal(shortsTitle('  두 줄\n제목 <b> '), '두 줄 제목 b #Shorts');
  assert.equal(shortsTitle(''), '숏폼 #Shorts');
  const long = shortsTitle('가'.repeat(150));
  assert.equal([...long].length, TITLE_MAX);
  assert.ok(long.endsWith(' #Shorts'));
});
test('태그: 쉼표·줄바꿈으로 나누고 #·중복을 뺀다', () => {
  assert.deepEqual(cleanTags('#여행, 바다\n여행,,  '), ['여행', '바다']);
  assert.deepEqual(cleanTags(['a', 'a', '#b']), ['a', 'b']);
});
test('요청 본문: 공개 범위·아동용 여부 필수', () => {
  const r = videoResource({ title: '첫 영상', description: '설명 <x>', tags: '하나,둘', privacy: 'unlisted', madeForKids: false, categoryId: '27' });
  assert.deepEqual(r, {
    snippet: { title: '첫 영상 #Shorts', description: '설명 x', tags: ['하나', '둘'], categoryId: '27' },
    status: { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false, embeddable: true },
  });
  assert.throws(() => videoResource({ title: 'x', privacy: 'private' }), /아동용/);
  assert.throws(() => videoResource({ title: 'x', privacy: 'everyone', madeForKids: false }), /공개 범위/);
});
test('작업 내용에서 제목·설명을 뽑는다', () => {
  assert.deepEqual(metaFromSpec({ title: '제목', captions: ['하나', { text: '둘' }], tags: ['t'] }), { title: '제목', description: '하나\n둘', tags: ['t'] });
  assert.equal(metaFromSpec({ captions: ['첫 자막'] }).title, '첫 자막');
});
test('클라이언트 ID 형식 확인', () => {
  assert.equal(checkClientId('123-abc.apps.googleusercontent.com'), '');
  assert.match(checkClientId(''), /넣어/);
  assert.match(checkClientId('abc'), /형식/);
});
test('숏폼 조건 경고', () => {
  assert.deepEqual(shortsWarnings({ width: 720, height: 1280, duration: 30 }), []);
  assert.equal(shortsWarnings({ width: 1280, height: 720, duration: 200 }).length, 2);
});

const video = new Blob([new Uint8Array(1000)], { type: 'video/mp4' });
const meta = { title: '테스트', description: 'd', tags: 'a', privacy: 'private', madeForKids: false };
test('이어 올리기: 세션 주소를 받고 파일을 보낸 뒤 숏폼 주소를 돌려준다', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status: 200, headers: { Location: 'https://upload.example/session-1' } });
  };
  const progress = [];
  const putImpl = async (url, blob, { onProgress }) => { assert.equal(url, 'https://upload.example/session-1'); assert.equal(blob, video); onProgress(0.5); return { status: 200, data: { id: 'abc123', status: { privacyStatus: 'private', uploadStatus: 'uploaded' } } }; };
  const r = await uploadVideo({ token: 'tok', blob: video, meta, fetchImpl, putImpl, onProgress: (f) => progress.push(f) });
  assert.deepEqual(r, { id: 'abc123', url: 'https://youtube.com/shorts/abc123', privacy: 'private', uploadStatus: 'uploaded' });
  assert.equal(calls[0].url, UPLOAD_URL);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(calls[0].init.headers['X-Upload-Content-Length'], '1000');
  assert.equal(JSON.parse(calls[0].init.body).snippet.title, '테스트 #Shorts');
  assert.deepEqual(progress, [0, 0.5, 1]);
});
test('오류: 토큰 없음·할당량 초과·연결 끊김을 한국어로 알린다', async () => {
  await assert.rejects(uploadVideo({ token: '', blob: video, meta }), /계정을 먼저 연결/);
  const quota = async () => new Response(JSON.stringify({ error: { errors: [{ reason: 'quotaExceeded' }] } }), { status: 403 });
  await assert.rejects(startUpload({ token: 't', blob: video, resource: {}, fetchImpl: quota }), /올릴 수 있는 양/);
  const expired = async () => new Response('{}', { status: 401 });
  await assert.rejects(startUpload({ token: 't', blob: video, resource: {}, fetchImpl: expired }), /다시 눌러/);
  const noLoc = async () => new Response(null, { status: 200 });
  await assert.rejects(startUpload({ token: 't', blob: video, resource: {}, fetchImpl: noLoc }), /업로드 주소/);
  const ok = async () => new Response(null, { status: 200, headers: { Location: 'u' } });
  await assert.rejects(uploadVideo({ token: 't', blob: video, meta, fetchImpl: ok, putImpl: async () => ({ status: 500, data: null }) }), /보내지 못했습니다/);
});
