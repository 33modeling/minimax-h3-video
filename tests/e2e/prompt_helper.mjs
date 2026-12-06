// 영상 만들기: 짧은 글 → 로컬 LLM(가짜 /v1)으로 자세한 영상 프롬프트, 복사·붙여넣기로도 넣기. dist-ui 를 정적 서버로 띄운다(npm run build 뒤).
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../dist-ui');
const {chromium}=createRequire(process.env.PLAYWRIGHT_PACKAGE||'/home/kms/dev/software-design-memory-lab/package.json')('playwright');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json'};
const ui=http.createServer(async(req,res)=>{const rel=decodeURIComponent(new URL(req.url,'http://x').pathname);
 if(rel.startsWith('/api/')){res.writeHead(404,{'content-type':'application/json'});return res.end('{}');}
 try{const file=path.join(root,rel==='/'?'index.html':rel);if(!file.startsWith(root))throw Error();res.setHeader('content-type',types[path.extname(file)]||'application/octet-stream');res.end(await fs.readFile(file));}catch{res.writeHead(404);res.end();}}).listen(0,'127.0.0.1');
await new Promise(r=>ui.once('listening',r));
const url=`http://127.0.0.1:${ui.address().port}/`;
const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome'});
try{
 for(const width of [1440,390]){
 const ctx=await browser.newContext({viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await ctx.grantPermissions(['clipboard-read','clipboard-write'],{origin:url.slice(0,-1)});
 let asked='';
 await ctx.route('**/v1/models',r=>r.fulfill({json:{data:[{id:'qwen38-fp8'}]}}));
 await ctx.route('**/v1/chat/completions',r=>{const b=r.request().postDataJSON();asked=b.messages.at(-1).content;assert.equal(b.model,'qwen38-fp8');
  return r.fulfill({json:{choices:[{finish_reason:'stop',message:{content:'<think>짧게</think>'+JSON.stringify({prompt:'A woman in her 30s with a ponytail and a navy coat stands on a windy pier at sunset, then turns to the camera and smiles. Medium shot, slow push-in. Warm orange light, calm mood. Waves and gulls. The woman says: <d>[Korean] 오늘도 수고했어.</d>',negative_prompt:'cuts, flicker, text, watermark',summary_ko:'노을 부두에서 돌아보며 말하는 여자'})}}]}});});
 await page.goto(url);await page.evaluate(()=>localStorage.setItem('creative.local-llm',JSON.stringify({url:'http://127.0.0.1:8700/v1',model:'qwen38-fp8'})));await page.reload();
 const prompt=page.locator('#prompt');await prompt.waitFor();await prompt.fill('노을 진 부두, 여자가 돌아보며 "오늘도 수고했어"');
 const h=page.locator('#prompt-helper');await h.locator('summary').first().click();
 await h.getByRole('button',{name:'로컬 LLM으로 바꾸기'}).click();await h.getByText(/영상 프롬프트를 넣었습니다 · 노을 부두/).waitFor();
 assert.match(await prompt.inputValue(),/^A woman in her 30s .*<d>\[Korean\] 오늘도 수고했어\.<\/d>$/);
 assert.equal(await page.locator('#negative').inputValue(),'cuts, flicker, text, watermark');
 assert.match(asked,/text-to-video/);assert.match(asked,/Idea: 노을 진 부두/);assert.match(asked,/<d>\[Korean\]/);
 await prompt.fill('비 오는 버스 정류장');await h.getByRole('button',{name:'요청문 복사'}).click();await h.getByText(/요청문을 복사했습니다/).waitFor();
 assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/Idea: 비 오는 버스 정류장/);
 await h.getByLabel('AI 답 붙여넣기').fill('{"prompt":"A teenage boy waits at a rainy bus stop at night, the bus headlights sweep across him. Static wide shot.","negative_prompt":"text","summary_ko":"비 오는 정류장"}');
 await h.getByRole('button',{name:'프롬프트 칸에 넣기'}).click();
 assert.match(await prompt.inputValue(),/^A teenage boy waits/);
 await h.getByText('형식 안내').click();await h.getByText(/<d>\[Korean\] 대사<\/d>/).first().waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'가로 넘침 '+width);
 if(process.env.SHOT_DIR)await page.locator('#prompt-helper').screenshot({path:`${process.env.SHOT_DIR}/video-maker-prompt-${width}.png`});
 assert.deepEqual(errors.filter(e=>/prompt-helper|local-llm|mountPromptHelper/.test(e)),[]);await ctx.close();
 }
 console.log('PASS video-maker: 짧은 글 → 로컬 LLM 영상 프롬프트(대사 <d>) · 요청문 복사·답 붙여넣기 · 형식 안내 · 1440/390');
}finally{await browser.close();ui.close();}
