import styles from './style.css?inline';
import { parseCaptionFile } from '../app/captions-import.js';
import { checkDecodable } from '../render/media.js';
import { clock, compose, highlights, hooks, lengthOf, transcript, srt, makePlan } from './core.js';
import { parseBoard } from './vision.js';
import { transitions, follow, review } from './analyse.js';
import { painter, encode } from './render.js';
import { LEVELS, QUIET_DEFAULTS, measure, soundRegions, silentSpans, cutRows, savedSeconds } from './quiet.js';

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (k) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[k],
  );
const span = (r) => clock(r.start) + ' – ' + clock(r.end);
const filePick = (id, text, accept) =>
  `<label class="file">${text}<input id="${id}" type="file" accept="${accept}"></label>`;
const btn = (id, text, disabled = false) => `<button data-act="${id}" ${disabled ? 'disabled' : ''}>${text}</button>`;
const tabs = ['하이라이트', '대본 편집', '화자 추적', '콘티 비교', '첫 3초'];
const modes = { auto: '자동 추적', center: '중앙', left: '왼쪽', right: '오른쪽', split: '두 화면' };
function download(data, name) {
  const url = URL.createObjectURL(data),
    a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

let active = null;
export async function openRemix({ file: source, cues: initial = [], board, vision = './vision' } = {}) {
  if (active?.isConnected) return;
  const host = document.createElement('div');
  active = host;
  host.dataset.remix = '';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${styles}</style>
    <dialog aria-labelledby="editorTitle"><div class="frame">
      <header><div><em>SHORTS / CUT</em><h2 id="editorTitle">숏츠 편집실</h2></div>${btn('close', '닫기')}</header>
      <main><aside>
        <div class="line">${filePick('video', '원본 영상 열기', 'video/*,.mkv,.mov,.mp4,.webm')}${filePick('subs', '대본 불러오기', '.srt,.vtt,.json')}</div>
        <p id="caption">영상은 이 기기에서 처리합니다. 대본은 시간 정보가 있는 SRT·VTT·받아쓰기 JSON을 지원합니다.</p>
        <video id="original" controls playsinline hidden aria-label="원본 영상"></video>
        <div class="stage"><canvas width="360" height="640" id="view" hidden aria-label="세로 편집본"></canvas><em id="empty">9 : 16</em></div>
        <div class="line">${btn('play', '편집본 재생', true)}<time id="time">00:00 / 00:00</time></div>
      </aside>
      <section><nav aria-label="편집 도구">${tabs.map((t, i) => `<button data-tab="${i}">${t}</button>`).join('')}</nav>
        <div id="panel" class="stack"></div></section></main>
      <footer><div role="status" id="status"></div><button id="cancel" hidden>작업 중지</button>
        ${btn('srt', 'SRT 저장', true)}<button data-act="save" class="primary" disabled>영상 저장</button></footer>
    </div></dialog>`;
  document.body.append(host);
  const q = (s) => root.querySelector(s),
    all = (s) => [...root.querySelectorAll(s)];
  const dialog = q('dialog'),
    panel = q('#panel'),
    original = q('#original'),
    view = q('#view');
  const status = (t) => {
    q('#status').textContent = t;
  };
  let file,
    media,
    url = '',
    cues = [],
    cuts = [],
    rows = [],
    track = [],
    mode = 'auto',
    scenes = [],
    results = [],
    variants = [],
    selected = -1;
  let tab = board ? 3 : 0,
    busy,
    undo = [],
    stop = () => {},
    closing = false,
    scanDone = false,
    page = 0,
    envelope = null,
    quiet = { ...QUIET_DEFAULTS };
  const take = () => variants[selected];
  const edited = () => compose(rows, take());
  const enable = () => {
    q('[data-act=play]').disabled = !rows.length;
    q('[data-act=save]').disabled = !rows.length;
    q('[data-act=srt]').disabled = !rows.some((r) => r.text);
  };
  function release() {
    stop();
    original.pause();
    original.removeAttribute('src');
    original.load();
    if (url) URL.revokeObjectURL(url);
    url = '';
  }
  function close() {
    if (closing) return;
    closing = true;
    busy?.abort();
    release();
    dialog.close();
    host.remove();
  }
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  q('#cancel').onclick = () => busy?.abort();
  async function task(work) {
    if (busy || closing) return;
    stop();
    original.pause();
    const controller = new AbortController();
    busy = controller;
    q('main').inert = true;
    q('#cancel').hidden = false;
    all('footer [data-act]').forEach((b) => (b.disabled = true));
    try {
      await work(controller.signal);
    } catch (err) {
      status(controller.signal.aborted ? '작업을 중지했습니다.' : err.message || String(err));
    } finally {
      busy = null;
      q('main').inert = false;
      q('#cancel').hidden = true;
      enable();
    }
  }

  // All preview players use the same source timestamps and crop painter as the encoder.
  function playPreview(compare = false, play = false) {
    stop();
    if (!media || !rows.length) return;
    original.pause();

    const monitor = compare ? painter(edited(), track, mode, take()) : null;
    const targets = compare ? all('[data-demo]') : [view];
    const players = [];
    let raf,
      disposed = false,
      started;
    const total = compare ? 3 : lengthOf(rows);
    const control = compare ? q('[data-act=compare]') : q('[data-act=play]');
    const label = control.textContent;
    const halt = () => {
      disposed = true;
      cancelAnimationFrame(raf);
      for (const { v } of players) {
        v.pause();
        v.removeAttribute('src');
        v.load();
      }
      control.textContent = label;
      control.removeAttribute('aria-pressed');
      stop = () => {};
    };
    stop = halt;
    if (play) {
      control.textContent = '정지';
      control.setAttribute('aria-pressed', 'true');
    }
    const report = (t) => (q('#time').textContent = clock(t) + ' / ' + clock(lengthOf(rows)));
    report(0);
    targets.forEach((canvas, i) => {
      const hook = compare ? variants[i] : take();
      const list = compose(rows, hook),
        paint = painter(list, track, mode, hook);
      const { segments } = makePlan(list, media.info, paint);
      const v = document.createElement('video');
      v.muted = compare && i !== (selected < 0 ? 0 : selected);
      v.playsInline = true;
      const ctx = canvas.getContext('2d');
      const state = { v, ctx, segments, paint, canvas, ready: false, seg: segments[0] };
      players.push(state);
      v.onloadedmetadata = () => {
        if (!disposed) v.currentTime = state.seg.src;
      };
      v.onloadeddata = v.onseeked = () => {
        if (disposed || v.seeking || v.readyState < 2 || state.ready) return;
        state.ready = true;
        if (players.every((p) => p.ready)) {
          if (play)
            players.forEach((p) =>
              p.v.play().catch(() => {
                if (!disposed) {
                  halt();
                  status('미리보기를 다시 눌러 주세요.');
                }
              }),
            );
          started = performance.now();
          tick(started);
        }
      };
      v.onerror = () => {
        if (!disposed) {
          halt();
          status('이 브라우저에서 원본을 재생할 수 없습니다.');
        }
      };
      v.src = url;
    });
    function tick(now) {
      if (disposed) return;
      const t = play ? (now - started) / 1000 : 0;
      if (t >= total) {
        halt();
        return;
      }
      for (const p of players) {
        const { v, canvas, ctx } = p;
        const seg = p.segments.find((s) => s.t1 > t);
        if (!seg) continue;
        const want = seg.src + t - seg.t0;
        if (seg !== p.seg || (!v.seeking && Math.abs(v.currentTime - want) > 0.18)) {
          p.seg = seg;
          v.currentTime = want;
          if (play && v.paused) v.play().catch(() => {});
        }
        if (v.readyState >= 2 && !v.seeking) {
          const frame = { img: v, w: v.videoWidth, h: v.videoHeight };
          p.paint(ctx, seg, frame, t, canvas.width);
          if (compare && players.indexOf(p) === (selected < 0 ? 0 : selected))
            monitor(view.getContext('2d'), seg, frame, t, view.width);
        }
      }
      report(t);
      if (play) raf = requestAnimationFrame(tick);
      else halt();
    }
  }
  original.onplay = () => stop();
  function resetHooks() {
    variants = hooks(rows);
    selected = -1;
  }
  function setRows(next, remember = true) {
    if (remember && rows.length) {
      undo.push(rows);
      if (undo.length > 30) undo.shift();
    }
    rows = next;
    resetHooks();
    page = Math.min(page, Math.max(0, Math.ceil(rows.length / 20) - 1));
    enable();
  }
  function seek(t) {
    stop();
    original.pause();
    original.currentTime = t;
    original.scrollIntoView({ block: 'nearest' });
  }
  const quietSpans = () => silentSpans(soundRegions(envelope, quiet.threshold), rows, quiet);
  function quietCard() {
    const spans = envelope ? quietSpans() : [];
    const saved = savedSeconds(rows, spans);
    const field = (key, label, min, max, step) =>
      `<label>${label}<input type="number" data-quiet="${key}" min="${min}" max="${max}" step="${step}" value="${quiet[key]}"></label>`;
    return `<div class="card"><strong>말 없는 구간 빼기</strong><small>말 사이의 조용한 곳을 찾아 영상과 소리를 함께 잘라 냅니다. 배경 음악이 깔린 영상에서는 찾지 못할 수 있습니다.</small>
      ${envelope ? `<div class="grid"><label>소리 기준<select data-quiet="threshold">${Object.entries(LEVELS).map(([v, t]) => `<option value="${v}" ${Number(v) === quiet.threshold ? 'selected' : ''}>${t}</option>`).join('')}</select></label>${field('minSilence', '이보다 길면 빼기(초)', 0.1, 10, 0.1)}${field('padding', '말 앞뒤로 남길 시간(초)', 0, 2, 0.05)}</div>
      <p data-quiet-result>${spans.length ? `조용한 곳 ${spans.length}군데 · ${saved.toFixed(1)}초가 줄어 ${(lengthOf(rows) - saved).toFixed(1)}초가 됩니다.` : '뺄 만한 조용한 곳이 없습니다.'}</p>
      <div class="line">${btn('quietCut', '찾은 곳 빼기', !spans.length || lengthOf(rows) - saved < 0.1)}</div>` : `<div class="line">${btn('quiet', '조용한 곳 찾기')}</div>`}</div>`;
  }
  const guide =
    '장면마다 인물과 장소, 한 가지 동작, 카메라 움직임, 끝 자세를 적으세요. 다음 장면은 그 자세에서 시작하세요.';
  function render() {
    stop();
    enable();
    q('main').dataset.tool = tab;
    all('[data-tab]').forEach((b, i) => b.setAttribute('aria-pressed', String(i === tab)));
    const ready = !!media;
    const duration = media?.info.duration || 0;
    q('#caption').textContent = ready
      ? `${file.name} · ${clock(duration)} · 대사 ${cues.length}개`
      : '원본 영상과 시간 정보가 있는 대본(SRT·VTT·JSON)을 여세요. 영상은 기기에서 처리합니다.';
    if (!ready && tab !== 3) {
      panel.innerHTML = `<h3>${tabs[tab]}</h3><p>${
        [
          '긴 영상에서 대사와 화면 전환을 기준으로 15초, 30초, 60초 구간을 찾습니다. 자막이 없으면 장면 전환을 사용합니다.',
          '시간이 표시된 대본을 읽으며 문장과 해당 영상 구간을 함께 옮기거나 지울 수 있습니다.',
          '입 움직임과 소리로 발화 위치를 추정하고 대화가 오가면 세로 화면을 둘로 나눕니다.',
          guide,
          '첫 3초의 장면과 문구 세 가지를 나란히 비교합니다. 이후 본편은 그대로 유지합니다.',
        ][tab]
      }</p><div class="card"><strong>원본 영상을 먼저 여세요</strong><small>선택한 구간을 720 × 1280 영상으로 저장합니다. 원본 파일은 유지됩니다.</small></div>`;
      return;
    }
    if (tab === 0) {
      const items = highlights(duration, cues, cuts);
      panel.innerHTML = `<h3>어디서 시작할까요?</h3><p>${scanDone ? `장면 전환 ${cuts.length}회 분석 완료` : '전환 분석 전입니다. 대본과 길이로 구간을 먼저 골라도 됩니다.'} · ${cues.length ? '시간이 겹친 대사는 앞 문장 우선' : '대본을 열면 문장 경계도 반영합니다.'}</p>
        <div class="line">${btn('scan', '장면 전환 분석')}${btn('all', '전체 구간 편집')}</div>
        <div class="grid">${items
          .map(
            (c, i) => `<div class="card"><b>${(c.end - c.start).toFixed(1)}초 · ${span(c)}</b>
        <strong>${esc(c.title.slice(0, 70) || '추천 구간 ' + (i + 1))}</strong><small>${esc(c.reason)}</small>
        <div class="line">${btn('seek:' + c.start, '원본 보기')}${btn('pick:' + c.start + ':' + c.end, '편집하기')}</div></div>`,
          )
          .join('')}</div>`;
    }
    if (tab === 1) {
      panel.innerHTML = `<h3>대본 순서대로 편집 · ${lengthOf(rows).toFixed(1)}초</h3>
        <p>옮기거나 삭제하면 영상과 소리도 함께 바뀝니다. 글자 수정은 자막에만 반영됩니다. 대사가 없는 구간도 분할할 수 있습니다.</p>
        <div class="line">${btn('undo', '실행 취소', !undo.length)}${btn('prev', '이전', !page)}<time>${page + 1} / ${Math.ceil(rows.length / 20)}</time>${btn('next', '다음', (page + 1) * 20 >= rows.length)}</div>
        ${quietCard()}
        ${rows
          .slice(page * 20, page * 20 + 20)
          .map((r, k) => {
            const i = page * 20 + k;
            return `<div class="card"><b>${i + 1} · 원본 ${span(r)}</b><textarea data-text="${i}" rows="2" aria-label="${i + 1}번 자막" placeholder="자막 없음">${esc(r.text)}</textarea>
          <div class="line">${btn('seek:' + r.start, '보기')}${btn('up:' + i, '위로', !i)}${btn('down:' + i, '아래로', i === rows.length - 1)}${btn('split:' + i, '분할', r.end - r.start < 0.2)}${btn('delete:' + i, '삭제', rows.length === 1)}</div></div>`;
          })
          .join('')}`;
    }
    if (tab === 2) {
      const faces = track.filter((f) => f.faces.length).length;
      panel.innerHTML = `<h3>말하는 사람을 따라가기</h3><p>선택한 원본 구간을 초당 5회 분석합니다. 입 움직임과 음량으로 화자를 추정하고 두 사람이 번갈아 말하면 화면을 나눕니다. 소리가 없으면 입 움직임만 사용합니다.</p>
      <div class="card">${btn('track', '화자 위치 분석')}<p>${track.length ? `얼굴 검출 ${faces} / ${track.length}프레임 · 분할 ${track.filter((t) => t.split).length}프레임` : '추적 전에는 중앙을 보여 줍니다.'}</p>
      <div class="line">${Object.entries(modes)
        .map(([k, label]) => `<button data-mode="${k}" aria-pressed="${mode === k}">${label}</button>`)
        .join('')}</div></div>
      <p>가림이나 배경음이 있으면 화자가 다르게 잡힐 수 있습니다. 편집본 재생으로 확인하세요.</p>`;
    }
    if (tab === 3) {
      panel.innerHTML = `<h3>콘티와 원본 비교</h3><p>${guide}</p>
        <div class="line">${filePick('board', '콘티 JSON 열기', '.json')}${btn('add', '장면 추가')}${btn('review', '원본과 비교', !ready || !scenes.length)}</div>
        <p>장면별 5개 표본에서 소품, 한 사람의 상의 색과 화면 이동 방향을 확인합니다. 미검출은 누락 후보입니다. 입력한 조건이 자동 해석보다 우선합니다.</p>
        ${scenes
          .map(
            (s, i) => `<div class="card"><b>${i + 1}장면 · ${span(s)}</b>
          <div class="grid">${[
            ['start', '시작(초)'],
            ['end', '끝(초)'],
          ]
            .map(
              ([k, label]) =>
                `<label>${label}<input type="number" min="0" step="0.1" data-scene="${i}" data-field="${k}" value="${s[k]}"></label>`,
            )
            .join('')}</div>
          <label>영상 프롬프트<textarea rows="4" placeholder="남색 코트의 여행자가 빨간 우산을 들고 오른쪽으로 걷는다. 카메라는 옆에서 따라간다. 노란 문 앞에 멈춘다." data-scene="${i}" data-field="prompt">${esc(s.prompt)}</textarea></label>
          <div class="grid">${[
            ['character', '같은 인물', '여행자'],
            ['props', '소품', '우산, 가방'],
            ['wardrobe', '상의 색', '남색'],
            ['direction', '이동 방향', '오른쪽으로'],
          ]
            .map(
              ([k, label, h]) =>
                `<label>${label}<input data-scene="${i}" data-field="${k}" value="${esc(s[k])}" placeholder="${h}"></label>`,
            )
            .join('')}</div>
          <strong data-result>${esc(results[i]?.join(' · '))}</strong>
          <div class="line">${btn('seek:' + s.start, '원본 보기', !ready || s.start >= duration)}${btn('remove:' + i, '장면 삭제')}</div></div>`,
          )
          .join('')}
          ${scenes.length ? btn('boardSave', '검수용 콘티 JSON 저장') : ''}`;
    }
    if (tab === 4) {
      panel.innerHTML =
        `<h3>첫 3초 비교</h3><p>세 장면을 함께 재생하고 원하는 도입부를 선택하세요. 소리는 선택한 버전만 들립니다. 3초 뒤부터 영상과 자막은 같습니다.</p>` +
        (variants.length
          ? `<div class="trio">${variants
              .map(
                (v, i) => `<label>${'ABC'[i]} · ${v.t.toFixed(1)}초부터
      <canvas width="180" height="320" data-demo aria-label="${'ABC'[i]} 도입부"></canvas>
      <textarea rows="3" data-hook="${i}" maxlength="65" aria-label="${'ABC'[i]} 제목">${esc(v.title)}</textarea>
      <button data-act="pickHook:${i}" aria-pressed="${i === selected}">${'ABC'[i]} 선택</button></label>`,
              )
              .join('')}</div>
      <div class="line">${btn('compare', '동시 재생')}${btn('plain', '기존 도입부 유지')}</div>
      <p>${selected < 0 ? '현재 원본 도입부를 유지합니다.' : '영상 저장 시 ' + 'ABC'[selected] + ' 도입부를 반영합니다.'} 첫 3초의 제목은 영상에만 표시됩니다.</p>`
          : '<p>3초 이상인 구간을 선택하세요.</p>');
    }
    if (ready) playPreview(tab === 4 && variants.length > 0);
    if (tab === 4 && variants.length && ready) {
      const title = take()?.title || '기본 도입부';
      q('#time').textContent = '00:00 / ' + clock(lengthOf(rows));
      q('[data-act=play]').title = title;
    }
  }
  async function load(next, signal, fromParent = false) {
    status('원본을 확인하고 있습니다.');
    const m = await checkDecodable(next);
    signal.throwIfAborted();
    if (!m.video || !(m.info.duration > 0 && Number.isFinite(m.info.duration)))
      throw Error('재생 가능한 영상이 필요합니다.');
    release();
    file = next;
    media = m;
    url = URL.createObjectURL(next);
    original.src = url;
    original.hidden = false;
    view.hidden = false;
    q('#empty').hidden = true;
    cues =
      fromParent && Array.isArray(initial)
        ? initial.filter(
            (c) =>
              c &&
              typeof c.text === 'string' &&
              Number.isFinite(c.start) &&
              c.end > c.start &&
              Number.isFinite(c.end),
          )
        : [];
    undo = [];
    track = [];
    cuts = [];
    results = [];
    mode = 'auto';
    scanDone = false;
    page = 0;
    envelope = null;
    setRows(transcript(cues, 0, m.info.duration), false);
    render();
    if (m.info.duration <= 600 && tab === 0) {
      cuts = await transitions(m, signal, status);
      scanDone = true;
      render();
    }
    status('원본을 열었습니다. 추천 구간을 고르거나 직접 편집하세요.');
  }
  root.addEventListener('change', (event) => {
    const el = event.target;
    if (el.dataset.text != null) {
      const i = Number(el.dataset.text);
      undo.push(rows);
      if (undo.length > 30) undo.shift();
      // 조용한 곳을 빼서 나뉜 토막은 자막 하나이므로 함께 고친다.
      const old = rows[i].text;
      let last = i;
      while (rows[last + 1]?.cont && rows[last + 1].text === old) last++;
      rows = rows.map((r, j) => (j >= i && j <= last ? { ...r, text: el.value } : r));
      if (last > i) all('[data-text]').forEach((n) => +n.dataset.text > i && +n.dataset.text <= last && (n.value = el.value));
      resetHooks();
      enable();
      q('[data-act=undo]').disabled = false;
      playPreview();
      return;
    }
    if (el.dataset.hook != null) {
      variants[+el.dataset.hook].title = el.value;
      playPreview(true);
      return;
    }
    if (el.dataset.scene != null) {
      const field = el.dataset.field;
      scenes[+el.dataset.scene][field] = el.type === 'number' ? el.valueAsNumber : el.value;
      results = [];
      all('[data-result]').forEach((n) => (n.textContent = ''));
      const card = el.closest('.card'),
        row = scenes[+el.dataset.scene];
      card.querySelector('b').textContent = +el.dataset.scene + 1 + '장면 · ' + span(row);
      card.querySelector('[data-act^="seek"]').disabled =
        !media || !(row.start >= 0 && row.start < media.info.duration);
      return;
    }
    if (el.dataset.quiet) {
      const value = Number(el.value),
        key = el.dataset.quiet;
      if (key === 'threshold' || (el.value !== '' && value >= Number(el.min) && value <= Number(el.max))) quiet[key] = value;
      else status(`${el.min}초에서 ${el.max}초 사이로 적어 주세요.`);
      const top = q('section').scrollTop;
      render();
      q('section').scrollTop = top;
      return q(`[data-quiet=${key}]`).focus();
    }
    const next = el.files?.[0];
    if (!next) return;
    el.value = '';
    task(async (signal) => {
      if (el.id === 'video') return load(next, signal);
      if (next.size > 10 * 1024 * 1024) throw Error('대본과 콘티는 10MB 이하만 지원합니다.');
      const text = await next.text();
      signal.throwIfAborted();
      if (el.id === 'board') {
        scenes = parseBoard(JSON.parse(text));
        results = [];
        render();
        status(`콘티 ${scenes.length}장면을 열었습니다.`);
      } else {
        if (!media) throw Error('원본 영상을 먼저 여세요.');
        const parsed = parseCaptionFile(text, next.name);
        const timed = parsed.captions.filter((c) => c.start < media.info.duration && c.end > 0);
        if (!timed.length) throw Error('영상 구간과 겹치는 대사가 없습니다.');
        cues = timed;
        setRows(transcript(cues, 0, media.info.duration));
        tab = 0;
        page = 0;
        render();
        status(`대사 ${cues.length}개를 반영했습니다.`);
      }
    });
  });
  root.addEventListener('click', (event) => {
    const b = event.target.closest('button');
    if (!b || b.disabled) return;
    const [act, val, end] = (b.dataset.act || '').split(':'),
      i = Number(val);
    if (act === 'close') return close();
    if (busy || b.id === 'cancel') return;
    if (b.dataset.tab != null) {
      tab = +b.dataset.tab;
      status('');
      render();
      if (matchMedia('(max-width:800px)').matches) q('nav').scrollIntoView({ block: 'start' });
      else q('section').scrollTop = 0;
      return;
    }
    if (b.dataset.mode) {
      mode = b.dataset.mode;
      render();
      return;
    }
    if (act === 'seek') return seek(b.closest('.card')?.querySelector('[data-field=start]')?.valueAsNumber ?? i);
    if (act === 'play' || act === 'compare') {
      if (b.getAttribute('aria-pressed') === 'true') stop();
      else playPreview(act === 'compare', true);
      return;
    }
    if (act === 'scan')
      return task(async (signal) => {
        cuts = await transitions(media, signal, status);
        scanDone = true;
        render();
        status(`장면 전환 ${cuts.length}회 반영`);
      });
    if (act === 'quiet')
      return task(async (signal) => {
        envelope = await measure(media, signal, status);
        render();
        status('소리 크기를 쟀습니다. 기준을 바꾸면 결과가 바로 달라집니다.');
      });
    if (act === 'quietCut') {
      const spans = quietSpans(),
        before = lengthOf(rows);
      const next = cutRows(rows, spans);
      if (!next.length) return status('남는 구간이 없습니다. 기준을 바꿔 주세요.');
      page = 0;
      setRows(next);
      status(`${spans.length}군데를 빼서 ${(before - lengthOf(rows)).toFixed(1)}초 줄었습니다. 실행 취소로 되돌릴 수 있습니다.`);
    }
    if (act === 'track')
      return task(async (signal) => {
        if (lengthOf(rows) > 600) throw Error('분석할 구간을 10분 이내로 선택하세요.');
        status('얼굴 분석 모델을 불러오는 중입니다.');
        track = await follow(media, rows, vision, signal, status);
        mode = 'auto';
        render();
        status(
          track.some((f) => f.faces.length)
            ? '화자 추적을 적용했습니다.'
            : '얼굴을 찾지 못했습니다. 중앙 구도를 유지합니다.',
        );
      });
    if (act === 'review')
      return task(async (signal) => {
        status('소품 분석 모델을 불러오는 중입니다.');
        scenes = parseBoard(scenes);
        results = await review(media, scenes, vision, signal, status);
        render();
        status(`${results.length}장면을 확인했습니다. 각 장면의 원본을 대조하세요.`);
      });
    const name =
      (file?.name || 'story').replace(/\.[^.]+$/, '') + '-short' + (selected < 0 ? '' : '-' + 'ABC'[selected]);
    if (act === 'boardSave')
      return task(() => {
        const list = parseBoard(scenes);
        download(
          new Blob([JSON.stringify({ scenes: list }, null, 2)], { type: 'application/json' }),
          name + '-board.json',
        );
      });
    if (act === 'srt')
      return download(new Blob([srt(edited())], { type: 'text/plain;charset=utf-8' }), name + '.srt');
    if (act === 'save')
      return task(async (signal) => {
        status('저장을 준비합니다.');
        const blob = await encode({ file, info: media.info, rows, track, mode, hook: take() }, signal, status);
        signal.throwIfAborted();
        const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
        download(blob, name + '.' + ext);
        status(`${ext.toUpperCase()} · ${lengthOf(rows).toFixed(1)}초 다운로드를 시작했습니다.`);
      });
    if (act === 'all' || act === 'pick') {
      setRows(transcript(cues, i || 0, Number(end) || media.info.duration));
      tab = 1;
      page = 0;
      status('대사를 옮기거나 편집본을 재생하세요.');
    }
    if (act === 'prev') page--;
    if (act === 'next') page++;
    if (act === 'undo' && undo.length) setRows(undo.pop(), false);
    if (['delete', 'up', 'down', 'split'].includes(act)) {
      const next = rows.slice(),
        r = rows[i];
      if (act === 'delete') next.splice(i, 1);
      else if (act === 'split') {
        const at = original.currentTime;
        const t = at > r.start + 0.08 && at < r.end - 0.08 ? at : (r.start + r.end) / 2;
        const mid = Math.round(t * 1000) / 1000;
        next.splice(i, 1, { ...r, end: mid }, { ...r, start: mid, text: '' });
        status(`원본 ${mid.toFixed(2)}초에서 나눴습니다. 자막은 앞 구간에 남습니다.`);
      } else {
        const j = act === 'up' ? i - 1 : i + 1;
        [next[i], next[j]] = [next[j], next[i]];
        page = Math.floor(j / 20);
      }
      setRows(next);
    }
    if (act === 'pickHook') selected = i;
    if (act === 'plain') selected = -1;
    if (act === 'add') {
      const start = scenes.at(-1)?.end || 0;
      scenes.push({ start, end: start + 5, prompt: '', props: '', wardrobe: '', direction: '', character: '' });
      results = [];
    }
    if (act === 'remove') {
      scenes.splice(i, 1);
      results = [];
    }
    render();
    if (act === 'add') all('[data-field=prompt]').at(-1).focus();
  });
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  dialog.showModal();
  if (board)
    try {
      scenes = parseBoard(board);
    } catch (err) {
      status(err.message);
    }
  render();
  if (source) await task((signal) => load(source, signal, true));
}
