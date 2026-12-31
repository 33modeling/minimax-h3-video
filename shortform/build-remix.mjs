import { build } from 'vite';
import { readFile, writeFile, copyFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('.', import.meta.url));
const studio = resolve(root, '../src/h3video/studio');
const local = process.argv.includes('--shorts');
const target = join(local ? join(root, 'dist') : studio, 'vision');
await mkdir(target, { recursive: true });
for (const suffix of ['', '_nosimd'])
  for (const ext of ['wasm', 'js']) {
    const file = `vision_wasm${suffix}_internal.${ext}`;
    await copyFile(join(root, 'node_modules/@mediapipe/tasks-vision/wasm', file), join(target, file));
  }
const cache = resolve(process.env.H3_MODEL_CACHE || join(root, 'node_modules/.cache/h3vision'));
await mkdir(cache, { recursive: true });
const models = [
  [
    'face_landmarker.task',
    'face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
  ],
  [
    'prop.tflite',
    'object_detector/efficientdet_lite0/float32/1/efficientdet_lite0.tflite',
    '40338edf5ec70d43e318b0a716a84d4564cd1802759a7a07170c7e43796dbf58',
  ],
];
const digest = (data) => data && createHash('sha256').update(data).digest('hex');
for (const [file, path, sha] of models) {
  let data = await readFile(join(cache, file)).catch(() => null);
  if (digest(data) !== sha) {
    const res = await fetch('https://storage.googleapis.com/mediapipe-models/' + path, {
      signal: AbortSignal.timeout(90000),
    });
    if (!res.ok) throw Error(file + ' ' + res.status);
    data = Buffer.from(await res.arrayBuffer());
    if (digest(data) !== sha) throw Error('모델 파일 검증 실패 · ' + file);
    await writeFile(join(cache, file), data);
  }
  await writeFile(join(target, file), data);
}
if (!local)
  await build({
    configFile: false,
    root,
    publicDir: false,
    build: {
      outDir: studio,
      emptyOutDir: false,
      target: 'es2022',
      minify: true,
      lib: { entry: join(root, 'src/remix/studio.js'), formats: ['es'], fileName: () => 'remix-bundle.js' },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
