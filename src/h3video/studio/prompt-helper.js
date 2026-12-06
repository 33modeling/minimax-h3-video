// 짧은 프롬프트 → 자세한 이미지·영상 생성 프롬프트.
// 두 가지 방법: ① 로컬 LLM(vLLM의 Qwen 등)에 바로 보내기 ② 요청문을 복사해 아무 AI 대화창에 붙여 넣고, 받은 답을 다시 붙여 넣기.
// 답 형식은 JSON {"prompt","negative_prompt","summary_ko"} 하나. JSON이 아니면 답 전체를 프롬프트로 쓴다.
// 같은 파일을 영상 콘티·Image Maker·동화책 만들기·영상 만들기가 함께 쓴다(원본: video-storyboard-studio/lib/prompt-helper.js).

export const FORMAT_EXAMPLE = {
  image: { prompt: 'A seven-year-old girl with short black hair and a yellow raincoat crouches by a puddle, looking at her reflection; quiet alley after rain, wet cobblestones, warm shop lights; late afternoon, soft backlight; low-angle close-up, 35mm lens, shallow depth of field; watercolor illustration, pastel colors, calm and hopeful mood; raindrops falling from the eaves.', negative_prompt: 'extra fingers, distorted face, blurry, watermark, logo, text, cropped head', summary_ko: '비 갠 골목 웅덩이를 들여다보는 노란 우비 아이' },
  video: { prompt: 'A man in his 40s with a short beard and a beige apron stands behind a wooden counter in a small cafe at dawn, warm lamp light and blue window light. He lifts a steaming ivory mug, turns, and sets it in front of a smiling customer; the shot ends on the mug. Medium shot, slow push-in, eye level, one continuous take. Cozy, quiet mood, warm color. Soft cafe ambience, a cup touching wood. The man says: <d>[Korean] 좋은 아침이에요.</d>', negative_prompt: 'cuts, morphing hands, extra fingers, flicker, text, subtitles, watermark', summary_ko: '새벽 카페에서 주인이 첫 손님에게 커피를 건넨다' },
};

const RULES = {
  image: [
    'prompt: English, one paragraph, 60–120 words, in this order: main subject (age, look, clothing), action or pose, setting and background, time of day and lighting, composition and shot (shot size, angle, lens), style or medium, color and mood, small key details.',
    'Describe only concrete visible things. Do not add empty quality words such as masterpiece, best quality, 8k, ultra detailed.',
    'If words must appear in the image, put the exact words in double quotes and say where they appear. Otherwise do not mention text.',
    'Keep every person, animal and object from the idea and describe them visually; keep names only as labels.',
    'negative_prompt: English, comma-separated, 5–12 things to avoid (for example extra fingers, distorted face, blurry, watermark).',
    'summary_ko: one short Korean sentence that says what the picture shows.',
  ],
  video: [
    'prompt: English, one paragraph, 70–140 words, for a single 5–15 second shot, in this order: subject with age, look and clothing; place, time and light; start state, then one main action, then end state; shot size and camera movement (for example slow push-in, handheld follow, static wide); mood and color; ambient sound and sound effects.',
    'One continuous shot with one main action and physically plausible motion. No cuts, no scene changes.',
    'If the idea has spoken words, end the prompt with who speaks and the line in exactly this form: The woman says: <d>[Korean] 실제 대사</d>. Keep the original language of the line. Do not invent dialogue if the idea has none.',
    'No on-screen text, captions or logos in the prompt.',
    'negative_prompt: English, comma-separated, 5–12 things to avoid (for example cuts, morphing hands, flicker, text, watermark).',
    'summary_ko: one short Korean sentence that says what happens in the shot.',
  ],
};

// 요청문: 로컬 LLM에도, 복사해서 다른 AI 대화창에도 그대로 쓴다.
export function buildPromptRequest(kind, idea, context = '') {
  const k = kind === 'video' ? 'video' : 'image';
  const what = k === 'video' ? 'one detailed text-to-video prompt (MiniMax-H3 or similar video model)' : 'one detailed text-to-image prompt (Qwen-Image or similar image model)';
  return [
    `Turn the short idea below into ${what}.`,
    '',
    `Idea: ${String(idea || '').trim()}`,
    ...(String(context || '').trim() ? ['', `Keep consistent with: ${String(context).trim()}`] : []),
    '',
    'Rules:',
    ...RULES[k].map(r => '- ' + r),
    '',
    'Answer with JSON only, no other words, in exactly this shape:',
    JSON.stringify({ prompt: '...', negative_prompt: '...', summary_ko: '...' }),
  ].join('\n');
}

