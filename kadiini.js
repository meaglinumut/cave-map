'use strict';
const byId = id => document.getElementById(id);
const map = byId('map-container'), wrapper = byId('map-wrapper');
const panel = byId('panel'), slider = byId('zoom-slider'), info = byId('info');
const compact = matchMedia('(max-width:760px)');
let zoom = 1, drag = null;
function toggle(open) {
  panel.hidden = !open;
  byId('toggle').setAttribute('aria-expanded', String(open));
}
toggle(!compact.matches);
byId('toggle').onclick = () => toggle(panel.hidden);
function closeInfo() { info.hidden = true; }
info.querySelector('button').onclick = closeInfo;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeInfo(); });
const surfaceControl = document.querySelector('[data-layer="yuzey"]');
const opacitySlider = byId('opacity');
const center = [405,400], pointers = new Map();
let atlas, pinch;
function unit() { return Math.min(map.clientWidth/810, map.clientHeight/800); }
function scaleBar() {
  const pixels = unit()*zoom;
  const meters = [1,2,5,10,20,25,50,100,200,500,1000].filter(m => m*pixels <= 125).pop() || 1;
  byId('scale').style.width = meters*pixels+'px';
  byId('scale').textContent = meters+' m';
}
function draw() {
  if(!atlas) return;
  atlas.classList.toggle("overview",surfaceControl.checked && zoom*unit()<1.6);
  atlas.classList.toggle('closeup',unit()*zoom>6);
  atlas.querySelectorAll('.pin').forEach(el=>el.setAttribute('transform','scale('+(1/(unit()*zoom))+')'));
  atlas.classList.toggle('showSpecies',zoom*unit()>3);
  byId('darkIcon').setAttribute('transform','scale('+(1/(zoom*unit()))+')');
  const w=map.clientWidth/(unit()*zoom), h=map.clientHeight/(unit()*zoom);
  atlas.setAttribute('viewBox',[center[0]-w/2,center[1]-h/2,w,h].join(' '));
  slider.value=Math.round(zoom*100);
  byId('zoom-value').textContent=slider.value+'%';
  scaleBar();
}
function resize(z,x=0,y=0,focus=null) {
  const next=Math.min(32,Math.max(Number(slider.min)/100,z));
  const delta=(1/zoom-1/next)/unit();
  center[0]=focus ? focus[0] : center[0]+x*delta;
  center[1]=focus ? focus[1] : center[1]+y*delta;
  zoom=next;
  draw();
}
function preset(z,point) {
  resize(z,0,0,point);
  closeInfo();
  if(compact.matches) toggle(false);
}
slider.step=1;
slider.min=10;
slider.oninput=()=>resize(slider.value/100);
byId('plus').onclick=()=>resize(zoom*1.5);
byId('minus').onclick=()=>resize(zoom/1.5);
byId('fit').onclick=()=>preset(1,[405,400]);
byId('entry').onclick=()=>preset(3.4,[666,681]);
byId('extent').onclick=()=>preset(.98*Math.min(map.clientWidth/3156,map.clientHeight/1944)/unit(),[126,252]);
window.addEventListener('resize',draw);
function relative(e) {
  const r=map.getBoundingClientRect();
  return [e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2];
}
map.addEventListener('wheel',e=>{
  e.preventDefault();
  resize(zoom*Math.exp(-Math.max(-220,Math.min(220,e.deltaY*(e.deltaMode?16:1)))*.0025),...relative(e));
},{passive:false});
function pair() {
  const [a,b]=pointers.values();
  return { x:(a[0]+b[0])/2, y:(a[1]+b[1])/2, d:Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1])) };
}
map.onpointerdown=e=>{
  if(e.button!==0) return;
  const xy=relative(e);
  pointers.set(e.pointerId,xy);
  map.setPointerCapture(e.pointerId);
  if(pointers.size===1) drag={start:xy,target:e.target.closest('.target')};
  else { drag.moved=true; pinch=pair(); }
};
map.onpointermove=e=>{
  if(!pointers.has(e.pointerId)) return;
  const old=pointers.get(e.pointerId), now=relative(e);
  pointers.set(e.pointerId,now);
  if(pointers.size>1) {
    const p=pair();
    center[0]-=(p.x-pinch.x)/(zoom*unit());
    center[1]-=(p.y-pinch.y)/(zoom*unit());
    resize(zoom*p.d/pinch.d,p.x,p.y);
    pinch=p;
  } else {
    if(Math.hypot(now[0]-drag.start[0],now[1]-drag.start[1])>4) drag.moved=true;
    if(!drag.moved) return;
    center[0]-=(now[0]-old[0])/(zoom*unit());
    center[1]-=(now[1]-old[1])/(zoom*unit());
    draw();
  }
};
map.onpointercancel=map.onpointerup=e=>{
  if(!pointers.delete(e.pointerId)) return;
  if(pointers.size>=2) pinch=pair();
  if(pointers.size) return;
  if(e.type==='pointerup' && !drag.moved) {
    if(compact.matches) toggle(false);
    if(drag.target) {
      showRecord(drag.target);
    } else closeInfo();
  }
  drag=null;
};
function showRecord(target) {
  byId('record').textContent=target.querySelector('title').textContent;
  byId('sourceDark').hidden=!target.closest('#darkRecord');
  info.hidden=false;
  info.scrollTop=0;
}
function locateDark() {
  if(!atlas) return;
  enableLayer('darkRecord');
  preset(7.5,compact.matches?[73,148]:[79,120]);
  showRecord(byId('darkRecord').firstElementChild);
}
byId('locateDark').onclick=locateDark;
function surface() {
  const on=surfaceControl.checked;
  byId('opacity-row').hidden=!on;
  const image=byId('yuzey');
  if(!image) return;
  draw();
  image.style.opacity=opacitySlider.value/100;
  if(on && !image.hasAttribute('href')) {
    const status=byId('status');
    status.textContent='Görüntü yükleniyor…';
    image.onload=()=>{status.textContent='';};
    image.onerror=()=>{status.textContent='Uydu görüntüsü yüklenemedi.';};
    image.setAttribute('href','kadiini-yuzey.webp');
  }
}
opacitySlider.oninput=surface;
function apply(input) {
  if(input===surfaceControl) surface();
  for (const id of input.dataset.layer.split(' ')) {
    const layer=byId(id);
    if(layer) layer.style.display=input.checked?'':'none';
  }
}
function enableLayer(id) {
  const input=document.querySelector('[data-layer~="'+id+'"]');
  input.checked=true;
  apply(input);
}
function fitBounds(x,y,width,height) {
  const factor=.84*Math.min(map.clientWidth/width,map.clientHeight/height)/unit();
  preset(factor,[x+width/2,y+height/2]);
}
function showAreas() {
  fitBounds(-710,-440,1515,1360);
}
byId('both').onclick=()=>{
  if(!document.querySelector('#mining input:checked')) enableLayer('pit');
  enableLayer('sit');
  showAreas();
};
byId('clearMine').onclick=()=>{
  document.querySelectorAll('#mining input').forEach(input=>{
    input.checked=false;
    apply(input);
  });
  closeInfo();
};
byId('mouthView').onclick=()=>{
  enableLayer('mouth');
  preset(13,[748.78,752.91]);
};
document.querySelectorAll('[data-focus]').forEach(btn=>{
  btn.onclick=()=>{
    if(!atlas) return;
    const id=btn.dataset.focus;
    enableLayer(id);
    const box=byId(id).getBBox();
    const width=Math.max(65,box.width),height=Math.max(65,box.height);
    fitBounds(box.x+(box.width-width)/2,box.y+(box.height-height)/2,width,height);
  };
});

