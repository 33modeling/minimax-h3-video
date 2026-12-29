// 두 그림 사이의 장면 전환. GL Transitions(MIT) 셰이더를 WebGL 로 한 장 그려 2D 캔버스에 옮긴다.
// 전환이 걸린 프레임에서만 WebGL 을 쓰고, 쓸 수 없으면 겹치기로 대신 그린다.
import { TRANSITIONS } from './transitions-data.js';

export { TRANSITIONS };
const BY_ID = new Map(TRANSITIONS.map((x) => [x.id, x]));
const VERTEX = 'attribute vec2 p;varying vec2 at;void main(){at=p*0.5+0.5;gl_Position=vec4(p,0.0,1.0);}';
const HEAD = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 at;uniform sampler2D fromTex,toTex;uniform float progress,ratio;
vec4 getFromColor(vec2 uv){return texture2D(fromTex,uv);}
vec4 getToColor(vec2 uv){return texture2D(toTex,uv);}
`;

let gpu; // undefined: 아직 안 만듦, null: 쓸 수 없음
function build(gl, code) {
  const program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, `${HEAD}${code}\nvoid main(){gl_FragColor=transition(at);}`]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, 'p');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
  const at = (name) => gl.getUniformLocation(program, name);
  return { program, from: at('fromTex'), to: at('toTex'), progress: at('progress'), ratio: at('ratio') };
}

function start() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, depth: false });
  if (!gl) return null;
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  const textures = [0, 1].map((unit) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
      gl.texParameteri(gl.TEXTURE_2D, key, value);
    return texture;
  });
  return { canvas, gl, textures, programs: new Map() };
}

function shade(id, from, to, progress) {
  if (gpu === undefined || (gpu && gpu.gl.isContextLost())) gpu = start();
  if (!gpu) return null;
  const { canvas, gl, programs } = gpu;
  if (canvas.width !== from.width || canvas.height !== from.height) {
    canvas.width = from.width;
    canvas.height = from.height;
  }
  if (!programs.has(id)) programs.set(id, build(gl, BY_ID.get(id).code));
  const p = programs.get(id);
  // 그래픽 메모리가 모자라면 크롬이 캔버스보다 작은 버퍼를 준다. 버퍼 크기에 맞춰야 그림의 한쪽만 크게 나오지 않는다.
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  gl.useProgram(p.program);
  [from, to].forEach((image, unit) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  });
  gl.uniform1i(p.from, 0);
  gl.uniform1i(p.to, 1);
  gl.uniform1f(p.progress, progress);
  gl.uniform1f(p.ratio, canvas.width / canvas.height);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return gl.isContextLost() ? null : canvas;
}

// from·to: 크기가 같은 캔버스. progress 0(from) → 1(to). ctx 의 (x, y, w, h) 자리에 그린다.
export function drawTransition(ctx, id, from, to, progress, x, y, w, h) {
  let made = null;
  if (BY_ID.has(id)) {
    try {
      made = shade(id, from, to, progress);
    } catch (e) {
      console.warn('장면 전환을 겹치기로 대신 그립니다', e);
      gpu = null;
    }
  }
  if (made) {
    ctx.drawImage(made, x, y, w, h);
    return true;
  }
  ctx.drawImage(from, x, y, w, h);
  ctx.save();
  ctx.globalAlpha *= progress;
  ctx.drawImage(to, x, y, w, h);
  ctx.restore();
  return false;
}
