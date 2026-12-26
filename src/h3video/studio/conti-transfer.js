// 영상 콘티 ↔ Maker. 원래 장면 ID는 선택 순서와 분리하고 첫 프레임은 파일명으로 맞춘다.
const IMAGE_TYPES = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp']]);
const VIDEO_TYPES = new Map([['video/mp4', 'mp4'], ['video/webm', 'webm'], ['video/quicktime', 'mov']]);
const text = value => typeof value === 'string' ? value.trim() : '';

export function prepareConti({project, frames = []}) {
  const scenes = project?.board?.scenes;
  if (!Array.isArray(scenes) || !scenes.length || !Array.isArray(frames)) throw Error('보낼 콘티 장면을 확인해 주세요.');
  const ids = new Set(), pictures = new Map(), images = [];
  for (const item of frames) {
    const file = item?.file;
    if (!(file instanceof File) || !file.size || !IMAGE_TYPES.has(file.type)) throw Error('첫 프레임은 PNG, JPEG, WebP 그림으로 보내 주세요.');
    if (file.size > 25 * 1024 * 1024) throw Error('첫 프레임은 25MB 이하의 그림으로 보내 주세요.');
    if (pictures.has(item.sceneId)) throw Error('한 장면에 첫 프레임이 두 장 있습니다.');
    pictures.set(item.sceneId, file);
  }
  const clips = scenes.map((scene, index) => {
    const prompt = text(scene?.videoPrompt) || text(scene?.imagePrompt) || text(scene?.visual);
    if (!text(scene?.id) || ids.has(scene.id)) throw Error('장면 ID가 없거나 중복됩니다.');
    if (!prompt || !Number.isSafeInteger(scene.duration) || scene.duration < 1) throw Error((index + 1) + '번째 장면의 프롬프트와 길이를 확인해 주세요.');
    ids.add(scene.id);
    const clip = {
      sceneId: scene.id, title: text(scene.title) || '장면 ' + (index + 1), seconds: scene.duration,
      prompt: prompt + (text(scene.negativePrompt) ? '\nAvoid: ' + text(scene.negativePrompt) : ''),
      text: text(scene.caption), about: text(scene.visual)
    };
    const picture = pictures.get(scene.id);
    if (picture) {
      clip.image = 'frame-' + (index + 1) + '.' + IMAGE_TYPES.get(picture.type);
      images.push(new File([picture], clip.image, {type: picture.type}));
    }
    return clip;
  });
  if (images.length !== frames.length) throw Error('보낸 장면에 속하지 않는 그림이 있습니다.');
  const story = {title: text(project.board.title) || '영상 콘티', ratio: project.brief?.ratio, cast: project.brief?.cast, clips};
  return {story, images, json: new File([JSON.stringify(story)], 'frame-storyboard.json', {type: 'application/json'})};
}

export function completedVideos(items, submitted, editor) {
  const rows = [];
  function add(path, label, sceneId) {
    if (typeof path === 'string' && path.startsWith('/files/') && new URL(path, 'https://maker.invalid').pathname.startsWith('/files/')) {
      rows.push({path, label, sceneId});
    }
  }
  if (editor) add(editor.url, '편집실 · ' + editor.label);
  for (const item of items) {
    const title = item.title || item.id;
    const targets = submitted.get(item.id);
    if (item.kind === 'story') {
      item.clips.forEach((clip, index) => {
        if (clip.status === 'completed') add(clip.video_url, title + ' · ' + (index + 1) + '. ' + clip.label, targets?.[index]);
      });
    }
    if (item.status === 'completed') add(item.video_url, title + (item.kind === 'story' ? ' · 전체 영상' : ''), targets?.length === 1 ? targets[0] : undefined);
  }
  return rows;
}