const inputs=document.querySelectorAll('[data-layer]');
inputs.forEach(input => input.onchange=()=>{
  apply(input);
  closeInfo();
  if(input.checked && input.closest('#mining')) showAreas();
  if(input.checked && input.closest('#protection')) fitBounds(630,640,261,277);
});
async function loadPlan() {
  const response=await fetch('kadiini.svg?v=5');
  if(!response.ok) throw Error('SVG '+response.status);
  const svg=new DOMParser().parseFromString(await response.text(),'image/svg+xml').documentElement;
  if(svg.localName!=='svg') throw Error('SVG');
  wrapper.replaceChildren(document.importNode(svg,true));
  atlas=wrapper.querySelector('svg');
  for(const mark of atlas.querySelectorAll('.surface-feature > *')) mark.classList.add('target');
  const sectors=byId('sektor_temsil').children;
  [...byId('sektor_sema').children].forEach((el,i)=>{
    el.querySelector('title').textContent=sectors[i].querySelector('title').textContent;
  });
  for(const id of ['zon_model','istasyon','sektor_sema','sektor_temsil','BAT_istasyon','Ovaliptila_BAT','sondaj','giris','mouth','darkRecord']) {
    const group=byId(id);
    group.parentNode.append(group);
    for(const el of group.children) {
      el.classList.add('target');
      const circle=el.querySelector(':scope > circle');
      if(circle) {
        const hit=circle.cloneNode();
        hit.setAttribute('r','2.25');
        hit.style.cssText='fill:transparent;stroke:none';
        el.append(hit);
      }
    }
  }
  inputs.forEach(apply);
  if(location.hash==='#karanlik-zon') locateDark();
  draw();
}
loadPlan().catch(()=>{wrapper.textContent='Plan açılamadı. Sayfayı yenileyin.';});
