// 완성한 숏폼을 YouTube에 올린다. 서버 없이 브라우저에서 Google 계정 연결(GIS 토큰)과 YouTube Data API v3 이어 올리기를 쓴다.
// 접속 토큰은 이 탭 메모리에만 둔다. localStorage 에는 사용자가 넣은 OAuth 클라이언트 ID 와 업로드 기본값만 남긴다.
export const GIS_SRC = 'https://accounts.google.com/gsi/client';
export const SCOPES = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';
export const UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
export const CHANNEL_URL = 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true';
export const CLIENT_ID_KEY = 'shorts.youtube.clientId';
export const PREFS_KEY = 'shorts.youtube.prefs';
export const TITLE_MAX = 100, DESC_MAX = 5000;
export const PRIVACY = [['private', '비공개'], ['unlisted', '일부 공개'], ['public', '공개']];
// YouTube 동영상 카테고리(한국 기준 자주 쓰는 것)
export const CATEGORIES = [['22', '인물/블로그'], ['24', '엔터테인먼트'], ['27', '교육'], ['28', '과학기술'], ['26', '노하우/스타일'], ['19', '여행/이벤트'], ['17', '스포츠'], ['10', '음악'], ['20', '게임'], ['15', '동물'], ['1', '영화/애니메이션'], ['25', '뉴스/정치']];

const CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i;
export function checkClientId(v) {
  const id = String(v || '').trim();
  if (!id) return '클라이언트 ID를 넣어 주세요.';
  if (!CLIENT_ID_RE.test(id)) return '클라이언트 ID 형식이 아닙니다. "숫자-영문.apps.googleusercontent.com" 모양이어야 합니다.';
  return '';
}

