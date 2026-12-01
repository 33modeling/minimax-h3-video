"""Create a new video variant with the displayed frame replaced at its source time."""
import bisect
import json
import math

from .client import H3Error


def run(studio, project, snapshot, work):
    task = project['task']
    options = task['options']
    clip = studio.find(snapshot, options['clip'])
    parent = studio.variant(clip)
    if not parent or parent['id'] != options['variant']:
        raise H3Error('원본 영상 버전이 달라졌습니다.')
    source = studio.file(project['id'], parent['file'])
    image = studio.file(project['id'], options['image'])
    studio.progress(project, .05, '원본 프레임의 표시 시각을 확인합니다.')
    raw = studio.command(project, ['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_frames',
                                   '-show_entries', 'frame=best_effort_timestamp_time:format=start_time',
                                   '-of', 'json', source])
    info = json.loads(raw)
    pts = [float(frame['best_effort_timestamp_time']) for frame in info['frames']]
    if not pts or not all(math.isfinite(t) for t in pts) or pts != sorted(pts):
        raise H3Error('영상의 프레임 표시 시각을 확인할 수 없습니다.')
    origin = float(info.get('format', {}).get('start_time', pts[0]))
    index = max(0, bisect.bisect_right(pts, origin + options['timecode'] + 1e-7) - 1)
    # FFmpeg overlay counts main-input frames starting at zero. Use decoded frame
    # order so variable-rate videos need no conversion to an assumed nominal fps.
    mask = f"[0:v][1:v]overlay=enable='eq(n,{index})':eof_action=repeat[v]"
    out = work / 'frame-patch.mp4'
    studio.progress(project, .3, '수정한 프레임을 새 영상 후보에 합성합니다.')
    studio.ffmpeg(project, ['-i', source, '-i', image, '-filter_complex', mask,
                            '-map', '[v]', '-map', '0:a?', '-fps_mode', 'passthrough',
                            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15',
                            '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', out])
    current = studio.find(project, clip['id'])
    variant = studio.copy_variant(project, current, out, 'frame-patch', parent=parent['id'],
                                  timecode=options['timecode'], frameTime=pts[index]-origin,
                                  frameIndex=index)
    task['result'] = variant['id']
    current['selected'] = variant['id']
    project['revision'] += 1
