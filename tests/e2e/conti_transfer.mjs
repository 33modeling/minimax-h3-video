// Playwright가 정적 빌드와 대역 응답을 직접 제공한다. 서버와 모델은 실행하지 않는다.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {existsSync} from 'node:fs';

const root = fileURLToPath(new URL('../../dist-ui/', import.meta.url));
const browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome'});
try {
  for (const width of [1440,390,320]) {
    const context = await browser.newContext({viewport:{width,height:950}});
    context.setDefaultTimeout(45000);
    const origin='https://studio.invalid', errors=[];
    const clips=['첫 장면','둘째 장면'].map((label,i)=>({label,id:'clip-'+i,seconds:5,prompt:'scene '+i,
      status:'completed',image:i?'frame-2.png':null,video_url:'/files/scene-'+i+'.mp4'}));
    let generated = false;
    await context.route('**/*', route => {
      const url=new URL(route.request().url()), name=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(name==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>콘티</title>'});
      if(name.startsWith('/video-maker/')){
        const file=path.join(root,name.slice('/video-maker/'.length)||'index.html');
        if(file.startsWith(root)&&existsSync(file))return route.fulfill({path:file});
      }
      if(name==='/api/spec')return route.fulfill({json:{aspect_ratios:['16:9'],short_edge:768,tasks:{},ref_limits:{clip_seconds:[2,15]}}});
      if(name==='/api/health')return route.fulfill({json:{fl2va:true,ref2va:true,queue:0}});
      if(name==='/api/story/plan')return route.fulfill({json:{title:'카페',clips,total_seconds:10,unused_images:[],ratio:'16:9'}});
      if(name==='/api/story'){ generated=true;return route.fulfill({json:{id:'test',total:2}}); }
      if(name==='/api/feed')return route.fulfill({json:{items:generated?[{kind:'story',id:'test',title:'콘티',clips,status:'completed',created:123456,total:2,seconds:10}]:[]}});
      if(name.startsWith('/files/'))return route.fulfill({contentType:'video/mp4',body:name});
      return route.fulfill({status:404,json:{}});
    });
    const opener=await context.newPage();
    await opener.goto(origin);
    await opener.evaluate(()=>{
      localStorage.setItem('h3video.server',location.origin);
      window.messages=[];
      addEventListener('message',e=>messages.push(e.data));
      window.deliver=(transferId,extra={})=>child.postMessage({type:'creative-conti-handoff',transferId,
        project:{board:{title:'카페',scenes:['a','z'].map(id=>({id,title:'커피 '+id,visual:'머그',duration:5}))}},
        frames:[{sceneId:'z',file:new File(['frame'],'cup.png',{type:'image/png'})}],...extra},location.origin);
    });
    const popup=context.waitForEvent('page');
    await opener.evaluate(()=>{window.child=open('/video-maker/#from=frame&transfer=unique-id');});
    const page=await popup;
    page.on('pageerror',error=>errors.push(error.message));
    await opener.waitForFunction(()=>messages.some(m=>m.type==='video-maker-ready'&&m.transferId==='unique-id'));
    await page.evaluate(()=>{location.hash='video-results';window.postMessage({type:'creative-conti-handoff',transferId:'unique-id'},location.origin);});
    await opener.evaluate(()=>{deliver('wrong-id');deliver('unique-id',{frames:[{sceneId:'x'}]});});
    await opener.waitForFunction(()=>messages.some(m=>m.type==='frame-error'));
    assert.equal(await page.locator('#frame-return').isVisible(),false);
    await opener.evaluate(()=>{deliver('unique-id');deliver('unique-id');});
    await opener.waitForFunction(()=>messages.filter(m=>m.type==='frame-accepted').length===2);
    assert.equal(await opener.evaluate(()=>messages.filter(m=>m.type==='frame-error').length),1);
    const panel=page.locator('#frame-return'), scene=panel.locator('[data-frame-scene]'), output=panel.locator('[data-frame-output]');
    assert.equal(await scene.locator('option').count(),2);
    assert.deepEqual(await page.evaluate(async()=>[files.pages.length,JSON.parse(await files.json[0].file.text()).clips[1].image]),[1,'frame-2.png']);
    assert.equal(generated,false);
    await page.locator('#go').click();
    await output.selectOption('/files/scene-1.mp4');
    assert.equal(await scene.inputValue(),'z');
    await panel.locator('button').click();
    await opener.waitForFunction(()=>messages.some(m=>m.type==='frame-result'&&m.sceneId==='z'));
    assert.equal(await opener.evaluate(()=>messages.find(m=>m.type==='frame-result').file.text()),'/files/scene-1.mp4');
    await opener.evaluate(()=>child.postMessage({type:'frame-saved',transferId:'unique-id',sceneId:'z'},location.origin));
    await panel.getByText(/1\/2개 장면/).waitFor();
    await panel.locator('input').setInputFiles({name:'clip.webm',mimeType:'video/webm',buffer:Buffer.from('local')});
    await scene.selectOption('a');
    await panel.locator('button').click();
    await opener.waitForFunction(()=>messages.some(m=>m.type==='frame-result'&&m.sceneId==='a'));
    assert.equal(await opener.evaluate(()=>messages.find(m=>m.type==='frame-result'&&m.sceneId==='a').file.text()),'local');
    await opener.evaluate(()=>child.postMessage({type:'frame-error',transferId:'unique-id',error:'저장 공간 부족'},location.origin));
    await panel.getByText('저장 공간 부족').waitFor();
    assert.equal(await panel.locator('button').isEnabled(),true);
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth+1));
    if (width === 390) {
      const legacy=context.waitForEvent('page');
      await opener.evaluate(()=>{messages.length=0;window.child=open('/video-maker/#from=frame');});
      const oldPage=await legacy;
      await opener.waitForFunction(()=>messages.some(m=>m.type==='video-maker-ready'&&!m.transferId));
      await opener.evaluate(()=>deliver(undefined,{frames:[]}));
      await oldPage.waitForFunction(()=>files.json.length===1);
      assert.equal(await oldPage.locator('#frame-return').isVisible(),false);
      assert.equal(await oldPage.evaluate(async()=>JSON.parse(await files.json[0].file.text()).board.scenes.length),2);
    }
    assert.deepEqual(errors,[]);
    console.log('FRAME → Maker → FRAME',width,'px OK');
    await context.close();
  }
} finally { await browser.close(); }
