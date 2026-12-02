"""Retouch only the chosen space/time region using the configured image editor."""
from collections import deque
from pathlib import Path
import hashlib
import json
import os
import shutil
import time

from .client import H3Error
from .frames import endpoint_lanes, RetouchWorker
from .studio import number, probe, ROOT

PROVIDER = 'qwen-image'


def settings(clip, variant, body):
    if clip['locked'] or not variant or body.get('source') != variant['id']:
        raise H3Error('선택 영상을 다시 확인하고 장면 확정을 해제하세요.')
    prompt = str(body.get('prompt') or '').strip()
    if not prompt or len(prompt) > 4000:
        raise H3Error('교정 지시를 1~4000자로 입력하세요.')
    start = number(body.get('start'), 0, variant['duration'], '시작 시간')
    end = number(body.get('end'), start, variant['duration'], '종료 시간')
    if end - start < 1 / variant['fps']:
        raise H3Error('적어도 한 프레임 이상의 구간을 선택하세요.')
    preview = body.get('preview') is True
    provider = body.get('provider', PROVIDER)
    if provider not in ('qwen-image', 'qwen-image-turbo', 'qwen-image-quantized'):
        raise H3Error('지원하는 교정 모델을 선택하세요.')
    points = {k: number(body.get(k), 0, 1, '대상 중심') for k in ('x', 'y', 'lastX', 'lastY')}
    midpoint = body.get('midpoint')
    if midpoint is not None:
        if not isinstance(midpoint, dict):
            raise H3Error('중간 키프레임 좌표를 확인하세요.')
        at = number(midpoint.get('time', (start + end) / 2), start, end, '중간 시각')
        if not start < at < end:
            raise H3Error('중간 시각은 시작과 끝 사이여야 합니다.')
        midpoint = {axis: number(midpoint.get(axis), 0, 1, '중간 위치') for axis in ('x', 'y')} | {'time': at}
    return dict(provider=provider, midpoint=midpoint, clip=clip['id'], source=variant['id'], prompt=prompt, start=start, end=end,
                preview=preview, fraction=number(body.get('fraction'), .05, 1, '영역 폭'), **points)


def worker_for(studio, p, work):
    provider = p["task"]["options"].get("provider", PROVIDER)
    prefix, endpoints = endpoint_lanes(provider)
    shared = Path(os.environ.get('STORYBOOK_MAKER_ROOT', ROOT.parent / 'storybook-maker'))
    if (shared / 'src/providers/qwen-image.mjs').is_file() and shutil.which('node'):
        command = [shutil.which('node'), ROOT / 'scripts/retouch-worker.mjs']
    else:
        if p['task']['options'].get('appearance'):
            raise H3Error('외형 참조에는 공유 Qwen 이미지 편집기가 필요합니다.')
        python = ROOT / '.venv-video-studio/bin/python'
        if not python.exists():
            raise H3Error('이미지 보정 도구를 먼저 설치하세요: npm run install:studio')
        command = [python, ROOT / 'scripts/qwen-retouch.py', '--worker']
    env = {**os.environ, prefix+'_BASE_URL': endpoints[0], 'H3_FRAME_ENDPOINT': endpoints[0],
           'H3_FRAME_PROVIDER': provider, 'STORYBOOK_MAKER_ROOT': str(shared)}
    return RetouchWorker(command, env, work / 'region-edit.log', lambda: studio.check_pause(p))


def profile_key(width, height):
    _, endpoints = endpoint_lanes(PROVIDER)
    return hashlib.sha256(json.dumps([endpoints[0], os.environ.get('QWEN_IMAGE_MODEL', 'Qwen/Qwen-Image-2.1'),
                                      width, height], separators=(',', ':')).encode()).hexdigest()[:24]


def geometry(info, options):
    w, h = info['width'], info['height']
    cw, ch = [min(n, max(2, 2 * round(n * options['fraction'] / 2))) for n in (w, h)]
    factor = min(1, (320 if options['preview'] else 1024) / max(cw, ch))
    ew, eh = [max(2, 2 * round(n * factor / 2)) for n in (cw, ch)]
    def position(axis, size, region):
        def pos(key): return min(size - region, max(0, round(options[key] * size - region / 2)))
        origin = pos(axis)
        finish = pos('last'+axis.upper())
        middle = options.get('midpoint')
        if middle is not None:
            center = min(size - region, max(0, round(middle[axis] * size - region / 2)))
            duration = options['end'] - options['start']
            split = middle.get('time', options['start'] + duration/2) - options['start']
            return (f'{origin}+({center-origin})*clip(t/{split:.12f},0,1)'
                    f'+({finish-center})*clip(t/{duration-split:.12f}-{split/(duration-split):.12f},0,1)')
        offset = finish - origin
        return f'{origin}+({offset})*clip(t/{options["end"]-options["start"]:.12f},0,1)'
    return cw, ch, ew, eh, position('x', w, cw), position('y', h, ch)


def most_changed_window(file, duration):
    """Score two-second windows of 4 Hz grayscale samples; ties use the earliest window."""
    window = deque()
    score, best_score, best = 0, -1, 0
    with file.open('rb') as stream:
        previous = stream.read(32*18)
        frame = 0
        while len(current := stream.read(32*18)) == 32*18:
            frame += 1
            delta = sum(abs(a-b) for a,b in zip(previous, current))
            window.append(delta)
            score += delta
            if len(window) > 7:
                score -= window.popleft()
            if len(window) == 7 and score > best_score:
                best_score, best = score, (frame-7)/4
            previous = current
    return min(best, max(0, duration-2))


