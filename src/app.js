import { SolarScene } from './scene.js';
import { PROJECT, UNIT_COLORS } from './plan-data.js';
import { BUILDINGS, DEFAULT_YEAR, PLOT_AREA, PLAN_SCALE, daysInYear, dateToDay, dayToDate, getFloorY, sampleFrame, probe, daily, annual, heatSamples } from './solar.js';

const $=id=>document.getElementById(id);
const ICONS={sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',play:'<path d="M8 4l12 8-12 8Z"/>',pause:'<path d="M8 4v16M16 4v16"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18m-12 4h2m3 0h2"/>',sliders:'<path d="M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10"/><circle cx="12" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',layers:'<path d="M3 8l9-5 9 5-9 5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>',pin:'<path d="M19 10c0 6-7 12-7 12S5 16 5 10a7 7 0 1114 0Z"/><circle cx="12" cy="10" r="2"/>',map:'<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3ZM9 3v15m6-12v15"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',camera:'<path d="M8 5l2-2h4l2 2h5v15H3V5Z"/><circle cx="12" cy="12" r="4"/>',cube:'<path d="M12 2l9 5v10l-9 5-9-5V7Zm0 10 9-5M12 12 3 7m9 5v10"/>',reset:'<path d="M3 11a9 9 0 119 10M3 4v7h7"/>',compass:'<circle cx="12" cy="12" r="9"/><path d="m16 8-3 6-5 2 2-5Z"/>',shadow:'<path d="M4 21V5h5v16m0-8 11 8H4M4 5l5 3"/>',close:'<path d="m5 5 14 14M5 19 19 5"/>'};
function icon(name){return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]||ICONS.sun}</svg>`}
document.querySelectorAll('[data-icon]').forEach(el=>el.insertAdjacentHTML('afterbegin',icon(el.dataset.icon)));
const defaultDate = DEFAULT_YEAR + '-01-20';
const state={year:DEFAULT_YEAR,day:dateToDay(defaultDate),hour:12,no:'6#',floor:3,unit:0,facade:'S',windowHeight:.9,period:'standard',mode:'heat'};
document.title=PROJECT.name+' · 全年日照实验室';
$('projectName').textContent=PROJECT.name;
$('modelBadge').textContent=BUILDINGS.length+' 栋住宅 · 晴空模拟';
const metricArea=area=>Math.round(area).toLocaleString('zh-CN')+' ㎡';
$('mapArea').textContent=metricArea(PROJECT.calibration.publishedArea);
$('calibrationMethod').textContent='按规划许可用地面积与图纸红线校准';
$('planSource').textContent=PROJECT.source;
$('modelNotes').textContent=PROJECT.notes;
$('projectLocation').textContent=PROJECT.location;
const barScale=PROJECT.calibration.scaleBarPixels/50;
const areaScale=1/PLAN_SCALE;
$('scaleCheck').textContent=`沿主体地块红线描摹，以 ${metricArea(PLOT_AREA)} 反推 ${areaScale.toFixed(2)} px/m。图上 0–50 m 标尺约 290 px（${barScale.toFixed(2)} px/m），两者相差约 ${(Math.abs(barScale/areaScale-1)*100).toFixed(1)}%。图面上方为北，太阳位置计算采用福州参考坐标 ${PROJECT.latitude.toFixed(3)}°N / ${PROJECT.longitude.toFixed(3)}°E。`;
$('figurePlan').hidden=!(PROJECT.referenceImage&&$('planTexture').getAttribute('src'));
$('overlayRow').hidden=$('figurePlan').hidden;
$('planCheck').hidden=$('figurePlan').hidden;
for(const code of new Set(BUILDINGS.flatMap(b=>b.units))){
  const label=document.createElement('span'), swatch=document.createElement('i');
  swatch.style.background=UNIT_COLORS[code]||'#bdb9ae';
  label.append(swatch,document.createTextNode(code));
  document.querySelector('.unit-legend').append(label);
}
$('pixelScale').textContent=`1 px ≈ ${PLAN_SCALE.toFixed(4)} m`;
$('dialogScale').textContent=`${PLAN_SCALE.toFixed(4)} m / px`;
let scene, chartData=null, dailyData=null, annualTimer, toastTimer, animation=null, previousFrame=0, tourCarry=0;
const theme=getComputedStyle(document.documentElement);
const colors=Object.fromEntries(['sun','blocked','backface','night'].map(reason=>[reason,theme.getPropertyValue('--chart-'+reason).trim()]));
const reasons={sun:'阳光直射',blocked:'建筑遮挡',backface:'外墙背光',night:'地平线以下'};
const facadeNames={S:'南侧',E:'东端',W:'西端',N:'北侧'};
const getBuilding=()=>BUILDINGS.find(b=>b.no===state.no);
const timeBands={day:[5,19],standard:[8,16],winter:[9,15]};
const options=()=>{
 const [start,end]=timeBands[state.period];
 return {year:state.year,windowHeight:state.windowHeight,start,end};
};
const timeText=h=>{const minutes=Math.round(h*60);return `${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`};
const pointName=(b,u,facade)=>['E','W'].includes(facade)?'端面中心':b.units[u];
function rangeProgress(el){const span=Number(el.max)-Number(el.min),p=span>0?100*(Number(el.value)-Number(el.min))/span:0;el.style.setProperty('--progress',`${p}%`)}
function toast(text){$('toast').textContent=text;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,3000)}
for(const b of BUILDINGS)$('building').add(new Option(`${b.no} · ${b.floors}F`,b.no));

function syncSelection(){
 const b=getBuilding();state.floor=Math.max(b.firstResidential,Math.min(b.floors,Math.round(state.floor)));state.unit=Math.min(state.unit,b.units.length-1);
 $('building').value=b.no;$('buildingNo').textContent=b.no;
 $('buildingMeta').textContent=`${b.floors} 层 · 主力户型约 ${b.mainType}`;
 $('footprintMeta').textContent=`主体约 ${b.floors*b.floorHeight} m · 按 ${b.floorHeight.toFixed(1)} m 层高估算`;
 for(const id of ['floor','floorNumber']){
   $(id).min=b.firstResidential;$(id).max=b.floors;$(id).value=state.floor;
 }
 $('minFloor').textContent=b.firstResidential+'F';$('maxFloor').textContent=b.floors+'F';rangeProgress($('floor'));
 $('unit').replaceChildren(...b.units.map((u,i)=>new Option(u,i)));$('unit').value=state.unit;
 $('facade').value=state.facade;$('unit').disabled=['E','W'].includes(state.facade);
 const {normal}=sampleFrame(b,state.floor,state.unit,state.facade);
 const az=(Math.atan2(normal.x,-normal.z)*180/Math.PI+360)%360;
 $('pointNote').textContent=`${pointName(b,state.unit,state.facade)}取点 · 墙面外法向 ${Math.round(az)%360}°`;
 $('pointY').textContent=(PROJECT.elevationDatum+getFloorY(b,state.floor,1,state.windowHeight)).toFixed(1)+' m';
 $('annualSubtitle').textContent=`${b.no} · ${state.floor}F · ${facadeNames[state.facade]} · ${pointName(b,state.unit,state.facade)}代表点`;
 scene?.setSelection(b.no,state.floor,state.unit,state.facade,state.windowHeight);
}
function directionText(az){return ['北','东北','东','东南','南','西南','西','西北'][Math.round(az/45)%8]}
function updateTime({recalculateDay=true}={}){
 const iso=dayToDate(state.year,state.day);$('date').value=iso;$('day').max=daysInYear(state.year);$('day').value=state.day;$('time').value=state.hour;
 $('quickDate').value=iso;$('quickTime').value=state.hour;$('quickTimeValue').textContent=timeText(state.hour);rangeProgress($('quickTime'));
 rangeProgress($('day'));rangeProgress($('time'));$('dayNumber').textContent=`第 ${state.day} / ${daysInYear(state.year)} 天`;
 $('timeDisplay').innerHTML=`${timeText(state.hour)}<small>当地真太阳时</small>`;$('sceneDate').textContent=iso.replaceAll('-','.');$('annualYear').textContent=state.year;
 document.querySelectorAll('[data-date]').forEach(el=>el.classList.toggle('active',el.dataset.date===iso.slice(5)));
 const b=getBuilding(),p=probe(b,state.floor,state.unit,state.facade,state.day,state.hour,options()),sun=p.sun;
 $('alt').textContent=sun.altDeg.toFixed(1)+'°';$('az').textContent=sun.azDeg.toFixed(0)+'° · '+directionText(sun.azDeg);
 $('shadow').textContent=sun.daylight?sun.shadowFactor.toFixed(sun.shadowFactor>10?1:2)+'×':'—';
 $('sceneTime').textContent=`${timeText(state.hour)} · ${sun.daylight?'日间':'夜间'}`;
 $('status').className='status-card'+(p.reason==='blocked'?' is-blocked':p.lit?'':' is-night');
 $('statusTitle').textContent={sun:'当前获得阳光直射',blocked:'当前被建筑遮挡',backface:'当前外墙背光',night:'太阳在地平线以下'}[p.reason];
 $('statusText').textContent=p.reason==='blocked'?`${p.blocker} · 沿射线约 ${p.distance.toFixed(1)} m` : p.reason==='sun'?'代表点到太阳的方向未被体块阻挡。':p.reason==='backface'?'太阳位于该外墙背面，无直射阳光。':'当前无太阳直射，请调整模拟时刻。';
 scene?.setSun(state.day,state.hour,state.year);
 if(recalculateDay){dailyData=daily(b,state.floor,state.unit,state.facade,state.day,options());$('dailyHours').textContent=dailyData.hours.toFixed(2);$('intervals').textContent=dailyData.intervals.length?dailyData.intervals.map(([a,z])=>`${timeText(a)}—${timeText(z)}`).join(' / '):'所选分析时间带内无直射';$('dailyStart').textContent=timeText(options().start);$('dailyEnd').textContent=timeText(options().end);}
 drawDaily();drawAnnual();
}
function resizeCanvas(canvas){const box=canvas.getBoundingClientRect(),ratio=Math.min(devicePixelRatio||1,2);const w=Math.max(1,box.width),h=Math.max(1,box.height);if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio)}const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);return{ctx,w,h}}
function drawDaily(){if(!dailyData)return;const{ctx,w,h}=resizeCanvas($('dailyChart')),o=options();for(const s of dailyData.samples){ctx.fillStyle=colors[s.reason];ctx.fillRect((s.start-o.start)/(o.end-o.start)*w,0,(s.end-s.start)/(o.end-o.start)*w+.5,h)}if(state.hour>=o.start&&state.hour<=o.end){const x=(state.hour-o.start)/(o.end-o.start)*w;ctx.fillStyle='#614633';ctx.fillRect(x-1,0,2,h)}}
function chartBounds(w,h){return{x:31,y:19,w:Math.max(1,w-35),h:Math.max(1,h-35)}}
function makeHeatmap(heat){
 const bitmap=document.createElement('canvas');
 bitmap.width=heat.length;bitmap.height=heat[0].samples.length;
 const ctx=bitmap.getContext('2d'),pixels=ctx.createImageData(bitmap.width,bitmap.height);
 const palette=Object.fromEntries(Object.entries(colors).map(([reason,hex])=>{
   const rgb=Number.parseInt(hex.slice(1),16);
   return [reason,[rgb>>16,(rgb>>8)&255,rgb&255,255]];
 }));
 heat.forEach(({samples},day)=>samples.forEach(({reason},row)=>{
   pixels.data.set(palette[reason],(row*bitmap.width+day)*4);
 }));
 ctx.putImageData(pixels,0,0);
 return bitmap;
}
function drawAnnual(){
 if(!chartData)return;const{ctx,w,h}=resizeCanvas($('annualChart')),p=chartBounds(w,h),n=chartData.totals.length,o=chartData.options;
 ctx.font=`${window.matchMedia('(max-width: 768px)').matches?12:9}px "Segoe UI", "Microsoft YaHei",sans-serif`;ctx.textBaseline='middle';ctx.fillStyle='#6c6054';
 const times=state.mode==='heat'?[o.start,...[8,12,16].filter(t=>t>o.start&&t<o.end),o.end]:[0,(o.end-o.start)/2,o.end-o.start];
 for(const t of times){const y=state.mode==='heat'?p.y+(t-o.start)/(o.end-o.start)*p.h:p.y+(1-t/(o.end-o.start))*p.h;ctx.fillText(state.mode==='heat'?`${Math.round(t)}:00`:`${t}h`,0,y);}
 if(state.mode==='heat'){
  ctx.imageSmoothingEnabled=false;
  ctx.drawImage(chartData.heatmap,p.x,p.y,p.w,p.h);
 }else{
  ctx.fillStyle='#eee7df';ctx.fillRect(p.x,p.y,p.w,p.h);ctx.fillStyle=colors.sun;for(let d=0;d<n;d++){const bar=chartData.totals[d].hours/(o.end-o.start)*p.h;ctx.fillRect(p.x+d/n*p.w,p.y+p.h-bar,Math.max(1,p.w/n-.35),bar)}
 }
 for(let m=1;m<=12;m++){const start=dateToDay(`${state.year}-${String(m).padStart(2,'0')}-01`)-1,x=p.x+start/n*p.w;ctx.fillStyle='#6c6054';ctx.fillText(`${m}月`,x+3,7);if(m>1){ctx.strokeStyle='#fdfaf699';ctx.lineWidth=.7;ctx.beginPath();ctx.moveTo(x,p.y);ctx.lineTo(x,p.y+p.h);ctx.stroke()}}
 const x=p.x+(state.day-.5)/n*p.w;ctx.strokeStyle='#6a4833';ctx.lineWidth=1.3;ctx.beginPath();ctx.moveTo(x,p.y-2);ctx.lineTo(x,p.y+p.h+3);ctx.stroke();
 if(state.mode==='heat'&&state.hour>=o.start&&state.hour<=o.end){const y=p.y+(state.hour-o.start)/(o.end-o.start)*p.h;ctx.beginPath();ctx.strokeStyle='#61463388';ctx.lineWidth=.7;ctx.setLineDash([3,3]);ctx.moveTo(p.x,y);ctx.lineTo(p.x+p.w,y);ctx.stroke();ctx.setLineDash([]);ctx.beginPath();ctx.fillStyle='#fdfaf6';ctx.strokeStyle='#6a4833';ctx.lineWidth=1.5;ctx.arc(x,y,3,0,Math.PI*2);ctx.fill();ctx.stroke()}
}
function scheduleAnnual(){
 clearTimeout(annualTimer);$('computing').hidden=false;
 $('export').disabled=true;
 $('chartTooltip').hidden=true;
 annualTimer=setTimeout(()=>{
  const b=getBuilding(),o=options();
  const {floor,unit,facade}=state;
  try{const totals=annual(b,floor,unit,facade,o),heat=heatSamples(b,floor,unit,facade,{...o,step:.25});chartData={totals,heat,heatmap:makeHeatmap(heat),options:o,selection:{no:b.no,floor,unit,facade}};
   $('average').innerHTML=(totals.reduce((s,v)=>s+v.hours,0)/totals.length).toFixed(2)+'<small> h</small>';
   const winter=dateToDay(`${state.year}-12-22`),cold=dateToDay(`${state.year}-01-20`);
   $('winterHours').innerHTML=totals[winter-1].hours.toFixed(2)+'<small> h</small>';$('coldHours').innerHTML=totals[cold-1].hours.toFixed(2)+'<small> h</small>';
   drawAnnual();
  }catch(e){chartData=null;resizeCanvas($('annualChart'));for(const id of ['average','winterHours','coldHours'])$(id).textContent='—';console.error(e);toast('全年计算失败，请刷新后重试。')}finally{$('computing').hidden=true;$('export').disabled=!chartData}
 },100);
}
function selectionChanged(){syncSelection();updateTime();scheduleAnnual()}
function setDate(iso){if(!/^\d{4}-\d{2}-\d{2}$/.test(iso))return;const year=Number(iso.slice(0,4));if(year<2020||year>2040)return;const changed=year!==state.year;state.year=year;state.day=dateToDay(iso);updateTime();if(changed)scheduleAnnual()}
$('date').addEventListener('change',()=>setDate($('date').value));
$('date').addEventListener('input',()=>setDate($('date').value));
$('day').addEventListener('input',()=>{state.day=Number($('day').value);updateTime()});
$('time').addEventListener('input',()=>{state.hour=Number($('time').value);updateTime({recalculateDay:false})});
$('quickDate').addEventListener('change',()=>setDate($('quickDate').value));
$('quickDate').addEventListener('input',()=>setDate($('quickDate').value));
$('quickTime').addEventListener('input',()=>{animation=null;updatePlayButtons();state.hour=Number($('quickTime').value);updateTime({recalculateDay:false})});
for(const id of ['date','quickDate'])$(id).addEventListener('focus',()=>{if(animation){animation=null;updatePlayButtons()}});
document.querySelectorAll('[data-date]').forEach(el=>el.addEventListener('click',()=>setDate(`${state.year}-${el.dataset.date}`)));
$('building').addEventListener('change',()=>{state.no=$('building').value;selectionChanged()});
for(const id of ['floor','floorNumber'])$(id).addEventListener('input',()=>{
  const f=$(id).valueAsNumber,b=getBuilding();
  if(!Number.isInteger(f)||f<b.firstResidential||f>b.floors)return;
  state.floor=f;selectionChanged();
});
$('floorNumber').addEventListener('change',()=>{const f=$('floorNumber').valueAsNumber;state.floor=Number.isFinite(f)?f:state.floor;selectionChanged()});
$('unit').addEventListener('change',()=>{state.unit=Number($('unit').value);selectionChanged()});
$('facade').addEventListener('change',()=>{state.facade=$('facade').value;selectionChanged()});
$('period').addEventListener('change',()=>{state.period=$('period').value;updateTime();scheduleAnnual()});
$('windowHeight').addEventListener('change',()=>{state.windowHeight=Number($('windowHeight').value);selectionChanged()});
function setPlanOverlay(checked, switchView=true){
  $('planOverlay').checked=checked;
  $('planCheck').classList.toggle('active',checked);
  $('planCheck').setAttribute('aria-pressed',String(checked));
  $('residentialSwatch').style.background=checked?'#329492':'#9babbb';
  scene?.setOptions({planOverlay:checked});
  if(switchView)setView('top');
}
function setView(mode){
  if(mode!=='top'&&$('planOverlay').checked)setPlanOverlay(false,false);
  scene?.view(mode);
  document.querySelector('.scene-caption>span:last-child').textContent=mode==='top'?'正交俯视 · 滚轮缩放 · 右键拖动平移':'拖拽旋转 · 滚轮缩放 · 点击选楼';
  document.querySelectorAll('[data-view]').forEach(el=>el.classList.toggle('active',el.dataset.view===mode));
}
for(const key of ['labels','context','sunPath'])$(key).addEventListener('change',()=>scene?.setOptions({[key]:$(key).checked}));
$('unitColors').addEventListener('change',()=>{
  const checked=$('unitColors').checked;
  scene?.setOptions({unitColors:checked});
  document.querySelector('.unit-legend').hidden=!checked;
  document.querySelector('.plan-legend').hidden=checked;
});
$('planOverlay').addEventListener('change',()=>setPlanOverlay($('planOverlay').checked));
$('planCheck').addEventListener('click',()=>setPlanOverlay(!$('planOverlay').checked));
document.querySelectorAll('[data-view]').forEach(el=>el.addEventListener('click',()=>setView(el.dataset.view)));
$('reset').addEventListener('click',()=>setView('perspective'));
document.querySelectorAll('[data-mode]').forEach(el=>el.addEventListener('click',()=>{state.mode=el.dataset.mode;document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b===el));drawAnnual()}));

function updatePlayButtons(){$('play').innerHTML=icon(animation==='day'?'pause':'play')+(animation==='day'?'暂停播放':'播放一天');$('tour').innerHTML=icon(animation==='year'?'pause':'calendar')+(animation==='year'?'暂停巡游':'全年巡游');$('play').setAttribute('aria-pressed',String(animation==='day'));$('tour').setAttribute('aria-pressed',String(animation==='year'));$('quickPlay').innerHTML=icon(animation==='day'?'pause':'play');$('quickPlay').setAttribute('aria-label',animation==='day'?'暂停播放一天':'播放一天');$('quickPlay').setAttribute('aria-pressed',String(animation==='day'))}
function toggleAnimation(mode){animation=animation===mode?null:mode;previousFrame=0;tourCarry=0;updatePlayButtons()}
$('play').addEventListener('click',()=>toggleAnimation('day'));$('quickPlay').addEventListener('click',()=>toggleAnimation('day'));$('tour').addEventListener('click',()=>toggleAnimation('year'));
function frame(now){if(animation&&!document.hidden){if(previousFrame){const dt=Math.min(.1,(now-previousFrame)/1000),speed=Number($('speed').value);if(animation==='day'){state.hour+=dt*speed;if(state.hour>19)state.hour=5;updateTime({recalculateDay:false})}else{tourCarry+=dt*speed*15;if(tourCarry>=1){const days=Math.floor(tourCarry);tourCarry-=days;state.day=((state.day+days-1)%daysInYear(state.year))+1;updateTime()}}}previousFrame=now}else previousFrame=0;requestAnimationFrame(frame)}
requestAnimationFrame(frame);
const canvas=$('annualChart');
function chartLocation(event){const rect=canvas.getBoundingClientRect(),p=chartBounds(rect.width,rect.height),x=event.clientX-rect.left,y=event.clientY-rect.top;if(!chartData||!$('computing').hidden||x<p.x||x>p.x+p.w||y<p.y||y>p.y+p.h)return null;const d=Math.max(1,Math.min(daysInYear(state.year),Math.floor((x-p.x)/p.w*daysInYear(state.year))+1));const o=chartData.options;return{day:d,hour:Math.max(o.start,Math.min(o.end,o.start+(y-p.y)/p.h*(o.end-o.start))),x,y}}
canvas.addEventListener('pointermove',e=>{const c=chartLocation(e),tt=$('chartTooltip');if(!c){tt.hidden=true;return}const date=dayToDate(state.year,c.day).slice(5).replace('-','/'),hours=chartData.totals[c.day-1].hours.toFixed(2);let text=`${date} · 直射累计 ${hours} 小时`;if(state.mode==='heat'){const row=Math.min(chartData.heat[c.day-1].samples.length-1,Math.floor((c.hour-chartData.options.start)/.25)),s=chartData.heat[c.day-1].samples[row];text=`${date} ${timeText(s.hour)} · ${reasons[s.reason]}<br>当日累计 ${hours} 小时`}tt.innerHTML=text;tt.style.left=Math.max(0,Math.min(c.x+12,canvas.clientWidth-190))+'px';tt.style.top=Math.max(0,c.y-50)+'px';tt.hidden=false});
canvas.addEventListener('pointerleave',()=>$('chartTooltip').hidden=true);
canvas.addEventListener('click',e=>{const c=chartLocation(e);if(!c)return;animation=null;updatePlayButtons();state.day=c.day;if(state.mode==='heat')state.hour=Math.round(c.hour*12)/12;updateTime()});
canvas.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();if(e.key==='ArrowLeft')state.day=Math.max(1,state.day-1);if(e.key==='ArrowRight')state.day=Math.min(daysInYear(state.year),state.day+1);if(e.key==='ArrowUp')state.hour=Math.max(5,state.hour-.25);if(e.key==='ArrowDown')state.hour=Math.min(19,state.hour+.25);updateTime()});

$('reference').addEventListener('click',()=>{setSettingsOpen(false);$('modelDialog').showModal()});$('closeDialog').addEventListener('click',()=>$('modelDialog').close());$('modelDialog').addEventListener('click',e=>{if(e.target===$('modelDialog')){const r=$('modelDialog').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('modelDialog').close()}});
$('modelInfo').addEventListener('click',()=>$('modelDialog').showModal());
function download(data,type,name){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
$('export').addEventListener('click',()=>{
 if(!$('computing').hidden){toast('正在更新分析，请稍后导出。');return}
 if(!chartData){toast('暂无可导出的全年结果。');return}
 const {options:o,selection:s,totals}=chartData;
 const b=BUILDINGS.find(b=>b.no===s.no);
 const elevation=PROJECT.elevationDatum+getFloorY(b,s.floor,1,o.windowHeight);
 const header=['日期','楼栋','楼层','观察点','本地外墙','真太阳时起','真太阳时止','直射分钟（5分钟积分）','代表点标高m','代表点距楼面m','纬度','经度','比例（米/像素）','资料','分析说明'];
 const rows=totals.map(v=>[dayToDate(o.year,v.day),s.no,s.floor,pointName(b,s.unit,s.facade),facadeNames[s.facade],timeText(o.start),timeText(o.end),Math.round(v.hours*60),elevation.toFixed(2),o.windowHeight,PROJECT.latitude,PROJECT.longitude,PLAN_SCALE.toFixed(6),PROJECT.source,PROJECT.notes]);
 const csv=[header,...rows].map(row=>row.map(value=>{
   const safe=typeof value==='string'&&/^[=+@\-\t\r]/.test(value)?"'"+value:String(value);
   return '"'+safe.replaceAll('"','""')+'"';
 }).join(',')).join('\r\n');
 download('\ufeff'+csv,'text/csv;charset=utf-8',`${PROJECT.name}_${s.no}_${s.floor}F_${o.year}全年日照.csv`);
 toast('已导出全年逐日数据 CSV');
});
$('screenshot').addEventListener('click',()=>{if(!scene){toast('三维场景尚未就绪。');return}try{const encoded=scene.capture().split(',')[1],raw=atob(encoded),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);download(bytes,'image/png',`${PROJECT.name}_${dayToDate(state.year,state.day)}_${timeText(state.hour).replace(':','')}.png`);toast('已保存三维场景图片')}catch(e){toast('图片保存失败，请使用浏览器截图。')}});

// The original sidebar becomes one modal sheet on phones; controls and IDs stay unique.
const mobileQuery=window.matchMedia('(max-width: 768px), (max-width: 1024px) and (max-height: 520px)');
const settingsPanel=$('settingsPanel'),mobileNav=document.querySelector('.mobile-nav');
let settingsOpen=false,settingsTrigger=null,lockedScroll=0,savedBodyStyles=null;
function setSettingsOpen(open,{restoreFocus=true}={}){
 if(open&&!mobileQuery.matches)return;
 if(open===settingsOpen)return;
 settingsOpen=open;
 settingsPanel.classList.toggle('is-open',open);$('settingsBackdrop').hidden=!open;
 document.querySelectorAll('[aria-controls="settingsPanel"]').forEach(el=>el.setAttribute('aria-expanded',String(open)));
 if(open){
  settingsTrigger=document.activeElement;lockedScroll=window.scrollY;
  savedBodyStyles={position:document.body.style.position,top:document.body.style.top,width:document.body.style.width,overflow:document.body.style.overflow};
  Object.assign(document.body.style,{position:'fixed',top:`-${lockedScroll}px`,width:'100%',overflow:'hidden'});
  document.querySelector('main').inert=true;mobileNav.inert=true;settingsPanel.inert=false;settingsPanel.removeAttribute('aria-hidden');settingsPanel.setAttribute('role','dialog');settingsPanel.setAttribute('aria-modal','true');
  requestAnimationFrame(()=>$('closeSettings').focus({preventScroll:true}));
 }else{
  document.querySelector('main').inert=false;mobileNav.inert=false;settingsPanel.removeAttribute('aria-modal');settingsPanel.inert=mobileQuery.matches;
  if(mobileQuery.matches)settingsPanel.setAttribute('aria-hidden','true');else settingsPanel.removeAttribute('aria-hidden');
  if(savedBodyStyles){Object.assign(document.body.style,savedBodyStyles);savedBodyStyles=null;window.scrollTo(0,lockedScroll)}
  if(restoreFocus&&settingsTrigger?.isConnected&&!settingsTrigger.inert)settingsTrigger.focus({preventScroll:true});
 }
}
function syncMobileLayout(){
 if(!mobileQuery.matches){setSettingsOpen(false,{restoreFocus:false});settingsPanel.inert=false;settingsPanel.removeAttribute('aria-hidden');settingsPanel.removeAttribute('role');settingsPanel.removeAttribute('aria-modal')}
 else if(!settingsOpen){settingsPanel.inert=true;settingsPanel.setAttribute('aria-hidden','true');settingsPanel.setAttribute('role','dialog')}
 requestAnimationFrame(()=>{drawAnnual();drawDaily()});
}
for(const id of ['mobileSettings','quickMore'])$(id).addEventListener('click',()=>setSettingsOpen(true));
$('closeSettings').addEventListener('click',()=>setSettingsOpen(false));$('settingsBackdrop').addEventListener('click',()=>setSettingsOpen(false));
document.addEventListener('keydown',event=>{
 if(!settingsOpen||$('modelDialog').open)return;
 if(event.key==='Escape'){event.preventDefault();setSettingsOpen(false);return}
 if(event.key==='Tab'){
  const nodes=[...settingsPanel.querySelectorAll('button,a[href],input,select,textarea,[tabindex]')].filter(el=>!el.disabled&&el.tabIndex>=0&&el.getClientRects().length);
  const first=nodes[0],last=nodes[nodes.length-1];
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
 }
});
function setMobileNav(target){document.querySelectorAll('[data-mobile-target]').forEach(el=>{const active=el.dataset.mobileTarget===target&&target!=='settingsPanel';el.classList.toggle('active',active);if(active)el.setAttribute('aria-current','location');else el.removeAttribute('aria-current')})}
document.querySelectorAll('[data-mobile-target]').forEach(el=>el.addEventListener('click',()=>{
 const target=el.dataset.mobileTarget;if(target==='settingsPanel'){setSettingsOpen(true);return}
 setSettingsOpen(false,{restoreFocus:false});setMobileNav(target);$(target).scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});
}));
let mobileScrollFrame=0;
window.addEventListener('scroll',()=>{if(!mobileQuery.matches||settingsOpen||mobileScrollFrame)return;mobileScrollFrame=requestAnimationFrame(()=>{mobileScrollFrame=0;let active='sceneSection';for(const id of ['pointSection','annualSection'])if($(id).getBoundingClientRect().top<window.innerHeight*.4)active=id;setMobileNav(active)})},{passive:true});
mobileQuery.addEventListener('change',syncMobileLayout);syncMobileLayout();

syncSelection();updateTime();scheduleAnnual();
requestAnimationFrame(()=>{try{scene=new SolarScene($('scene'),{onSelect:no=>{state.no=no;selectionChanged()},onCameraChange:degrees=>$('northArrow').style.transform=`rotate(${degrees}deg)`});scene.setSun(state.day,state.hour,state.year);syncSelection();$('loading').remove()}catch(e){console.error(e);$('loading').innerHTML='<strong>三维场景无法启动</strong><small>请在启用 WebGL 的 Chrome / Edge 中打开此 HTML。</small><small>全年数值分析与导出仍可使用。</small>';}});
new ResizeObserver(()=>{drawAnnual();drawDaily()}).observe($('annualChart'));
window.addEventListener('pagehide',event=>{if(!event.persisted)scene?.dispose()});