// 제목: 줄바꿈·꺾쇠 빼고, #Shorts 가 없으면 붙이고, 100자를 넘지 않게 자른다.
export function shortsTitle(raw, fallback = '숏폼') {
  let t = String(raw || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim() || fallback;
  if (/#shorts\b/i.test(t)) return [...t].slice(0, TITLE_MAX).join('');
  const tag = ' #Shorts', room = TITLE_MAX - tag.length;
  const chars = [...t];
  if (chars.length > room) t = chars.slice(0, room).join('').trim();
  return t + tag;
}
export function cleanTags(v) {
  const list = (Array.isArray(v) ? v : String(v || '').split(/[,\n]/)).map(s => String(s).replace(/^#/, '').replace(/[<>"]/g, '').trim()).filter(Boolean);
  const out = []; let total = 0;
  for (const t of list) { if (out.includes(t)) continue; if (total + t.length + 1 > 450) break; out.push(t); total += t.length + 1; }
  return out;
}
// 숏폼 작업(job.spec)에서 제목·설명 기본값을 뽑는다.
export function metaFromSpec(spec = {}) {
  const caps = (spec.captions || []).map(c => typeof c === 'string' ? c : c?.text).filter(Boolean);
  const title = spec.title || caps[0] || '';
  const description = String(spec.description || caps.join('\n')).slice(0, DESC_MAX);
  return { title, description, tags: cleanTags(spec.tags || []) };
}
// videos.insert 요청 본문
export function videoResource({ title, description = '', tags = [], privacy = 'private', madeForKids, categoryId = '22' }) {
  if (madeForKids !== true && madeForKids !== false) throw new Error('아동용 영상인지 골라 주세요.');
  if (!PRIVACY.some(([v]) => v === privacy)) throw new Error('공개 범위가 잘못됐습니다.');
  return {
    snippet: { title: shortsTitle(title), description: String(description || '').replace(/[<>]/g, '').slice(0, DESC_MAX), tags: cleanTags(tags), categoryId: String(categoryId || '22') },
    status: { privacyStatus: privacy, selfDeclaredMadeForKids: madeForKids, embeddable: true },
  };
}
export const shortsUrl = (id) => `https://youtube.com/shorts/${encodeURIComponent(id)}`;

function apiError(status, data, fallback) {
  const reason = data?.error?.errors?.[0]?.reason || '';
  const msg = data?.error?.message || '';
  if (status === 401) return new Error('Google 연결이 끊겼습니다. "YouTube 계정 연결"을 다시 눌러 주세요.');
  if (reason === 'quotaExceeded' || reason === 'uploadLimitExceeded') return new Error('오늘 올릴 수 있는 양을 넘었습니다. 내일 다시 올리거나 Google Cloud에서 할당량을 늘려 주세요.');
  if (reason === 'youtubeSignupRequired') return new Error('이 Google 계정에 YouTube 채널이 없습니다. YouTube에서 채널을 먼저 만들어 주세요.');
  if (status === 403) return new Error(`올리기를 거부했습니다(${reason || 403}). YouTube Data API v3가 켜져 있는지, 동의 화면 테스트 사용자에 이 계정이 있는지 확인해 주세요.${msg ? ' ' + msg : ''}`);
  return new Error(`${fallback} (${status}${reason ? ' ' + reason : ''})`);
}

// 1단계: 이어 올리기 세션 주소를 받는다.
export async function startUpload({ token, resource, blob, fetchImpl = fetch, signal }) {
  const res = await fetchImpl(UPLOAD_URL, {
    method: 'POST', signal,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': blob.type || 'video/mp4', 'X-Upload-Content-Length': String(blob.size) },
    body: JSON.stringify(resource),
  });
  if (!res.ok) throw apiError(res.status, await res.json().catch(() => null), '업로드를 시작하지 못했습니다');
  const location = res.headers.get('Location') || res.headers.get('location');
  if (!location) throw new Error('업로드 주소를 받지 못했습니다. 브라우저 확장 프로그램이 요청을 막는지 확인해 주세요.');
  return location;
}
// 2단계: 파일을 보낸다. 진행률을 위해 기본은 XHR 을 쓴다(테스트는 putImpl 을 바꿔 끼운다).
export function xhrPut(url, blob, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    x.setRequestHeader('Content-Type', blob.type || 'video/mp4');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => { let data = null; try { data = JSON.parse(x.responseText); } catch {} resolve({ status: x.status, data }); };
    x.onerror = () => reject(new Error('보내는 중에 연결이 끊겼습니다. 인터넷 연결을 확인하고 다시 올려 주세요.'));
    x.onabort = () => reject(Object.assign(new Error('올리기를 멈췄습니다.'), { name: 'AbortError' }));
    signal?.addEventListener('abort', () => x.abort(), { once: true });
    x.send(blob);
  });
}
export async function uploadVideo({ token, blob, meta, fetchImpl = fetch, putImpl = xhrPut, onProgress, signal }) {
  if (!token) throw new Error('YouTube 계정을 먼저 연결해 주세요.');
  if (!(blob instanceof Blob) || !blob.size) throw new Error('올릴 영상이 없습니다. 먼저 영상을 만들어 주세요.');
  const resource = videoResource(meta);
  const location = await startUpload({ token, resource, blob, fetchImpl, signal });
  onProgress?.(0);
  const { status, data } = await putImpl(location, blob, { onProgress, signal });
  if (status < 200 || status >= 300 || !data?.id) throw apiError(status, data, '영상을 보내지 못했습니다');
  onProgress?.(1);
  return { id: data.id, url: shortsUrl(data.id), privacy: data.status?.privacyStatus || resource.status.privacyStatus, uploadStatus: data.status?.uploadStatus || '' };
}

// 세로·3분 이하인지(YouTube 숏폼 조건) 확인
export function shortsWarnings({ width, height, duration }) {
  const w = [];
  if (width && height && width > height) w.push('가로 영상은 숏폼이 아니라 일반 동영상으로 올라갑니다.');
  if (duration > 180) w.push('3분을 넘으면 숏폼이 아니라 일반 동영상으로 올라갑니다.');
  return w;
}

// ---- 브라우저 쪽: Google 계정 연결 ----
let gisLoading = null;
export function loadGis(doc = document) {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoading) return gisLoading;
  gisLoading = new Promise((resolve, reject) => {
    const s = doc.createElement('script');
    s.src = GIS_SRC; s.async = true;
    s.onload = () => globalThis.google?.accounts?.oauth2 ? resolve() : reject(new Error('Google 로그인 도구를 읽지 못했습니다.'));
    s.onerror = () => { gisLoading = null; reject(new Error('Google 로그인 도구를 내려받지 못했습니다. 인터넷 연결이나 광고 차단 확장을 확인해 주세요.')); };
    doc.head.append(s);
  });
  return gisLoading;
}
// 토큰을 받아 {token, expiresAt} 로 돌려준다. 팝업이 뜬다.
export async function requestToken(clientId, { prompt = '' } = {}) {
  const bad = checkClientId(clientId); if (bad) throw new Error(bad);
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = globalThis.google.accounts.oauth2.initTokenClient({
      client_id: clientId.trim(), scope: SCOPES,
      callback: (r) => {
        if (r?.error) return reject(new Error(r.error === 'access_denied' ? '연결을 허락하지 않았습니다.' : `Google 연결 실패: ${r.error_description || r.error}`));
        const granted = String(r.scope || '');
        if (!granted.includes('youtube.upload')) return reject(new Error('업로드 권한을 받지 못했습니다. 연결할 때 "YouTube 동영상 관리" 항목을 체크해 주세요.'));
        resolve({ token: r.access_token, expiresAt: Date.now() + (Number(r.expires_in) || 3600) * 1000 - 60000 });
      },
      error_callback: (e) => reject(new Error(e?.type === 'popup_closed' ? '연결 창을 닫았습니다.' : e?.type === 'popup_failed_to_open' ? '팝업이 막혔습니다. 이 사이트의 팝업을 허용해 주세요.' : `Google 연결 실패: ${e?.message || e?.type || ''}`)),
    });
    client.requestAccessToken({ prompt });
  });
}
export async function fetchChannel(token, fetchImpl = fetch) {
  const res = await fetchImpl(CHANNEL_URL, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw apiError(res.status, await res.json().catch(() => null), '채널 정보를 읽지 못했습니다');
  const data = await res.json(); const ch = data?.items?.[0];
  if (!ch) throw new Error('이 Google 계정에 YouTube 채널이 없습니다. YouTube에서 채널을 먼저 만들어 주세요.');
  return { id: ch.id, title: ch.snippet?.title || '내 채널' };
}
export function revokeToken(token) { try { globalThis.google?.accounts?.oauth2?.revoke?.(token, () => {}); } catch {} }
