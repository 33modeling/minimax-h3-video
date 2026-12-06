// 로컬 LLM(OpenAI 호환 /v1) 연결. vllm-setting 관문(기본 8700 포트)이나 vLLM·SGLang 서버를 브라우저에서 바로 부른다.
// 모델 이름은 서버의 /v1/models 에서 고른다. 고르지 않으면 목록의 첫 모델을 쓴다(서버마다 이름이 달라서).
export const QWEN_MODEL = 'Qwen/Qwen3.8-27B';
export const QWEN_LABEL = '로컬 LLM · Qwen 등';
export const LOCAL_LLM_DEFAULT = 'http://127.0.0.1:8700/v1';
// 같은 사이트의 창작 앱(영상 콘티·동화책 콘티·이미지)이 함께 쓰는 설정. 옛 앱은 주소만 'creative.qwen.url'에 둔다.
export const LOCAL_LLM_STORE = 'creative.local-llm', LEGACY_URL_STORE = 'creative.qwen.url';
export function apiBase(baseUrl) {
  const url = new URL(String(baseUrl || LOCAL_LLM_DEFAULT).trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('LLM 서버 주소는 http 또는 https 주소로 입력해 주세요.');
  let path = url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
  if (!path.endsWith('/v1')) path += '/v1';
  url.pathname = path;
  url.search = ''; url.hash = ''; return url;
}
export function chatEndpoint(baseUrl) { const url = apiBase(baseUrl); url.pathname += '/chat/completions'; return url.href; }
export function modelsEndpoint(baseUrl) { const url = apiBase(baseUrl); url.pathname += '/models'; return url.href; }
// 사설망·이 컴퓨터 주소인지. Chrome 은 https 페이지에서 이런 주소를 부를 때 targetAddressSpace 로 '로컬 네트워크 접근' 허락을 묻는다.
export function isLocalHost(host) {
  const h = String(host || '').replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h.endsWith('.local') || h === '::1' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) || /^f[cd][0-9a-f]{2}:/.test(h);
}
function fetchOptions(url, init) {
  const host = new URL(url).hostname;
  return isLocalHost(host) && !(typeof location !== 'undefined' && isLocalHost(location.hostname)) ? { ...init, targetAddressSpace: 'local' } : init;
}
// fetch 가 응답 없이 실패했을 때 이유를 짐작해 알려 준다.
export function connectionHint(baseUrl, pageUrl = typeof location !== 'undefined' ? location.href : '') {
  let target; try { target = apiBase(baseUrl); } catch (e) { return e.message; }
  const page = pageUrl ? new URL(pageUrl) : null;
  if (page && page.protocol === 'https:' && target.protocol === 'http:' && !isLocalHost(target.hostname))
    return 'https 페이지에서는 http 공개 주소를 부를 수 없습니다. LLM 서버를 https로 열거나 로컬 아케이드에서 여세요.';
  if (page && page.protocol === 'https:' && target.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
    return `LLM 서버(${target.host})에 닿지 못했습니다. 브라우저가 '로컬 네트워크 접근'을 물으면 허용하세요. 서버가 켜져 있는지, vllm-setting 관리판을 최신으로 받아 다시 켰는지 확인하세요.`;
  return `LLM 서버(${target.host})에 닿지 못했습니다. 서버가 켜져 있는지, 주소·포트가 맞는지 확인하세요. vllm-setting 관문은 최신판이어야 웹 앱 접속을 허용합니다.`;
}
async function call(url, init, baseUrl, fetchImpl) {
  try { return await fetchImpl(url, fetchOptions(url, init)); }
  catch (e) { if (e?.name === 'AbortError') throw e; throw Error(connectionHint(baseUrl)); }
}
export async function listModels({ baseUrl, apiKey = '', signal, fetchImpl = fetch }) {
  const res = await call(modelsEndpoint(baseUrl), { headers: apiKey ? { Authorization: 'Bearer ' + apiKey } : {}, signal }, baseUrl, fetchImpl);
  if (res.status === 401 || res.status === 403) throw Error('LLM 서버가 접속 키를 요구합니다. 서버 키를 입력하세요.');
  if (!res.ok) throw Error(`LLM 서버가 모델 목록을 주지 않았습니다 (${res.status}).`);
  const data = await res.json().catch(() => null), ids = (data?.data || []).map(m => m?.id).filter(v => typeof v === 'string' && v);
  if (!ids.length) throw Error('LLM 서버에 준비된 모델이 없습니다. 관리판에서 모델을 켜 주세요.');
  return ids;
}
function content(value) {
  if (typeof value === 'string') return value;
  return (value || []).filter(b => b.type !== 'thinking').map(b => b.type === 'image' ? { type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } } : { type: 'text', text: b.text || '' });
}
export function chatBody(body, model = QWEN_MODEL) {
  return { model, stream: false, max_tokens: body.max_tokens || 16000, chat_template_kwargs: { enable_thinking: false },
    messages: [...(body.system ? [{ role: 'system', content: body.system }] : []), ...body.messages.map(m => ({ role: m.role, content: content(m.content) }))],
    ...(body.output_config?.format?.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'creative_output', strict: true, schema: body.output_config.format.schema } } } : {}) };
}
export async function qwenMessage({ body, baseUrl, apiKey = '', model, signal, fetchImpl = fetch }) {
  const chosen = model || (await listModels({ baseUrl, apiKey, signal, fetchImpl }))[0];
  const request = chatBody(body, chosen);
  const res = await call(chatEndpoint(baseUrl), { method: 'POST', headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}) }, body: JSON.stringify(request), signal }, baseUrl, fetchImpl);
  if (res.status === 404) throw Error(`LLM 서버에 '${chosen}' 모델이 없습니다. 연결 확인으로 모델을 다시 고르세요.`);
  if (!res.ok) throw Error(`로컬 LLM 요청 실패 (${res.status}). 서버 주소·모델·연결 상태를 확인해 주세요.`);
  const data = await res.json(), choice = data?.choices?.[0];
  if (!choice?.message) throw Error('로컬 LLM 응답에 생성 결과가 없습니다.');
  const text = typeof choice.message.content === 'string' ? choice.message.content : (choice.message.content || []).map(b => b.text || '').join('');
  return { text, done: true, phase: 'text', model: data.model || chosen, stop_reason: choice.finish_reason === 'length' ? 'max_tokens' : choice.finish_reason === 'content_filter' ? 'refusal' : 'end_turn' };
}
export function parseJsonText(raw) {
  const text = String(raw || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  return JSON.parse(fence ? fence[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}
export async function qwenJson(options) {
  const message = await qwenMessage(options);
  if (message.stop_reason !== 'end_turn') throw Error('로컬 LLM 응답이 끝까지 생성되지 않았습니다. 저장된 작업에서 다시 이어 만들어 주세요.');
  return parseJsonText(message.text);
}
// 이 브라우저에 남기는 연결 설정(주소·모델). 접속 키는 남기지 않는다.
export function loadLocalLlm(storage = globalThis.localStorage) {
  let v = {}; try { v = JSON.parse(storage?.getItem(LOCAL_LLM_STORE) || '{}') || {}; } catch {}
  let legacy = ''; try { legacy = storage?.getItem(LEGACY_URL_STORE) || ''; } catch {}
  return { url: typeof v.url === 'string' && v.url ? v.url : legacy || LOCAL_LLM_DEFAULT, model: typeof v.model === 'string' ? v.model : '' };
}
export function saveLocalLlm(value, storage = globalThis.localStorage) {
  try { storage?.setItem(LOCAL_LLM_STORE, JSON.stringify({ url: String(value.url || ''), model: String(value.model || '') })); storage?.setItem(LEGACY_URL_STORE, String(value.url || '')); } catch {}
}
