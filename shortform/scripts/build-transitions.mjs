// GL Transitions(https://github.com/gl-transitions/gl-transitions)에서 쓸 효과만 골라 src/render/transitions-data.js 를 만든다.
// 실행: node scripts/build-transitions.mjs <gl-transitions 폴더> [결과 파일]
// 파일마다 'License: MIT' 표기를 확인하고, 아니면 멈춘다. uniform 기본값은 상수로 바꿔 넣는다.
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [source, target = fileURLToPath(new URL('../src/render/transitions-data.js', import.meta.url))] = process.argv.slice(2);
if (!source) throw new Error('gl-transitions 폴더를 적어 주세요');
// [id, 화면 이름, 원본 파일, 바꿀 값]
const PICK = [
  ['fade', '부드럽게 겹치기', 'Fade'],
  ['fade-black', '어두워졌다 밝아지기', 'FadeColor'],
  ['wipe', '옆으로 닦기', 'DirectionalWipe', { direction: 'vec2(1.0, 0.0)', smoothness: '0.08' }],
  ['slide', '옆으로 밀기', 'Directional', { direction: 'vec2(1.0, 0.0)' }],
  ['whip', '휙 돌리기', 'WhipPan'],
  ['zoom', '빠르게 다가가기', 'CrossZoom'],
  ['circle', '가운데에서 열기', 'CircleOpen', { smoothness: '0.05' }],
  ['clock', '시계처럼 돌기', 'ClockWipe'],
  ['cube', '상자 돌리기', 'Cube'],
  ['door', '문 열기', 'Doorway'],
  ['tear', '종이 찢기', 'PaperTear'],
  ['glitch', '화면 깨짐', 'GlitchMemories'],
];
const commit = execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const license = (await readFile(join(source, 'LICENSE'), 'utf8')).trim();
const items = [];
for (const [id, name, file, changed = {}] of PICK) {
  const glsl = (await readFile(join(source, 'transitions', `${file}.glsl`), 'utf8')).replace(/\r/g, '');
  if (!/^\/\/\s*License:\s*MIT\s*$/im.test(glsl)) throw new Error(`${file}: MIT 표기가 없습니다`);
  const author = /^\/\/\s*Author:\s*(.+)$/im.exec(glsl)[1].trim();
  const used = new Set();
  const code = glsl.replace(/^[ \t]*uniform\s+(\w+)\s+(\w+)\s*;\s*\/\/\s*=\s*(.+)$/gm, (_, type, key, value) => {
    used.add(key);
    let v = changed[key] ?? value.replace(/;.*$/, '').trim();
    if (type === 'float' && /^-?\d+$/.test(v)) v += '.0';
    return `const ${type} ${key} = ${v};`;
  });
  if (/^\s*uniform\s/m.test(code)) throw new Error(`${file}: 기본값이 없는 uniform 이 있습니다`);
  for (const key of Object.keys(changed)) if (!used.has(key)) throw new Error(`${file}: ${key} 값이 없습니다`);
  items.push({ id, name, file, author, code });
}
await writeFile(target, `/* GL Transitions ${commit.slice(0, 7)} — https://github.com/gl-transitions/gl-transitions
   scripts/build-transitions.mjs 가 만든 파일. 직접 고치지 않는다.
   효과별 만든 사람: ${items.map((x) => `${x.file} ${x.author}`).join(', ')}

${license} */
export const TRANSITIONS = ${JSON.stringify(items, null, 1)};
`);
console.log(`${items.length}개`, target);
