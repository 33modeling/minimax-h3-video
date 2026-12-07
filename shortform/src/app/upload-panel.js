// '자동 업로드' 칸: YouTube 계정 연결, 올리기 양식, 다 만들면 바로 올리기.
import { CATEGORIES, CLIENT_ID_KEY, PREFS_KEY, checkClientId, requestToken, fetchChannel, revokeToken, uploadVideo, metaFromSpec, shortsWarnings, shortsTitle } from './youtube-upload.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* 저장 못 함 */ } },
};

export function initUploadPanel() {
  const ui = { box: $('uploadBox') };
  if (!ui.box) return { videoReady() {} };
  for (const id of ['ytAccount', 'ytConnect', 'ytDisconnect', 'ytAuto', 'ytSetup', 'ytClientId', 'ytSaveId', 'ytForm', 'ytTitle', 'ytDesc', 'ytTags', 'ytPrivacy', 'ytCategory', 'ytWarn', 'ytUpload', 'ytCancel', 'ytProgressBox', 'ytProgress', 'ytProgressText', 'ytMessage']) ui[id] = $(id);
  ui.ytCategory.innerHTML = CATEGORIES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  let prefs = {}; try { prefs = JSON.parse(store.get(PREFS_KEY) || '{}') || {}; } catch { prefs = {}; }
  ui.ytPrivacy.value = prefs.privacy || 'private';
  ui.ytCategory.value = prefs.categoryId || '22';
  ui.ytAuto.checked = !!prefs.auto;
  if (prefs.kids === 'yes' || prefs.kids === 'no') ui.ytForm.querySelector(`input[name=ytKids][value=${prefs.kids}]`).checked = true;
  ui.ytClientId.value = store.get(CLIENT_ID_KEY) || '';
  if (!ui.ytClientId.value) ui.ytSetup.open = true;
  const savePrefs = () => {
    const kids = ui.ytForm.querySelector('input[name=ytKids]:checked')?.value || '';
    prefs = { privacy: ui.ytPrivacy.value, categoryId: ui.ytCategory.value, auto: ui.ytAuto.checked, kids };
    store.set(PREFS_KEY, JSON.stringify(prefs));
  };
  ui.ytPrivacy.onchange = ui.ytCategory.onchange = ui.ytAuto.onchange = savePrefs;
  ui.ytForm.querySelectorAll('input[name=ytKids]').forEach((r) => { r.onchange = savePrefs; });

  let session = null; // {token, expiresAt, channel}
  let video = null; // {blob, name, spec, plan}
  let busy = null; // AbortController
  const say = (text, link) => {
    ui.ytMessage.textContent = text;
    if (link) { const a = document.createElement('a'); a.href = link; a.target = '_blank'; a.rel = 'noopener'; a.textContent = link; ui.ytMessage.append(' ', a); }
  };
  const showAccount = () => {
    ui.ytAccount.textContent = session ? `연결됨: ${session.channel.title}` : 'YouTube 계정이 연결되지 않았습니다.';
    ui.ytConnect.textContent = session ? '다른 계정으로 연결' : 'YouTube 계정 연결';
    ui.ytDisconnect.hidden = !session;
  };
  const saveId = () => {
    const bad = checkClientId(ui.ytClientId.value);
    if (bad) { say(bad); ui.ytClientId.focus(); return false; }
    store.set(CLIENT_ID_KEY, ui.ytClientId.value.trim());
    return true;
  };
  ui.ytSaveId.onclick = () => { if (saveId()) say('클라이언트 ID를 저장했습니다.'); };
  async function connect(prompt = '') {
    if (!saveId()) { ui.ytSetup.open = true; return false; }
    ui.ytConnect.disabled = true; say('Google 연결 창을 여는 중…');
    try {
      const t = await requestToken(ui.ytClientId.value, { prompt });
      const channel = await fetchChannel(t.token);
      session = { ...t, channel }; showAccount(); say(`${channel.title} 채널에 올릴 준비가 됐습니다.`);
      return true;
    } catch (e) { say(e.message); return false; } finally { ui.ytConnect.disabled = false; }
  }
  ui.ytConnect.onclick = () => connect(session ? 'select_account' : '');
  ui.ytDisconnect.onclick = () => { if (session) revokeToken(session.token); session = null; showAccount(); say('연결을 끊었습니다.'); };

  async function upload() {
    if (!video) { say('먼저 영상을 만들어 주세요.'); return; }
    const kids = ui.ytForm.querySelector('input[name=ytKids]:checked')?.value;
    if (!kids) { say('아동용 영상인지 골라 주세요.'); ui.ytForm.querySelector('input[name=ytKids]').focus(); return; }
    if (!session || Date.now() > session.expiresAt) { session = null; showAccount(); if (!(await connect())) return; }
    busy = new AbortController();
    ui.ytUpload.disabled = true; ui.ytCancel.hidden = false; ui.ytProgressBox.hidden = false;
    const progress = (f) => { ui.ytProgress.value = f; ui.ytProgressText.textContent = `${Math.round(f * 100)}%`; };
    progress(0); say('YouTube에 올리는 중…');
    try {
      const r = await uploadVideo({ token: session.token, blob: video.blob, signal: busy.signal, onProgress: progress,
        meta: { title: ui.ytTitle.value, description: ui.ytDesc.value, tags: ui.ytTags.value, privacy: ui.ytPrivacy.value, categoryId: ui.ytCategory.value, madeForKids: kids === 'yes' } });
      const label = { private: '비공개', unlisted: '일부 공개', public: '공개' }[r.privacy] || r.privacy;
      say(`올렸습니다(${label}). YouTube에서 처리하는 데 몇 분 걸릴 수 있습니다.`, r.url);
    } catch (e) { say(e.name === 'AbortError' ? '올리기를 멈췄습니다.' : e.message); }
    finally { busy = null; ui.ytUpload.disabled = false; ui.ytCancel.hidden = true; }
  }
  ui.ytForm.onsubmit = (e) => { e.preventDefault(); savePrefs(); upload(); };
  ui.ytCancel.onclick = () => busy?.abort();
  ui.ytTitle.onblur = () => { if (ui.ytTitle.value.trim()) ui.ytTitle.value = shortsTitle(ui.ytTitle.value); };
  showAccount();

  return {
    // 영상이 완성됐거나 저장본을 열었을 때 부른다. auto 가 참이면(새로 만든 영상) 설정에 따라 바로 올린다.
    videoReady({ blob, name = '', spec = {}, plan = {} }, { auto = false } = {}) {
      video = { blob, name, spec, plan };
      const m = metaFromSpec(spec);
      ui.ytTitle.value = shortsTitle(m.title || name.replace(/\.[^.]+$/, ''));
      ui.ytDesc.value = m.description;
      ui.ytTags.value = m.tags.join(', ');
      const warns = shortsWarnings({ width: plan.width, height: plan.height, duration: plan.duration });
      ui.ytWarn.hidden = !warns.length; ui.ytWarn.textContent = warns.join(' ');
      ui.ytForm.hidden = false;
      say('');
      if (auto && ui.ytAuto.checked) {
        if (!session) say('자동 업로드가 켜져 있지만 YouTube 계정이 연결되지 않았습니다. "YouTube 계정 연결" 뒤 "YouTube에 올리기"를 누르세요.');
        else if (!ui.ytForm.querySelector('input[name=ytKids]:checked')) say('자동 업로드를 하려면 아동용 여부를 한 번 골라 주세요.');
        else upload();
      }
    },
  };
}
