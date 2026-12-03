async function detectCuts(video, duration) {
  const canvas = document.createElement('canvas');
  canvas.width = 48;
  canvas.height = 27;
  const context = canvas.getContext('2d', {willReadFrequently: true});
  const starts = [0];
  let previous;
  for (let time = 0; time < duration; time += Math.max(.25, duration / 600)) {
    if (Math.abs(video.currentTime - time) > .01) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          video.removeEventListener('seeked', ready);
          reject(Error('영상 프레임을 읽지 못했습니다.'));
        }, 5000);
        function ready() { clearTimeout(timer); resolve(); }
        video.addEventListener('seeked', ready, {once: true});
        video.currentTime = time;
      });
    }
    context.drawImage(video, 0, 0, 48, 27);
    const frame = context.getImageData(0, 0, 48, 27).data;
    if (previous && time - starts.at(-1) >= .75 && duration - time >= .75) {
      let difference = 0;
      for (let i = 0; i < frame.length; i += 4) {
        difference += Math.abs(frame[i]-previous[i]) + Math.abs(frame[i+1]-previous[i+1]) +
          Math.abs(frame[i+2]-previous[i+2]);
      }
      if (difference / (48 * 27 * 765) > .24) starts.push(time);
    }
    previous = frame;
  }
  return starts.map((start, i) => [start, starts[i+1] ?? duration]);
}