// 답 읽기: <think> 지우기 → ```json 울타리 → 첫 { … 마지막 } → 아니면 글 전체를 프롬프트로.
export function parsePromptAnswer(raw) {
  const text = String(raw || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  if (!text) throw Error('붙여 넣은 답이 비어 있습니다.');
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : text;
  const a = body.indexOf('{'), b = body.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try {
      const o = JSON.parse(body.slice(a, b + 1));
      const prompt = String(o.prompt || o.positive_prompt || o.positive || '').trim();
      if (prompt) return { prompt, negative: String(o.negative_prompt || o.negative || '').trim(), summary: String(o.summary_ko || o.summary || '').trim(), json: true };
    } catch {}
  }
  const plain = body.replace(/^\s*(prompt|프롬프트)\s*[:：]\s*/i, '').trim();
  return { prompt: plain, negative: '', summary: '', json: false };
}

const CSS = `.ph{border:1px dashed #c9cfc4;border-radius:10px;padding:0 12px;margin:8px 0 12px;background:#fbfbf8;font-size:13px;line-height:1.6;color:inherit}
.ph>summary{cursor:pointer;min-height:44px;display:flex;align-items:center;gap:6px;font-weight:700}
.ph-body{padding:2px 0 12px}
.ph p{margin:4px 0 10px;color:#6b726c}
.ph-row{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0}
.ph button{min-height:44px;padding:8px 14px;border-radius:8px;border:1px solid #cfd4ca;background:#fff;font:inherit;font-weight:650;cursor:pointer;color:inherit}
.ph button.ph-main{background:#2d4a3e;color:#fff;border-color:#2d4a3e}
.ph button:disabled{opacity:.5;cursor:not-allowed}
.ph textarea{width:100%;box-sizing:border-box;min-height:96px;font-weight:400!important;border:1px solid #d5d9d0;border-radius:8px;padding:10px;font:inherit;font-size:16px;background:#fff;color:inherit}
.ph details{margin:8px 0}.ph details summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:#4c5a51}
.ph pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f2ec;border-radius:8px;padding:10px;font-size:12px;margin:6px 0}
.ph pre,.ph code{font-family:inherit}
.ph ol{margin:6px 0 8px;padding-left:20px}.ph li{margin:3px 0}
.ph-state{font-size:12.5px;color:#6b726c;min-height:20px}.ph-state[data-kind=ok]{color:#2f7a4b;font-weight:700}.ph-state[data-kind=error]{color:#b3412c}
@media (min-width:761px){.ph textarea{font-size:13px}}`;

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

