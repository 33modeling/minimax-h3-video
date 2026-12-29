// 영상 편집실의 효과음: 자막·소리 탭에서 넣고, 고치고, 서버로 보내는 설정과 오래된 서버 안내를 본다. 1280·390px.
// 웹 서버를 열지 않는다. 프로젝트는 실제 편집 코드로 만들고 API 응답은 여기서 돌려준다. 사용: npm run build && node tests/e2e/sfx_editor.mjs
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {execFileSync} from 'node:child_process';
import {chromium} from '/home/kms/dev/crossword/node_modules/playwright/index.mjs';
const root=path.resolve(import.meta.dirname,'../..'),out=process.env.E2E_OUT||await fs.mkdtemp(path.join(os.tmpdir(),'h3-sfx-')),host='https://video.test';
const seed=JSON.parse(execFileSync('python3',['-c',`
import json,sys,tempfile
sys.path.insert(0,'src')
from h3video.web import App
with tempfile.TemporaryDirectory() as d:
    app=App('http://127.0.0.1:9','http://127.0.0.1:9',__import__('pathlib').Path(d)/'o',None)
    p=app.studio.create({'title':'효과음 확인','clips':[{'id':'first','label':'첫 장면','prompt':'a','seconds':2},{'id':'second','label':'둘째 장면','prompt':'b','seconds':3}]})
    print(json.dumps(p));app.studio.close();app.motion.close()
`],{cwd:root,encoding:'utf8'}).trim().split('\n').at(-1));
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.mp3':'audio/mpeg','.json':'application/json','.wasm':'application/wasm'},errors=[],outside=[];let ok=0;const step=t=>console.log(`ok ${++ok} - ${t}`);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||'/usr/bin/google-chrome-stable',args:['--no-sandbox','--mute-audio']});
try{for(const width of [1280,390])for(const sfx of [true,false]){
 let project=structuredClone(seed),sent=null;const context=await browser.newContext({viewport:{width,height:900}});
 await context.addInitScript(url=>{localStorage.setItem('h3video.server',url);window.played=[];HTMLMediaElement.prototype.play=function(){window.played.push(this.src);return Promise.resolve();};},host);
 await context.route('**/*',async route=>{const u=new URL(route.request().url()),json=body=>route.fulfill({contentType:'application/json',body:JSON.stringify(body)});if(u.origin!==host){outside.push(u.href);return route.abort();}
  if(u.pathname.startsWith('/api/')){if(u.pathname==='/api/studio/capabilities')return json({ffmpeg:true,transcription:false,sfx:sfx||undefined,qwenImage:{}});if(u.pathname==='/api/studio/projects')return json({projects:[project]});if(u.pathname.endsWith('/settings')){sent=route.request().postDataJSON();project={...project,...sent,clips:project.clips,audio:{...project.audio,...sent.audio},revision:project.revision+1};return json(project);}if(u.pathname==='/api/studio/projects/'+project.id)return json(project);return json({projects:[],jobs:[],items:[]});}
  if(u.pathname.startsWith('/fonts/'))return route.fulfill({status:204,body:''});
  try{const file=path.join(root,'dist-ui',decodeURIComponent(u.pathname).slice(1)||'index.html');await route.fulfill({contentType:mime[path.extname(file)]||'application/octet-stream',body:await fs.readFile(file)});}catch{await route.fulfill({status:200,contentType:'text/javascript',body:'export async function getConnection(){return {configured:false};}'});}});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(host+'/');await page.locator('#openVideoStudio').click();const work=page.locator('#videoWorkbench');await work.locator('[data-shot="first"],.vw-library button').first().waitFor();
 if(!await work.locator('[data-shot="first"]').count())await work.locator('.vw-library button').first().click();
 await work.locator('[data-workspace-scene="second"]').click();await work.locator('[data-action="tab"][data-tab="sound"]').click();
 if(!sfx){await work.getByText('연결한 서버가 효과음을 지원하지 않습니다').waitFor();assert.equal(await work.locator('.sfx-row').count(),0);step(`오래된 서버 안내 @${width}`);await context.close();continue;}
 await work.locator('.sfx-row').first().waitFor();await work.locator('[data-sound="whoosh-fast-soft"] .sfx-play').click();assert.match((await page.evaluate(()=>window.played)).at(-1),/\/studio\/sfx\/whoosh-fast-soft\.mp3$/);
 await work.locator('.sfx-fields button').click();assert.equal(await work.locator('.sfx-time').inputValue(),'2');await work.locator('[data-sound="whoosh-fast-soft"] .sfx-add').click();
 for(let n=0;n<40&&!sent;n++)await page.waitForTimeout(100);assert.deepEqual(sent.audio.sfx,[{sound:'whoosh-fast-soft',at:2,volume:.6}]);assert.equal(await work.locator('.sfx-placed li').count(),1);step(`둘째 장면 시각에 넣고 저장 @${width}`);
 sent=null;await work.locator('.sfx-placed input[type="number"]').fill('3.5');await work.locator('.sfx-placed input[type="number"]').press('Enter');for(let n=0;n<40&&!sent;n++)await page.waitForTimeout(100);assert.equal(sent.audio.sfx[0].at,3.5);
 await work.locator('.sfx-box').screenshot({path:path.join(out,`editor-${width}.png`)});const over=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);assert.ok(over<=0,'가로 넘침 '+over);
 sent=null;await work.locator('.sfx-remove').click();for(let n=0;n<40&&!sent;n++)await page.waitForTimeout(100);assert.deepEqual(sent.audio.sfx,[]);step(`시각 고치기·빼기 @${width}`);await context.close();
}assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);step('페이지 오류·외부 요청 없음');console.log(`${ok} passed · ${out}`);}finally{await browser.close();}
