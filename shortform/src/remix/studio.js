// 영상 작업실에서만 쓰는 진입점. 숏폼 편집실과 변환기는 같은 Mediabunny를 쓴다.
export { openRemix } from './index.js';
import {
  ALL_FORMATS, HLS, BlobSource, BufferTarget, Conversion, Input, Output, canEncodeAudio,
  Mp4OutputFormat, OggOutputFormat, WavOutputFormat, WebMOutputFormat,
} from 'mediabunny';
import license from '../../node_modules/mediabunny/LICENSE?raw';
import lgpl from '../../LGPL-2.1.txt?raw';
import styles from './style.css?inline';
import convertStyles from './convert.css?inline';

const targets = {
  mp4: { label: 'MP4 영상 · H.264 / AAC', format: Mp4OutputFormat, video: 'avc', audio: 'aac', type: 'video/mp4' },
  webm: { label: 'WebM 영상 · VP9 / Opus', format: WebMOutputFormat, video: 'vp9', audio: 'opus', type: 'video/webm' },
  wav: { label: 'WAV 소리만 · PCM 16비트', format: WavOutputFormat, audio: 'pcm-s16', type: 'audio/wav' },
  m4a: { label: 'M4A 소리만 · AAC', format: Mp4OutputFormat, audio: 'aac', type: 'audio/mp4' },
  ogg: { label: 'Ogg 소리만 · Opus', format: OggOutputFormat, audio: 'opus', type: 'audio/ogg' },
};
const size = (n) => n < 1048576 ? Math.ceil(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';

export function openConverter() {
  if (document.querySelector('[data-converter]')) return;
  const host = document.createElement('div');
  host.dataset.converter = '';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${styles}\n${convertStyles}</style>
    <dialog aria-labelledby="convert-title">
      <header><h2 id="convert-title">파일 형식 변환</h2><button id="close">닫기</button></header>
      <section>
        <p>영상이나 소리 파일을 이 기기에서 변환합니다. 영상에서 소리만 따로 저장할 수도 있습니다.</p>
        <div class="line">
          <label class="file">파일 열기<input type="file" accept="video/*,audio/*,.mkv,.mov,.m4a,.ogg,.flac"></label>
          <p id="source">MP4, WebM, MOV, MP3, WAV 등</p>
        </div>
        <label>저장 형식<select disabled></select></label>
        <p>영상과 소리가 여러 개면 기본 트랙만 담습니다. 별도 자막은 빠집니다.</p>
        <div class="line">
          <button class="primary" id="convert" disabled>변환 시작</button>
          <button id="stop" hidden>중지</button>
          <p role="status"></p>
        </div>
        <progress aria-label="변환 진행률" max="1" hidden></progress>
        <div id="result" hidden>
          <video controls playsinline hidden aria-label="변환한 영상"></video>
          <audio controls hidden aria-label="변환한 소리"></audio>
          <a class="file primary" download></a>
        </div>
        <details><summary>지원 범위와 오픈 소스</summary>
          <p>브라우저가 지원하는 형식만 변환할 수 있습니다. 결과를 메모리에 보관하므로 큰 파일은 변환에 실패할 수 있습니다.</p>
          <a href="https://github.com/Vanilagy/mediabunny/tree/9d36fc5779b254904bc609e66f2cd80ed8390b4b" target="_blank" rel="noopener noreferrer">Mediabunny 1.61.3 원본 코드</a>
          <details><summary>MPL-2.0 전문</summary><pre id="mpl"></pre></details>
          <p>브라우저가 AAC 변환을 지원하지 않으면 @mediabunny/aac-encoder 1.61.3에 포함된 FFmpeg의 libavcodec을 씁니다.</p>
          <a href="https://github.com/FFmpeg/FFmpeg" target="_blank" rel="noopener noreferrer">FFmpeg 원본 코드</a>
          <a href="https://github.com/Vanilagy/mediabunny/tree/9d36fc5779b254904bc609e66f2cd80ed8390b4b/packages/aac-encoder" target="_blank" rel="noopener noreferrer">AAC 변환기 원본 코드와 빌드 방법</a>
          <details><summary>LGPL-2.1 이상 · 2.1 전문</summary><pre id="lgpl"></pre></details>
        </details>
      </section>
    </dialog>`;
  const find = (selector) => root.querySelector(selector);
  find('#mpl').textContent = license;
  find('#lgpl').textContent = lgpl;
  const dialog = find('dialog'), picker = find('input'), select = find('select');
  const start = find('#convert'), stop = find('#stop'), progress = find('progress');
  const status = find('[role=status]'), result = find('#result'), download = find('[download]');
  for (const [ext, target] of Object.entries(targets)) select.add(new Option(target.label, ext));

  let input, video, audio, job, cancelled = false;
  function clearResult() {
    if (result.hidden) return;
    for (const player of result.querySelectorAll('video,audio')) {
      player.pause();
      player.removeAttribute('src');
      player.load();
      player.hidden = true;
    }
    URL.revokeObjectURL(download.href);
    download.removeAttribute('href');
    result.hidden = true;
  }

  function cancel() {
    cancelled = true;
    stop.disabled = true;
    status.textContent = '중지하고 있습니다.';
    if (job) void job.cancel().catch(() => {});
  }
  find('#close').onclick = () => dialog.close();
  dialog.onclose = () => {
    cancel();
    clearResult();
    input?.dispose();
    host.remove();
  };
  stop.onclick = cancel;
  select.onchange = () => {
    clearResult();
    status.textContent = '';
  };
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    clearResult();
    input?.dispose();
    start.disabled = select.disabled = picker.disabled = true;
    find('#source').textContent = file.name + ' · ' + size(file.size);
    status.textContent = '파일을 확인하고 있습니다.';
    input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS.filter(f => f !== HLS) });
    try {
      [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
      if (!video && !audio) throw Error();
      for (const option of select.options) option.disabled = targets[option.value].video ? !video : !audio;
      select.value = video ? (/\.mp4$/i.test(file.name) ? 'webm' : 'mp4') : 'wav';
      status.textContent = video ? (audio ? '영상과 소리가 있습니다.' : '소리가 없는 영상입니다.') : '소리 파일입니다.';
      start.disabled = select.disabled = false;
    } catch {
      input.dispose();
      input = null;
      status.textContent = '파일을 읽을 수 없습니다. 다른 영상이나 소리 파일을 열어 주세요.';
    } finally {
      picker.disabled = false;
    }
  };

  start.onclick = async () => {
    clearResult();
    const ext = select.value, target = targets[ext];
    cancelled = false;
    start.disabled = picker.disabled = select.disabled = true;
    stop.hidden = stop.disabled = progress.hidden = false;
    progress.removeAttribute('value');
    status.textContent = '변환을 준비하고 있습니다.';
    try {
      if (target.audio === 'aac' && audio && !(await canEncodeAudio('aac'))) {
        const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
        registerAacEncoder();
      }
      if (cancelled) return;
      const output = new Output({ format: new target.format(), target: new BufferTarget() });
      job = await Conversion.init({
        input, output, tracks: 'primary', showWarnings: false, tags: {},
        video: target.video ? { codec: target.video } : { discard: true },
        audio: { codec: target.audio },
      });
      if (cancelled) return;
      // 일부 트랙을 못 읽어도 isValid가 참일 수 있다. 의도하지 않은 무음·소리 전용 출력을 막는다.
      if (!job.isValid || (target.video && !job.utilizedTracks.includes(video)) ||
          (audio && !job.utilizedTracks.includes(audio))) {
        status.textContent = '이 브라우저로 변환할 수 없는 조합입니다. 다른 형식을 선택해 주세요.';
        return;
      }
      job.onProgress = (fraction) => {
        if (cancelled) return;
        progress.value = fraction;
        status.textContent = '변환 중 · ' + Math.floor(fraction * 100) + '%';
      };
      await job.execute();
      if (cancelled) return;
      const blob = new Blob([output.target.buffer], { type: target.type });
      const player = find(target.video ? 'video' : 'audio');
      player.src = download.href = URL.createObjectURL(blob);
      download.download = picker.files[0].name.replace(/\.[^.]+$/, '') + '-변환.' + ext;
      download.textContent = ext.toUpperCase() + ' 내려받기 · ' + size(blob.size);
      player.hidden = result.hidden = false;
      status.textContent = '변환을 마쳤습니다.';
    } catch {
      status.textContent = '변환하지 못했습니다. 다른 형식이나 더 작은 파일로 다시 시도해 주세요.';
    } finally {
      if (cancelled) status.textContent = '변환을 중지했습니다.';
      job = null;
      stop.hidden = progress.hidden = true;
      start.disabled = picker.disabled = select.disabled = false;
    }
  };
  document.body.append(host);
  dialog.showModal();
}