// root 안에 도우미를 그린다.
// getText(): 지금 프롬프트 칸의 짧은 글 · apply({prompt, negative, summary}): 칸에 넣기 · ask(text): 로컬 LLM에 보내 답 글을 돌려준다(없으면 복붙만)
// getContext(): 장면 공통 스타일·인물 등(있으면 요청문에 붙임)
/** @param {HTMLElement} root @param {any} [options] */
export function mountPromptHelper(root, { kind = 'image', getText, apply, ask, getContext = () => '', label } = {}) {
  if (!document.getElementById('prompt-helper-css')) { const s = document.createElement('style'); s.id = 'prompt-helper-css'; s.textContent = CSS; document.head.append(s); }
  const k = kind === 'video' ? 'video' : 'image', name = k === 'video' ? '영상' : '이미지';
  root.innerHTML = `<details class="ph"><summary>✦ ${esc(label || `짧은 글 → 자세한 ${name} 프롬프트`)}</summary><div class="ph-body">
<p>프롬프트 칸에 짧게 적고 고르세요. <b>로컬 LLM으로 바꾸기</b>는 연결한 서버(vLLM의 Qwen 등)가 바로 바꿉니다. 연결이 없으면 <b>요청문 복사</b> → 쓰는 AI 대화창에 붙여 넣기 → 받은 답을 아래 칸에 붙여 넣기 → <b>프롬프트 칸에 넣기</b>.</p>
<div class="ph-row">${ask ? '<button type="button" class="ph-main" data-ph="ask">로컬 LLM으로 바꾸기</button>' : ''}<button type="button" data-ph="copy">요청문 복사</button></div>
<label>AI 답 붙여넣기<textarea data-ph="answer" rows="4" spellcheck="false" placeholder='{"prompt": "...", "negative_prompt": "...", "summary_ko": "..."}'></textarea></label>
<div class="ph-row"><button type="button" data-ph="apply">프롬프트 칸에 넣기</button></div>
<div class="ph-state" data-ph="state" role="status"></div>
<details><summary>형식 안내</summary>
<p>답은 아래 세 칸짜리 JSON 하나가 가장 좋습니다. 요청문에 이 형식이 들어 있어 대부분의 AI가 그대로 답합니다. JSON이 아니면 답 전체를 프롬프트로 넣습니다.</p>
<ol><li><b>prompt</b>: 영어 한 문단. ${k === 'video' ? '인물·외모·옷 → 장소·시간·빛 → 시작 상태·한 가지 동작·끝 상태 → 샷 크기·카메라 움직임 → 분위기·색 → 주변 소리·효과음. 한 컷(5~15초)만. 대사가 있으면 끝에 <code>The man says: &lt;d&gt;[Korean] 대사&lt;/d&gt;</code>.' : '주인공(나이·생김새·옷) → 동작·자세 → 장소·배경 → 시간·빛 → 구도(샷·각도·렌즈) → 그림체·재료 → 색·분위기 → 작은 디테일. 그림 속 글자가 필요하면 큰따옴표로.'}</li>
<li><b>negative_prompt</b>: 피할 것, 쉼표로 5~12개.</li><li><b>summary_ko</b>: 무엇을 ${k === 'video' ? '찍는지' : '그리는지'} 한국어 한 문장(확인용, 칸에는 넣지 않음).</li></ol>
<pre>${esc(JSON.stringify(FORMAT_EXAMPLE[k], null, 2))}</pre></details>
</div></details>`;
  const q = n => root.querySelector(`[data-ph="${n}"]`), state = q('state'), answer = q('answer');
  const say = (t, kind = '') => { state.textContent = t; state.dataset.kind = kind; };
  const idea = () => { const t = String(getText() || '').trim(); if (t.length < 2) throw Error('프롬프트 칸에 무엇을 원하는지 두 글자 이상 적어 주세요.'); return t; };
  const put = r => { apply(r); say(`${name} 프롬프트를 넣었습니다${r.summary ? ' · ' + r.summary : ''}${r.json ? '' : ' (JSON이 아니어서 답 전체를 넣음)'}.`, 'ok'); };
  q('copy').addEventListener('click', async () => {
    try { const text = buildPromptRequest(k, idea(), getContext());
      try { await navigator.clipboard.writeText(text); say('요청문을 복사했습니다. AI 대화창에 붙여 넣고, 받은 답을 위 칸에 붙여 넣으세요.', 'ok'); }
      catch { answer.value = text; answer.select(); say('복사가 막혀 요청문을 위 칸에 넣었습니다. 직접 복사하세요(Ctrl+C).', 'error'); }
    } catch (e) { say(e.message, 'error'); }
  });
  q('apply').addEventListener('click', () => { try { put(parsePromptAnswer(answer.value)); } catch (e) { say(e.message, 'error'); } });
  if (ask) q('ask').addEventListener('click', async () => {
    const b = q('ask'); b.disabled = true; say('로컬 LLM이 쓰는 중…');
    try { const text = await ask(buildPromptRequest(k, idea(), getContext())); answer.value = text; put(parsePromptAnswer(text)); }
    catch (e) { say((e && e.message) || '로컬 LLM에 연결하지 못했습니다. 요청문 복사로 하세요.', 'error'); }
    finally { b.disabled = false; }
  });
  return { open() { root.querySelector('details').open = true; } };
}

// 로컬 LLM 한 번 묻기(qwen-client.js 의 qwenMessage·loadLocalLlm 을 받아 쓴다).
/** @param {any} deps @returns {(text: string) => Promise<string>} */
export function localAsk({ qwenMessage, loadLocalLlm, getKey = () => '' }) {
  return async text => {
    const llm = loadLocalLlm();
    const m = await qwenMessage({ body: { system: 'You write prompts for image and video generation models. Follow the rules exactly and answer with the JSON only.', messages: [{ role: 'user', content: text }], max_tokens: 2000 }, baseUrl: llm.url, apiKey: getKey(), model: llm.model || undefined, signal: AbortSignal.timeout(180000) });
    return m.text;
  };
}
