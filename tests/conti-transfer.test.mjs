import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareConti, completedVideos} from '../src/h3video/studio/conti-transfer.js';

const scene = id => ({id, title: '장면 ' + id, visual: '원두', duration: 5});
const project = {brief: {ratio: '9:16', cast: [{name: '민준'}]}, board: {title: '카페', scenes: [
  {...scene('a'), videoPrompt: 'Pour. <d>[Korean] 안녕</d>', negativePrompt: 'flicker', caption: '인사'},
  scene('z'), {...scene('m'), imagePrompt: 'cup'}
]}};
const picture = sceneId => ({sceneId, file: new File([sceneId], 'same.png', {type:'image/png'})});

test('일부 장면만 그림이 있어도 장면 순서와 대사, 인물, 화면비를 보존한다', async () => {
  const {story, images, json} = prepareConti({project, frames: [picture('m'), picture('z')]});
  assert.equal(story.ratio, '9:16');
  assert.equal(story.cast[0].name, '민준');
  assert.deepEqual(story.clips.map(c => c.image), [undefined, 'frame-2.png', 'frame-3.png']);
  assert.deepEqual(story.clips.map(c => c.prompt), ['Pour. <d>[Korean] 안녕</d>\nAvoid: flicker', '원두', 'cup']);
  assert.deepEqual(await Promise.all(images.map(file => file.text())), ['z','m']);
  assert.deepEqual(JSON.parse(await json.text()), story);
  assert.equal(prepareConti({project}).images.length, 0);
  assert.equal(prepareConti({project, frames: ['m','a','z'].map(picture)}).images.length, 3);
});

test('장면이 없거나 중복되거나 알 수 없는 그림이면 기존 입력을 바꾸기 전에 거절한다', () => {
  for (const scenes of [[], [scene('a'),scene('a')], [scene('')], [{...scene('a'),duration:0}], [{...scene('a'),visual:''}]]) {
    assert.throws(() => prepareConti({project:{board:{scenes}}}));
  }
  for (const frames of [[picture('x')], [picture('a'), picture('a')], [{sceneId:'z',file:new File([], 'test.mp4')}], null]) {
    assert.throws(() => prepareConti({project,frames}));
  }
});

test('완성된 장면과 편집실 선택 영상만 제공하고 이번 작업의 장면 ID만 자동으로 연결한다', () => {
  const clip = {label:'머그', status:'completed', video_url:'/files/one.mp4'};
  const story = {kind:'story', id:'current', clips:[clip, {...clip,status:'pending'}]};
  const rows = completedVideos([story,{...story,id:'old'},
    {...clip,video_url:'https://other.invalid/files/bad.mp4'}, {...clip,video_url:'/files/../invalid'},
  ], new Map([['current',['m','z']]]), {url:'/files/edited.mp4',label:'편집'});
  assert.deepEqual(rows.map(row=>row.sceneId), [undefined,'m',undefined]);
  assert.equal(rows[0].path,'/files/edited.mp4');
});
