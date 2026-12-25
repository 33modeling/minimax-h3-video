import { CanvasSink, AudioBufferSink } from 'mediabunny';
import { FilesetResolver, FaceLandmarker, ObjectDetector } from '@mediapipe/tasks-vision';
import { clamp } from './core.js';
import { compareScene, focusTrack, torsoColor } from './vision.js';

async function* sample(media, times, width, signal) {
  const height = Math.max(2, Math.round((media.info.height * width) / media.info.width));
  const sink = new CanvasSink(media.video, { width, height, fit: 'fill' });
  let i = 0;
  for await (const frame of sink.canvasesAtTimestamps(times)) {
    signal.throwIfAborted();
    const time = times[i++];
    if (frame) yield { time, canvas: frame.canvas, i };
  }
}

export async function transitions(media, signal, status) {
  const duration = media.info.duration;
  const step = Math.max(0.5, duration / 1800);
  const times = Array.from({ length: Math.ceil(duration / step) }, (_, i) => i * step);
  const cuts = [];
  let last;
  for await (const { time, canvas, i } of sample(media, times, 64, signal)) {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    if (last) {
      let error = 0;
      for (let j = 0; j < data.length; j += 4)
        error +=
          Math.abs(data[j] - last[j]) + Math.abs(data[j + 1] - last[j + 1]) + Math.abs(data[j + 2] - last[j + 2]);
      if (error / (data.length * 0.75) > 44 && time - (cuts.at(-1) ?? -1) >= 1) cuts.push(time);
    }
    last = data;
    if (i % 6 === 0) status(`장면 전환 분석 중 · ${i} / ${times.length}`);
  }
  if (!last) throw Error('영상 프레임을 읽지 못했습니다.');
  return cuts;
}

async function detector(kind, dir, signal) {
  const base = new URL(dir, document.baseURI).href;
  const face = kind === 'face';
  const files = await FilesetResolver.forVisionTasks(base);
  const res = await fetch(base + (face ? '/face_landmarker.task' : '/prop.tflite'), { signal });
  if (!res.ok) throw Error('분석 모델을 불러오지 못했습니다. 연결을 확인하세요.');
  const baseOptions = { modelAssetBuffer: new Uint8Array(await res.arrayBuffer()) };
  signal.throwIfAborted();
  return face
    ? FaceLandmarker.createFromOptions(files, { baseOptions, numFaces: 2, runningMode: 'IMAGE' })
    : ObjectDetector.createFromOptions(files, {
        baseOptions,
        runningMode: 'IMAGE',
        scoreThreshold: 0.35,
        maxResults: 14,
      });
}

export async function follow(media, rows, dir, signal, status) {
  const times = [
    ...new Set(
      rows.flatMap((r) => {
        const start = Math.floor(r.start * 5);
        return Array.from({ length: Math.ceil(r.end * 5) - start }, (_, i) => (i + start) / 5);
      }),
    ),
  ].sort((a, b) => a - b);
  const audio = media.audio && (await media.audio.canDecode()) ? new AudioBufferSink(media.audio) : null;
  const sounds = audio?.buffersAtTimestamps(times);
  const model = await detector('face', dir, signal);
  const samples = [];
  let pos = 0;
  try {
    for await (const { time, canvas, i } of sample(media, times, 480, signal)) {
      let audioFrame;
      while (pos < i) {
        audioFrame = (await sounds?.next())?.value;
        pos++;
      }
      const channel = audioFrame?.buffer.getChannelData(0);
      const voice = channel ? channel.some((x) => Math.abs(x) > 0.024) : !audio;
      const faces = model.detect(canvas).faceLandmarks.map((f) => ({
        x: f[1].x,
        mouth: Math.abs(f[13].y - f[14].y) / Math.max(0.01, Math.abs(f[10].y - f[152].y)),
      }));
      samples.push({ time, voice, faces });
      if (i % 4 === 0) {
        status(`입 움직임 분석 중 · ${i} / ${times.length}`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    model.close();
    await sounds?.return();
  }
  return focusTrack(samples);
}

function inspect(canvas, detections) {
  const objects = detections.map((d) => d.categories[0].categoryName.replace(/^sports ball$/, 'ball'));
  const persons = detections.filter((d) => d.categories[0].categoryName === 'person');
  if (persons.length !== 1) return { objects };
  const { originX, originY, width, height } = persons[0].boundingBox;
  const x = originX + width * 0.5;
  const rect = [
    clamp(Math.round(x - width * 0.17), 0, canvas.width - 1),
    clamp(Math.round(originY + height * 0.31), 0, canvas.height - 1),
    Math.max(1, Math.round(width * 0.34)),
    Math.max(1, Math.round(height * 0.14)),
  ];
  const data = canvas.getContext('2d').getImageData(...rect).data;
  const rgb = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let j = 0; j < 3; j++) rgb[j] += data[i + j];
  return { objects, x: x / canvas.width, color: torsoColor(rgb.map((n) => (n * 4) / data.length)) };
}

export async function review(media, scenes, dir, signal, status) {
  const model = await detector('props', dir, signal);
  const history = new Map(),
    results = [];
  try {
    for (const [i, scene] of scenes.entries()) {
      signal.throwIfAborted();
      status(`콘티 대조 중 · ${i + 1} / ${scenes.length}`);
      const times = [0.1, 0.3, 0.5, 0.7, 0.9].map((k) => scene.start + (scene.end - scene.start) * k);
      const frames = [];
      if (scene.end <= media.info.duration + 0.05) {
        for await (const { canvas } of sample(media, times, 480, signal))
          frames.push(inspect(canvas, model.detect(canvas).detections));
      }
      const { notes, measured } = compareScene(scene, frames, history.get(scene.character));
      if (scene.character && measured) history.set(scene.character, measured);
      results.push(notes);
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    model.close();
  }
  return results;
}