def run(studio, p, snapshot, work):
    task = p['task']
    if task.get('result'):
        return
    opts = task['options']
    clip = studio.find(snapshot, opts['clip'])
    variant = studio.variant(clip)
    if not variant or variant['id'] != opts['source']:
        raise H3Error('교정 기준 영상이 달라졌습니다.')
    source = studio.file(p['id'], variant['file'])
    start, duration = opts['start'], opts['end'] - opts['start']
    offset = 0
    if opts['preview'] and duration > 2:
        samples = work/'preview-motion.gray'
        studio.ffmpeg(p, ['-ss',str(start),'-t',str(duration),'-i',source,'-an',
                          '-vf','fps=4,scale=32:18,format=gray','-f','rawvideo',samples])
        offset = most_changed_window(samples, duration)
        start += offset
        duration = 2.
    cw, ch, ew, eh, x, y = geometry(variant, opts)
    fps = min(6., variant['fps']) if opts['preview'] else variant['fps']
    rate = str(fps) if opts['preview'] else variant['frameRate']
    raw, edited = work/'region-input', work/'region-output'
    raw.mkdir(exist_ok=True); edited.mkdir(exist_ok=True)
    studio.progress(p, 0, '선택 영역의 프레임 추출')
    def shifted(expr, seconds):
        return expr.replace('clip(t/', f'clip((t+({seconds}))/')
    crop_x, crop_y = shifted(x, offset), shifted(y, offset)
    crop = f"fps={rate},crop={cw}:{ch}:'{crop_x}':'{crop_y}',scale={ew}:{eh}"
    studio.ffmpeg(p, ['-ss', str(start), '-t', str(duration), '-i', source, '-an', '-vf', crop, raw/'%08d.png'])
    images = sorted(raw.glob('*.png'))
    if not images:
        raise H3Error('선택 구간에서 프레임을 추출할 수 없습니다.')
    reference = None
    if opts.get('appearance'):
        reference = work / 'appearance.png'
        if not reference.is_file():
            studio.ffmpeg(p, ['-i', studio.file(p['id'], opts['appearance']),
                              '-frames:v', '1', '-vf', 'scale=512:512:force_original_aspect_ratio=decrease',
                              '-threads', '1', reference])
    worker = worker_for(studio, p, work)
    times = []
    try:
        for i, image in enumerate(images):
            studio.check_pause(p)
            output = edited / image.name
            if not output.is_file():
                tick = time.monotonic()
                worker.edit(dict(input=str(image), output=str(output), seed=0, provider=opts.get("provider", PROVIDER), appearance=str(reference) if reference else None,
                                 prompt=opts['prompt'] + (' 두 번째 이미지의 대상 외형을 참고하세요.' if reference else '')))
                times.append(time.monotonic()-tick)
            studio.progress(p, .9*(i+1)/len(images), f'대상 교정 {i+1}/{len(images)} 프레임')
    finally:
        worker.close()
    # The overlay's clock is the full source for a final variant, or segment-relative for a preview.
    shift = 0 if opts['preview'] else start
    def global_position(expr): return shifted(expr, offset-shift)
    overlay = (f"[1:v]scale={cw}:{ch},setpts=PTS-STARTPTS+{shift}/TB[r];"
               f"[0:v][r]overlay=x='{global_position(x)}':y='{global_position(y)}':"
               f"enable='gte(t,{shift})*lt(t,{shift+duration})':eof_action=repeat[v]")
    args = ['-ss', str(start), '-t', str(duration)] if opts['preview'] else []
    output = work/'region.mp4'
    out_w = max(2, 2*round(variant['width']*min(1, 480/max(variant['width'],variant['height']))/2))
    out_h = max(2, 2*round(variant['height']*min(1, 480/max(variant['width'],variant['height']))/2))
    if opts['preview']:
        overlay += f';[v]fps={rate},scale={out_w}:{out_h}[out]'
    studio.ffmpeg(p, [*args, '-i', source, '-framerate', rate, '-i', edited/'%08d.png', '-filter_complex', overlay,
                      '-map', '[out]' if opts['preview'] else '[v]', '-map', '0:a?', '-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'veryfast',
                      '-crf', '17', '-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',output])
    info = probe(output)
    expected = duration if opts['preview'] else variant['duration']
    if abs(info['duration'] - expected) > max(.15, 2/fps):
        raise H3Error('결과 길이가 선택 구간과 달라 저장을 중단했습니다.')
    if times and opts.get("provider", PROVIDER) == PROVIDER:
        stats = p.setdefault('regionTimings', {})
        stats[profile_key(ew, eh)] = dict(secondsPerFrame=sum(times)/len(times), samples=len(times), width=ew, height=eh)
    if opts['preview']:
        task['result'] = studio.publish_output(p, output, 'region-preview', start=start, source=variant['id'], **info)
    else:
        current = studio.find(p, clip['id'])
        result = studio.copy_variant(p, current, output, 'region-edit', parent=variant['id'], region=opts)
        task['result'] = result['id']
    studio.save(p)