export function openCorrectionQueue({project, clip, source, url, submit, refresh}) {
  const storageKey = 'h3-correction-queue:'+url+':'+project.id+':'+clip.id;
  let jobs = JSON.parse(localStorage.getItem(storageKey) || '[]');
  const dialog = document.createElement('dialog');
  dialog.className = 'vw-review-dialog';
  dialog.innerHTML = `<h2>컷별 교정 대기열</h2><video controls preload="auto" crossorigin="anonymous" style="width:min(100%,600px)"></video>
    <p><button data-detect>자동 컷 감지</button> <button data-close>닫기</button></p>
    <label>후보별 교정 지시 <textarea rows="3" placeholder="후보 하나당 한 줄"></textarea></label>
    <label>외형 참조 장면 <select data-reference></select></label><label><input type="checkbox" data-preview checked> 짧은 미리보기로 등록</label><label>후보 모델 <select data-provider><option value="qwen-image">Qwen 기본</option><option value="qwen-image-turbo">Qwen Turbo</option><option value="qwen-image-quantized">Qwen 양자화</option></select></label><div data-cuts></div><p><button data-queue>선택 구간 후보 등록</button>
    <button data-pending>대기 작업 실행</button> <button data-failed>실패만 재시도</button></p>
    <p role="status"></p><ol></ol><div data-candidates style="display:flex;flex-wrap:wrap;gap:1rem"></div>`;
  const get = selector => dialog.querySelector(selector);
  const video = get('video');
  const status = get('[role=status]');
  video.src = url;
  const reference = get('[data-reference]');
  reference.add(new Option('없음', ''));
  for (const candidate of project.clips) {
    if (candidate.selected || candidate.image) reference.add(new Option(candidate.label, candidate.id));
  }
  let cuts = [[0, source.duration]], running = false;
  function renderCuts() {
    get('[data-cuts]').replaceChildren(...cuts.map(([start,end], index) => {
      const row = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = true;
      checkbox.value = index;
      row.append(checkbox, ' '+start.toFixed(2)+'–'+end.toFixed(2)+'초 ');
      return row;
    }));
  }
  const selections = new Set();
  function compare() {
    get('[data-candidates]').replaceChildren(...[...selections].map(job => {
      const card = document.createElement('section');
      card.style.flex = '1 1 220px';
      const title = document.createElement('p');
      title.textContent = job.prompt+' · '+(job.provider || 'qwen-image');
      const player = document.createElement('video');
      player.dataset.sourceStart = job.preview ? String(job.result?.start ?? job.start) : '0';
      player.controls = true;
      player.preload = 'metadata';
      player.style.width = '100%';
      player.src = new URL(job.resultUrl, url);
      card.append(title, player);
      return card;
    }));
    const players = [...get('[data-candidates]').querySelectorAll('video')];
    if (players.length < 2) return;
    const leader = players[0];
    for (const follower of players.slice(1)) {
      follower.controls = false;
      follower.muted = true;
      const offset = Number(leader.dataset.sourceStart) - Number(follower.dataset.sourceStart);
      const align = () => {
        const time = leader.currentTime + offset;
        const available = time >= 0 && time < follower.duration;
        follower.style.visibility = available ? 'visible' : 'hidden';
        if (!available) {
          follower.pause();
          return;
        }
        if (Math.abs(follower.currentTime - time) > .15) follower.currentTime = time;
        if (!leader.paused && follower.paused) follower.play().catch(() => {});
      };
      follower.addEventListener('loadedmetadata', align);
      for (const event of ['play', 'seeked', 'timeupdate']) leader.addEventListener(event, align);
      leader.addEventListener('pause', () => follower.pause());
      align();
    }
  }
  const save = () => {

    get('ol').replaceChildren(...jobs.map(job => {
      const row = document.createElement('li');
      row.textContent = job.start.toFixed(2)+'초 · '+job.prompt+' · '+job.state;
      if (job.seconds != null) row.append(' · '+job.seconds+'초 소요');
      const result = clip.variants.find(item => item.id === job.result) || (job.result?.url ? job.result : null);
      if (result?.url) job.resultUrl = result.url;
      if (job.resultUrl) {
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = selections.has(job);
        toggle.setAttribute('aria-label', '나란히 비교 '+job.prompt);
        toggle.onchange = () => {
          if (toggle.checked && selections.size < 3) selections.add(job);
          else { selections.delete(job); toggle.checked = false; }
          compare();
        };
        row.append(toggle);
        const link = document.createElement('a');
        link.href = new URL(job.resultUrl, url);
        link.textContent = ' 후보 열기';
        row.append(link);
      }
      if (job.preview && job.state === '완료') {
        const finish = document.createElement('button');
        finish.textContent = '이 후보의 최종 교정 등록';
        finish.onclick = () => {
          if (running || jobs.length >= 200) return;
          jobs.push({start:job.start,end:job.end,prompt:job.prompt,referenceClip:job.referenceClip,provider:job.provider,state:'대기'});
          save();
        };
        row.append(' ', finish);
      }
      if (job.error) row.append(' · '+job.error);
      return row;
    }));
    localStorage.setItem(storageKey, JSON.stringify(jobs));
  };
  const guard = action => async () => {
    if (running) return;
    running = true;
    try { await action(); } catch (error) { status.textContent = error.message; }
    finally { running = false; }
  };
  get('[data-detect]').onclick = guard(async () => {
    if (video.readyState < 2) throw Error('영상이 로딩된 뒤 다시 눌러 주세요.');
    video.pause();
    status.textContent = '컷을 찾고 있습니다.';
    cuts = await detectCuts(video, source.duration);
    renderCuts();
    status.textContent = cuts.length+'개 구간을 찾았습니다.';
  });
  get('[data-queue]').onclick = guard(() => {
    const prompts = get('textarea').value.split('\n').map(value => value.trim()).filter(Boolean);
    const checked = [...get('[data-cuts]').querySelectorAll(':checked')];
    if (!prompts.length || !checked.length) throw Error('대상 구간과 교정 지시를 입력하세요.');
    if (jobs.length + prompts.length * checked.length > 200) throw Error('한 장면에는 최대 200개 후보를 등록할 수 있습니다.');
    for (const checkbox of checked) {
      const [start,end] = cuts[Number(checkbox.value)];
      for (const prompt of prompts) jobs.push({start,end,prompt,referenceClip:reference.value,provider:get('[data-provider]').value,preview:get('[data-preview]').checked,state:'대기'});
    }
    save();
  });
  async function run(state) {
    for (const job of jobs.filter(item => item.state === state || (state === '대기' && item.state === '실행 중'))) {
      let current = await refresh();
      if (job.state !== '실행 중') {
        if (current.busy) throw Error('현재 영상 작업이 끝난 뒤 다시 실행하세요.');
        job.state = '실행 중';
        delete job.error;
        save();
        try {
          current = await submit({clip:clip.id,source:source.id,start:job.start,end:job.end,
            prompt:job.prompt,referenceClip:job.referenceClip,provider:job.provider,x:.5,y:.5,lastX:.5,lastY:.5,fraction:1,preview:Boolean(job.preview)});
          job.task = current.task.id;
          save();
        } catch (error) {
          job.state = '실패'; job.error = error.message; save(); continue;
        }
      }
      while (current.busy && current.task?.id === job.task && dialog.open) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        current = await refresh();
      }
      if (!dialog.open) return;
      const matching = current.task?.id === job.task;
      job.state = matching && current.task.status === 'done' ? '완료' : '실패';
      if (job.state === '완료') {
        job.result = job.preview ? current.outputs.find(output => output.file === current.task.result) : current.task.result;
        job.seconds = current.task.metrics?.elapsedSeconds;
        clip = current.clips.find(item => item.id === clip.id) ?? clip;
      }
      else job.error = matching ? current.task.error || current.task.message : '서버 작업 기록을 확인하세요.';
      save();
    }
    status.textContent = '대기열 상태를 갱신했습니다.';
  }
  get('[data-pending]').onclick = guard(() => run('대기'));
  get('[data-failed]').onclick = guard(() => run('실패'));
  get('[data-close]').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  renderCuts();
  save();
  dialog.showModal();
}