export function connectConti({transferId, panel, load, results, editorResult, full, toast}) {
  const source = window.opener, origin = location.origin;
  const post = (type, data = {}) => source.postMessage({type, transferId, ...data}, origin);
  const submitted = new Map(), saved = new Set();
  const find = selector => panel.querySelector(selector);
  const scene = find('[data-frame-scene]'), output = find('[data-frame-output]'), picker = find('input');
  const preview = find('video'), send = find('button'), status = find('[role=status]');
  let loaded, busy = false, pending = '', timer, localUrl, digest = '';
  const lock = value => {
    busy = value;
    for (const control of [scene, output, picker]) control.disabled = busy;
    send.disabled = busy || !(output.value || picker.files.length);
  };
  function updateVideos() {
    if (!loaded || busy) return;
    const videos = completedVideos(results(), submitted, editorResult());
    const next = JSON.stringify(videos);
    if (next === digest) return;
    digest = next;
    const selected = output.value;
    output.replaceChildren(new Option(videos.length ? '결과 선택' : '완성된 영상 없음', ''));
    for (const video of videos) {
      const option = new Option(video.label, video.path);
      if (video.sceneId) option.dataset.sceneId = video.sceneId;
      output.add(option);
    }
    output.value = selected;
    if (selected && !output.value) showPreview();
  }
  function showPreview() {
    if (localUrl) URL.revokeObjectURL(localUrl);
    const file = picker.files[0];
    localUrl = file ? URL.createObjectURL(file) : '';
    const url = localUrl || full(output.value);
    preview.hidden = !url;
    if (url) preview.src = url;
    else { preview.removeAttribute('src'); preview.load(); }
    status.textContent = '';
    lock(false);
  }
  output.onfocus = updateVideos;
  output.onchange = () => {
    picker.value = '';
    const target = output.selectedOptions[0]?.dataset.sceneId;
    if (target) scene.value = target;
    showPreview();
  };
  picker.onchange = () => {
    if (picker.files.length) output.value = '';
    showPreview();
  };
  scene.onchange = () => { status.textContent = ''; };
  function finish(message) {
    clearTimeout(timer);
    pending = '';
    lock(false);
    status.textContent = message;
    updateVideos();
  }
  send.onclick = async () => {
    if (busy || !scene.value) return;
    lock(true);
    status.textContent = '영상을 준비하고 있습니다.';
    try {
      if (source.closed) throw Error('원래 콘티 창이 닫혔습니다. 콘티에서 Maker를 다시 열어 주세요.');
      let file = picker.files[0];
      if (!file) {
        const response = await fetch(full(output.value), {signal: AbortSignal.timeout(90000), redirect: 'error'});
        if (!response.ok) throw Error('완성 영상을 불러오지 못했습니다. 파일을 직접 골라 주세요.');
        if (Number(response.headers.get('content-length')) > 100 * 1024 * 1024) throw Error('100MB 이하의 영상으로 다시 시도해 주세요.');
        const blob = await response.blob();
        const type = blob.type === 'application/octet-stream' && /\.mp4$/i.test(output.value) ? 'video/mp4' : blob.type;
        file = new File([blob], 'scene-' + (scene.selectedIndex + 1) + '.' + VIDEO_TYPES.get(type), {type});
      }
      if (!file.size || !VIDEO_TYPES.has(file.type)) throw Error('비어 있지 않은 MP4, WebM, MOV 파일을 골라 주세요.');
      if (file.size > 100 * 1024 * 1024) throw Error('100MB 이하의 영상으로 다시 시도해 주세요.');
      pending = scene.value;
      post('frame-result', {sceneId: pending, file});
      status.textContent = '콘티에 저장하고 있습니다.';
      timer = setTimeout(() => finish('저장 확인을 받지 못했습니다. 원래 콘티 창을 확인해 주세요.'), 30000);
    } catch (error) { finish(error.message); }
  };
  addEventListener('message', event => {
    const data = event.data;
    if (event.source !== source || event.origin !== origin || data?.transferId !== transferId) return;
    if (data.type === 'frame-saved' && pending && pending === data.sceneId) {
      saved.add(pending);
      const current = scene.selectedOptions[0];
      current.textContent = current.dataset.title + ' · 저장됨';
      finish('콘티에 저장했습니다. ' + saved.size + '/' + scene.length + '개 장면');
    } else if (data.type === 'frame-error' && pending && (!data.sceneId || data.sceneId === pending)) {
      finish(text(data.error) || '콘티에 영상을 저장하지 못했습니다.');
    } else if (data.type === 'creative-conti-handoff') {
      try {
        if (!loaded) {
          const input = prepareConti(data);
          load(input);
          loaded = {json:input.json, story:input.story};
          for (const [i, clip] of input.story.clips.entries()) {
            const option = new Option((i + 1) + '. ' + clip.title, clip.sceneId);
            option.dataset.title = option.textContent;
            scene.add(option);
          }
          find('[data-frame-summary]').textContent = input.story.title + ' · 장면 ' + scene.length + '개 · 첫 프레임 ' + input.images.length + '장';
          panel.hidden = false;
          updateVideos();
          toast('콘티를 받았습니다. 장면을 확인하고 영상 만들기를 눌러 주세요.');
        }
        post('frame-accepted');
      } catch (error) { toast(error.message); post('frame-error', {error: error.message}); }
    }
  });
  post('video-maker-ready');
  return {
    updateVideos,
    track(id, json) {
      if (loaded && json === loaded.json) submitted.set(id, loaded.story.clips.map(clip => clip.sceneId));
    }
  };
}
