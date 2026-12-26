import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import { mkdir, copyFile, writeFile, cp } from 'node:fs/promises';
if(!existsSync(new URL('../shortform/node_modules/@mediapipe/tasks-vision/package.json',import.meta.url))){
  execFileSync('npm',['ci','--ignore-scripts','--no-audit','--no-fund'],{cwd:new URL('../shortform/',import.meta.url),stdio:'inherit'});
}
execFileSync(process.execPath,['build-remix.mjs'],{cwd:new URL('../shortform/',import.meta.url),stdio:'inherit'});
const output=new URL('../dist-ui/',import.meta.url);
await mkdir(output,{recursive:true});
await copyFile(new URL('../src/h3video/ui.html',import.meta.url),new URL('index.html',output));
await cp(new URL('../src/h3video/studio/',import.meta.url),new URL('studio/',output),{recursive:true});
const sharedControl=new URL('../../storybook-maker/web/studio/server-control.js',import.meta.url);
if(existsSync(sharedControl))await copyFile(sharedControl,new URL('studio/server-control.js',output));
for(const name of ['workspace.js','workspace.css','activity.js'])await copyFile(new URL('../../storybook-maker/web/studio/'+name,import.meta.url),new URL('studio/'+name,output));
const files={};for(const name of ['index.html','studio/remix-bundle.js','studio/h3-cli.html','studio/h3-guide.css','studio/h3-guide.js','studio/features.js','studio/feature-hub.js','studio/feature-hub.css','studio/editor.js','studio/editor.css','studio/region-edit.js','studio/correction-queue.js','studio/frame-bridge.js','studio/comparison-export.js','studio/conti-transfer.js','studio/progress.js','studio/ui.css','studio/ui-navigation.js','studio/batch-edit.js','studio/reference.js','studio/prompt-library.js','studio/prompt-helper.js','studio/local-llm.js'])files[name]=createHash('sha256').update(await readFile(new URL(name,output))).digest('hex');
await writeFile(new URL('build.json',output),JSON.stringify({profile:process.env.GAME_PROFILE||'pages',source:'h3video/ui.html',sourceCommit:execFileSync('git',['rev-parse','HEAD'],{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim(),files})+'\n');
