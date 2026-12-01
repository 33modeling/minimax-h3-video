// The original tab owns the scene identity. Only this exact popup may return a frame.
export async function editFrame({video, scene, submit, notify}) {
  if (!video || video.readyState < 2 || video.seeking) throw Error('영상을 멈추고 프레임이 표시된 뒤 다시 시도하세요.');
  video.pause();
  const timecode = video.currentTime;
  const frame = document.createElement('canvas');
  frame.width = video.videoWidth;
  frame.height = video.videoHeight;
  frame.getContext('2d').drawImage(video, 0, 0);
  const localArcade = /^\/(?:games|play)\//.test(location.pathname);
  const target = new URL(localArcade ? '/games/image-maker/' : '/image-maker/', location.origin);
  const token = crypto.randomUUID();
  target.searchParams.set('edit-frame', token);
  const popup = window.open('about:blank', '_blank');
  if (!popup) throw Error('이미지 편집기를 열 수 있도록 팝업을 허용하세요.');
  let timeout;
  const stop = () => {
    clearTimeout(timeout);
    window.removeEventListener('message', receive);
  };
  let picture, busy = false;
  const reply = (type, payload = {}) => popup.postMessage({type, token, ...payload}, target.origin);
  async function receive(event) {
    if (event.origin !== target.origin || event.source !== popup || event.data?.token !== token) return;
    if (event.data.type === 'frame-editor-ready') {
      reply('frame-editor-source', {picture, timecode, scene});
    } else if (event.data.type === 'frame-editor-return' && !busy) {
      busy = true;
      try {
        if (!(event.data.picture instanceof Blob) || event.data.picture.type !== 'image/png') throw Error('PNG 수정본이 필요합니다.');
        await submit(event.data.picture, timecode);
        reply('frame-editor-accepted');
        notify('원래 시각의 프레임 교정을 시작했습니다. 완료되면 새 영상 후보에서 확인하세요.');
        stop();
      } catch (error) {
        reply('frame-editor-error', {message:error.message});
        busy = false;
      }
    }
  }
  try {
    picture = await new Promise((resolve, reject) => frame.toBlob(value => value ? resolve(value) : reject(Error('프레임을 읽지 못했습니다.')), 'image/png'));
    const response = await fetch(target.pathname, {method:'HEAD', cache:'no-store'});
    if (!response.ok) throw Error('같은 허브의 이미지 편집기에 연결할 수 없습니다.');
    window.addEventListener('message', receive);
    timeout = setTimeout(stop, 30*60*1000);
    popup.location.replace(target.href);
  } catch (error) {
    stop();
    popup.close();
    throw error;
  }
}

const button = (label, action) => {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = label;
  control.addEventListener('click', action);
  return control;
};

export function mountFrameComparison(box) {
  const [original, candidate] = box.querySelectorAll('video');
  delete box.dataset.compareRegion;
  if (!original || !candidate) return;
  original.dataset.compareOriginal = '';
  candidate.dataset.compareCandidate = '';
  candidate.controls = false;
  candidate.muted = true;
  const sync = () => {
    if (candidate.readyState >= 1 && Math.abs(original.currentTime - candidate.currentTime) > .025) {
      candidate.currentTime = Math.min(original.currentTime, candidate.duration);
    }
  };
  const pause = () => { candidate.pause(); sync(); };
  original.addEventListener('play', () => {
    sync();
    candidate.play().catch(() => original.pause());
  });
  original.addEventListener('pause', pause);
  original.addEventListener('seeked', sync);
  original.addEventListener('seeking', sync);
  original.addEventListener('ratechange', () => { candidate.playbackRate = original.playbackRate; });
  original.addEventListener('timeupdate', () => {
    if (Math.abs(original.currentTime - candidate.currentTime) > .12) sync();
  });
  candidate.addEventListener('loadedmetadata', sync);
  candidate.addEventListener('ended', () => original.pause());

  const form = document.createElement('div');
  form.className = 'vw-form';
  const region = [];
  for (const [label, value, min] of [['가로 시작 (%)', 25, 0], ['세로 시작 (%)', 25, 0], ['너비 (%)', 50, 1], ['높이 (%)', 50, 1]]) {
    const field = document.createElement('label'), input = document.createElement('input');
    input.type = 'number'; input.min = min; input.max = 100; input.value = value;
    field.append(label, input); form.append(field); region.push(input);
  }
  const readRegion = () => {
    const rect = region.map(field => field.valueAsNumber / 100);
    if (region.some(field => !field.value || !field.checkValidity()) || rect[0]+rect[2] > 1 || rect[1]+rect[3] > 1) {
      delete box.dataset.compareRegion;
      return null;
    }
    box.dataset.compareRegion = JSON.stringify(rect);
    return rect;
  };
  const status = document.createElement('output');
  status.setAttribute('aria-live','polite');
  form.addEventListener('input', () => {readRegion(); status.textContent='';});
  readRegion();
  const group = document.createElement('details');
  const heading = document.createElement('summary');
  heading.textContent = '같은 시점의 영역 안팎 변화량';
  const measure = button('현재 프레임 측정', () => {
    try {
      const rect = readRegion();
      if (!rect) throw Error('시작 위치와 너비·높이의 합을 100% 이하로 입력하세요.');
      if ([original, candidate].some(v => v.readyState < 2 || v.seeking)) throw Error('두 프레임을 불러온 뒤 측정하세요.');
      original.pause(); pause();
      if (candidate.seeking || Math.abs(original.currentTime-candidate.currentTime) > .025) throw Error('두 영상의 같은 시점으로 이동한 뒤 측정하세요.');
      const canvas = document.createElement('canvas');
      canvas.width = 240; canvas.height = Math.max(1,Math.min(480,Math.round(240*original.videoHeight/original.videoWidth)));
      const ctx = canvas.getContext('2d',{willReadFrequently:true});
      const sample = video => {
        ctx.drawImage(video,0,0,canvas.width,canvas.height);
        return ctx.getImageData(0,0,canvas.width,canvas.height).data;
      };
      const a = sample(original), b = sample(candidate), totals=[0,0], counts=[0,0];
      const [x,y,w,h] = rect;
      for(let i=0;i<a.length;i+=4) {
        const nx=((i/4)%canvas.width+.5)/canvas.width, ny=(Math.floor(i/4/canvas.width)+.5)/canvas.height;
        const part=Number(nx>=x&&nx<x+w&&ny>=y&&ny<y+h);
        counts[part]++;
        for(let c=0;c<3;c++) totals[part]+=Math.abs(a[i+c]-b[i+c]);
      }
      const percent = part => counts[part] ? (100*totals[part]/(765*counts[part])).toFixed(1)+'%' : '표본 없음';
      status.textContent = original.currentTime.toFixed(3)+'초 · 평균 RGB 차이 · 영역 안 '+percent(1)+' · 영역 밖 '+percent(0);
    } catch(error) {
      status.textContent = error.name === 'SecurityError' ? '서버의 프레임 읽기 권한이 필요합니다.' : error.message;
    }
  });
  group.append(heading,form,measure,status);
  const download = document.createElement('button'); download.type='button';
  download.dataset.compareExport=''; download.textContent='비교 화면 PNG 저장';
  const exportStatus=document.createElement('span'); exportStatus.dataset.compareExportStatus=''; exportStatus.setAttribute('role','status');
  box.append(group,download,exportStatus);
}
