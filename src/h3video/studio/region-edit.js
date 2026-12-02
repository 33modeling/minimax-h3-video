export function openRegionEditor({clip, variant, url, timings, submit}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'vw-review-dialog';
  dialog.setAttribute('aria-label', '구간·대상 교정');
  dialog.innerHTML = `<form><h2>구간·대상 교정</h2>
    <label>대상 위치 <select name="anchor"><option value="first">시작점</option><option value="middle">중간점</option><option value="last">끝점</option></select></label>
    <p>화면에서 대상을 클릭하세요. 움직이는 대상은 끝점도 지정하면 중간점까지 지정하면 두 구간으로 나눠 따라갑니다.</p>
    <div style="position:relative;max-width:640px"><video muted playsinline preload="auto" style="display:block;width:100%"></video>
    <span aria-hidden="true" style="position:absolute;border:2px solid #ffc642;box-sizing:border-box;pointer-events:none"></span></div>
    <div class="vw-form">
      <label>시작(초)<input name="start" type="number" min="0" step="any" value="0" required></label>
      <label>끝(초)<input name="end" type="number" min="0" step="any" required></label>
      <label>중간점 시각(초) <input name="middleTime" type="number" min="0" step="any" placeholder="비우면 중앙"></label>
      <label>대상 중심 X (%)<input name="x" type="number" min="0" max="100" value="50" step="any" required></label>
      <label>대상 중심 Y (%)<input name="y" type="number" min="0" max="100" value="50" step="any" required></label>
      <label>영역 크기 (%)<input name="width" type="range" min="5" max="100" value="35"></label>
      <label class="vw-wide">교정 지시<textarea name="prompt" rows="2" maxlength="4000" required placeholder="컵을 파란 도자기 재질로 바꿔 주세요"></textarea></label>
    </div><p data-estimate></p><p role="status"></p><div class="vw-actions">
    <button value="preview" type="submit">움직임이 큰 최대 2초 시험</button>
    <button value="final" type="submit">구간 교정 후보 생성</button><button type="button" data-close>닫기</button></div></form>`;
  const form = dialog.querySelector('form'), f = form.elements;
  const video = form.querySelector('video'), marker = form.querySelector('span');
  const points = {first:{x:.5,y:.5}, middle:{x:.5,y:.5}, last:{x:.5,y:.5}};
  let middleChosen = false;
  let endChosen = false, sending = false;
  video.src = url;
  f.end.value = Math.min(variant.duration, 4);
  f.end.max = f.start.max = variant.duration;
  function seek() {
    if (video.readyState) video.currentTime = f.anchor.value === 'first' ? Number(f.start.value) :
      f.anchor.value === 'middle' ? (f.middleTime.valueAsNumber || (Number(f.start.value)+Number(f.end.value))/2) :
      Math.max(Number(f.start.value), Number(f.end.value) - 1 / variant.fps);
  }
  function draw() {
    const pos = points[f.anchor.value], size = Number(f.width.value);
    marker.style.width = marker.style.height = size+'%';
    marker.style.left = Math.min(100-size, Math.max(0, pos.x*100-size/2))+'%';
    marker.style.top = Math.min(100-size, Math.max(0, pos.y*100-size/2))+'%';
    const frames = Math.ceil(Math.max(0, f.end.valueAsNumber-f.start.valueAsNumber)*variant.fps);
    const dims = [variant.width, variant.height].map(n=>Math.min(n,Math.max(2,2*Math.round(n*size/200))));
    const scale = Math.min(1,1024/Math.max(...dims));
    const [w,h] = dims.map(n=>Math.max(2,2*Math.round(n*scale/2)));
    const previous = timings.find(r=>r.width===w && r.height===h);
    form.querySelector('[data-estimate]').textContent = previous && frames ?
      `같은 서버·모델·${w}×${h}에서 측정한 ${previous.samples}프레임 기준, 교정 호출 예상 ${Math.round(frames*previous.secondsPerFrame)}초 (대기·합성 제외)` :
      '미리보기는 밝기 변화량이 큰 구간에서 초당 최대 6프레임·대상 긴 변 최대 320px입니다. 같은 조건의 처리 기록이 생기면 예상 시간을 표시합니다.';
  }
  function move(x,y) {
    const spot = f.anchor.value;
    points[spot] = {x, y};
    if (spot==='last') endChosen=true;
    else if (spot==='middle') middleChosen=true;
    else if (!endChosen) points.last={x,y};
    draw();
  }
  video.onclick = event => {
    const rect=video.getBoundingClientRect();
    f.x.value = (100*(event.clientX-rect.left)/rect.width).toFixed(2);
    f.y.value = (100*(event.clientY-rect.top)/rect.height).toFixed(2);
    move(+f.x.value/100,+f.y.value/100);
  };
  f.x.oninput = f.y.oninput = ()=>move(+f.x.value/100,+f.y.value/100);
  f.anchor.onchange=()=>{const pos=points[f.anchor.value];f.x.value=100*pos.x;f.y.value=100*pos.y;seek();draw();};
  f.middleTime.oninput=f.start.oninput=f.end.oninput=()=>{seek();draw();};f.width.oninput=draw;
  form.onsubmit=async event=>{
    event.preventDefault();
    if(sending)return;
    const start=f.start.valueAsNumber,end=f.end.valueAsNumber,prompt=f.prompt.value.trim();
    const status=form.querySelector('[role=status]');
    if(!prompt || !(end-start>=1/variant.fps)) {status.textContent='교정 지시와 한 프레임 이상의 구간을 입력하세요.';return;}
    sending=true;
    for(const button of form.querySelectorAll('button'))button.disabled=true;
    try {
      await submit({clip:clip.id,source:variant.id,start,end,prompt,preview:event.submitter?.value==='preview',
        x:points.first.x,y:points.first.y,midpoint:middleChosen?{...points.middle,...(f.middleTime.value ? {time:f.middleTime.valueAsNumber} : {})}:null,lastX:points.last.x,lastY:points.last.y,fraction:Number(f.width.value)/100});
      dialog.close();
    } catch(error) {status.textContent=error.message;}
    finally {sending=false;for(const button of form.querySelectorAll('button'))button.disabled=false;}
  };
  form.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('cancel',e=>{if(sending)e.preventDefault();});
  dialog.onclose=()=>{video.pause();video.removeAttribute('src');video.load();dialog.remove();};
  document.body.append(dialog);draw();dialog.showModal();
}
