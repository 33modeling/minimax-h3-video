// 칸 2·3·4 에 넣은 파일들을 명세에 맞춘다(순수 함수 — node 테스트가 직접 부른다).
// 명세가 이름으로 가리키는 파일은 그 자리(base/sources/bgm)에 쓰고, 이름이 안 맞는 영상은
// sources 뒤에 붙이며, 이름이 안 맞는 음악 파일은 배경음이 비어 있을 때만 bgm 으로 쓴다.
import { attachFiles, baseName, mediaPath, referencedPaths, isImagePath } from '../core/spec.js';

export function isAudioName(name) {
  return /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i.test(String(name));
}

export function kindOf(file) {
  const t = (file && file.type) || '';
  const name = file && file.name;
  if (t.startsWith('audio/') || (!t.startsWith('video/') && isAudioName(name))) return 'audio';
  if (t.startsWith('image/') || isImagePath(name)) return 'image';
  return 'video';
}

// files: [{name, type}] (File 이어도 됨). 반환: { spec, roles: {name: 역할}, missing: [이름] }
export function matchFiles(spec, files) {
  const refs = referencedPaths(spec).map(baseName);
  const extraVideos = [];
  let bgmFromFile = null;
  for (const f of files) {
    if (refs.includes(baseName(f.name))) continue;
    const k = kindOf(f);
    if (k === 'video') extraVideos.push(f.name);
    else if (k === 'audio' && !spec.bgm && !bgmFromFile) bgmFromFile = f.name;
    else if (k === 'image' && (spec.prompt || spec.scenes)) extraVideos.push(f.name);
  }
  let next = attachFiles(spec, extraVideos);
  if (bgmFromFile) next = { ...next, bgm: bgmFromFile };

  const have = new Set(files.map((f) => baseName(f.name)));
  const roles = {};
  const setRole = (p, role) => {
    if (!p) return;
    const b = baseName(p);
    if (!roles[b]) roles[b] = role;
  };
  setRole(mediaPath(next.base), '기본 영상');
  (next.sources || []).forEach((m, i) => setRole(mediaPath(m), next.prompt || next.scenes ? `AI 참고 ${i + 1}` : `클립 ${i + 1}`));
  (next.scenes || []).forEach((s, i) => (s.sources || []).forEach((m) => setRole(mediaPath(m), `장면 ${i + 1} 참고`)));
  (next.scenes || []).forEach((s, i) => setRole(s.image, `장면 ${i + 1} 첫 프레임`));
  setRole(next.image, '첫 장면 그림');
  setRole(next.bgm, '배경음');
  const missing = referencedPaths(next).map(baseName).filter((b) => !have.has(b));
  const unused = files.map((f) => baseName(f.name)).filter((b) => !roles[b]);
  return { spec: next, roles, missing, unused };
}

// 만들 재료(영상이나 AI 장면 글)가 없을 때 무엇을 더 넣으면 되는지 알려 준다. 재료가 있으면 빈 글.
export function needText(spec, files) {
  if (spec.prompt || spec.scenes || spec.base || (spec.sources || []).length) return '';
  const kinds = new Set(files.map(kindOf));
  const have = [kinds.has('image') && '그림', kinds.has('audio') && '음악'].filter(Boolean).join('과 ');
  if (!have) return '영상을 넣으면 바로 만들 수 있어요. 처음이면 위에서 "예시로 해 보기"나 "아이디어로 기획"을 골라 보세요.';
  const more = kinds.has('image') ? ' 그림으로 만들려면 1번 칸에 이야기 JSON이나 장면 글(prompt)이 있는 작업 JSON을 넣어 주세요.' : '';
  return `${have}만으로는 만들 수 없어요. 2번 칸에 영상을 하나 이상 넣어 주세요.${more}`;
}

// 이름(경로일 수도 있음)으로 File 찾기
export function fileFor(files, path) {
  if (!path) return null;
  const b = baseName(path);
  return files.find((f) => baseName(f.name) === b) || null;
}

export function outputName(spec, ext) {
  const raw = baseName(spec.output || 'short.mp4');
  const stem = raw.replace(/\.[^.]+$/, '') || 'short';
  return `${stem}.${ext}`;
}
