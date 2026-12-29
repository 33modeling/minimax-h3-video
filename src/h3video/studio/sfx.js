// 효과음 고르기: 종류별로 들어 보고, 영상의 시각에 넣고, 넣은 소리의 시각·크기를 고친다. 숏폼 만들기와 영상 편집실이 함께 쓴다.
export const SFX_LIMIT=60;
export const cleanSfx=(items,known)=>(Array.isArray(items)?items:[]).filter(x=>x&&known.has(x.sound)).map(x=>({sound:x.sound,at:x.at,volume:x.volume??.6}));
export function mountSfx(host,{sounds,url,items,commit,now,length=()=>0,busy=()=>false,hereLabel='지금 장면 시각으로'}){
 const byId=new Map(sounds.map(s=>[s.id,s])),groups=[...new Set(sounds.map(s=>s.group))],make=(tag,props={},...kids)=>{const n=Object.assign(document.createElement(tag),props);n.append(...kids);return n;};
 const group=make('select',{className:'sfx-group'},...groups.map(g=>new Option(g,g))),time=make('input',{className:'sfx-time',type:'number',min:'0',max:'600',step:'.1',value:'0'}),here=make('button',{type:'button',textContent:hereLabel}),list=make('div',{className:'sfx-list'}),placed=make('ul',{className:'sfx-placed'}),note=make('p',{className:'sfx-note'});
 note.setAttribute('role','status');placed.setAttribute('aria-label','넣은 효과음');
 host.classList.add('sfx-box');host.replaceChildren(make('div',{className:'sfx-fields'},make('label',{},'종류',group),make('label',{},'넣을 시각(초)',time),here),list,note,placed);
 let audio=null;
 // 다음 소리를 누르면 앞 소리의 play()가 중단 오류를 낸다. 지금 듣는 소리의 오류만 알린다.
 const listen=(id,volume=.6)=>{audio?.pause();const mine=audio=new Audio(url(id));mine.volume=Math.min(1,Math.max(0,volume));mine.play().catch(()=>{if(audio===mine)note.textContent='소리를 재생하지 못했습니다.';});};
 const round=v=>Math.round(Math.min(600,Math.max(0,Number(v)||0))*100)/100;
 const change=async next=>{if(busy()){note.textContent='재생과 만들기를 멈춘 뒤 바꾸세요.';refresh();return false;}next.sort((a,b)=>a.at-b.at);const done=await commit(next);refresh();return done!==false;};
 async function add(id){const rows=items();if(rows.length>=SFX_LIMIT){note.textContent=`효과음은 ${SFX_LIMIT}개까지 넣을 수 있습니다.`;return;}const at=round(time.value);if(await change([...rows,{sound:id,at,volume:.6}])){listen(id);note.textContent=`${at}초에 ‘${byId.get(id).name}’ 소리를 넣었습니다.`+(length()&&at>=length()?' 영상보다 뒤라 들리지 않습니다.':'');}}
 function drawList(){list.replaceChildren(...sounds.filter(s=>s.group===group.value).map(s=>{const play=make('button',{type:'button',className:'sfx-play',textContent:'▶'}),put=make('button',{type:'button',className:'sfx-add',textContent:'넣기'});play.setAttribute('aria-label',s.name+' 들어 보기');put.setAttribute('aria-label',s.name+' 넣기');play.onclick=()=>listen(s.id);put.onclick=()=>add(s.id);const row=make('div',{className:'sfx-row'},play,make('span',{textContent:s.name}),put);row.dataset.sound=s.id;return row;}));}
 function refresh(){const rows=items();placed.hidden=!rows.length;placed.replaceChildren(...rows.map((x,i)=>{const s=byId.get(x.sound),at=make('input',{type:'number',min:'0',max:'600',step:'.1',value:String(x.at)}),volume=make('input',{type:'range',min:'0',max:'1',step:'.05',value:String(x.volume)}),play=make('button',{type:'button',className:'sfx-play',textContent:'▶'}),remove=make('button',{type:'button',className:'sfx-remove',textContent:'빼기'});
   at.setAttribute('aria-label',s.name+' 시각(초)');volume.setAttribute('aria-label',s.name+' 크기');play.setAttribute('aria-label',s.name+' 들어 보기');remove.setAttribute('aria-label',s.name+' 빼기');
   const edit=patch=>change(items().map((row,k)=>k===i?{...row,...patch}:row));at.onchange=()=>edit({at:round(at.value)});volume.onchange=()=>edit({volume:Number(volume.value)});play.onclick=()=>listen(x.sound,Number(volume.value));remove.onclick=()=>{note.textContent='';change(items().filter((_,k)=>k!==i));};
   return make('li',{},play,make('strong',{textContent:s.name}),make('label',{},at,'초'),make('label',{className:'sfx-volume'},'크기',volume),remove);}));}
 group.onchange=drawList;here.onclick=()=>{time.value=String(round(now()));};drawList();refresh();
 return {refresh};
}
