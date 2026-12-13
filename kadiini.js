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
function unit() { return Math.min(map.clientWidth/810, map.clientHeight/800); }
function scaleBar() {
  const pixels = unit()*zoom;
  const meters = [1,2,5,10,20,25,50,100,200,500].filter(m => m*pixels <= 125).pop() || 1;
  byId('scale').style.width = meters*pixels+'px';
  byId('scale').textContent = meters+' m';
}
function resize(z, x=map.clientWidth/2, y=map.clientHeight/2, focus=null) {
  const u = (map.scrollLeft+x)/zoom, v = (map.scrollTop+y)/zoom;
  zoom = Math.max(1,Math.min(32,Math.round(z*10)/10));
  wrapper.style.width = wrapper.style.height = zoom*100+'%';
  if (focus) {
    map.scrollLeft = (map.clientWidth/2+(focus[0]-405)*unit())*zoom-x;
    map.scrollTop = (map.clientHeight/2+(focus[1]-400)*unit())*zoom-y;
  } else {
    map.scrollLeft = u*zoom-x;
    map.scrollTop = v*zoom-y;
  }
  slider.value = Math.round(zoom*100);
  byId('zoom-value').textContent = slider.value+'%';
  scaleBar();
}
slider.oninput = () => resize(slider.value/100);
byId('plus').onclick = () => resize(zoom*1.5);
byId('minus').onclick = () => resize(zoom/1.5);
byId('fit').onclick = () => { closeInfo(); resize(1); if (compact.matches) toggle(false); };
byId('entry').onclick = () => { closeInfo(); resize(3.4,undefined,undefined,[666,681]); if(compact.matches) toggle(false); };
window.addEventListener('resize',scaleBar);
map.addEventListener('wheel',e => {
  if(e.ctrlKey) return;
  e.preventDefault();
  resize(zoom*(e.deltaY<0?1.25:0.8), e.clientX-map.offsetLeft,e.clientY-map.offsetTop);
},{passive:false});
map.onpointerdown = e => {
  if(e.button!==0 || !e.isPrimary) return;
  drag = {x:e.clientX,y:e.clientY,left:map.scrollLeft,top:map.scrollTop,target:e.target.closest('.target')};
  map.setPointerCapture(e.pointerId);
  map.style.cursor='grabbing';
};
map.onpointermove = e => {
  if(!drag || !e.isPrimary) return;
  const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
  if(Math.hypot(dx,dy)>4) drag.moved=true;
  if(drag.moved) {
    map.scrollLeft=drag.left-dx;
    map.scrollTop=drag.top-dy;
  }
};
map.onpointerup = e => {
  if(!drag || !e.isPrimary) return;
  if(!drag.moved) {
    if(compact.matches) toggle(false);
    if(drag.target) {
      byId('record').textContent=drag.target.querySelector('title').textContent;
      info.hidden=false;
      info.scrollTop=0;
    } else closeInfo();
  }
  drag=null;
  map.style.cursor='grab';
};
map.onpointercancel = () => {drag=null;map.style.cursor='grab';};
function apply(input) {
  for (const id of input.dataset.layer.split(' ')) {
    const layer=byId(id);
    if(layer) layer.style.display=input.checked?'':'none';
  }
}
const inputs=document.querySelectorAll('[data-layer]');
inputs.forEach(input => input.onchange=()=>{apply(input);closeInfo();});
async function loadPlan() {
  const response=await fetch('kadiini.svg');
  if(!response.ok) throw Error('SVG '+response.status);
  const svg=new DOMParser().parseFromString(await response.text(),'image/svg+xml').documentElement;
  if(svg.localName!=='svg') throw Error('SVG');
  wrapper.replaceChildren(document.importNode(svg,true));
  const sectors=byId('sektor_temsil').children;
  [...byId('sektor_sema').children].forEach((el,i)=>{
    el.querySelector('title').textContent=sectors[i].querySelector('title').textContent;
  });
  for(const id of ['zon_model','istasyon','plan_simgeleri','sektor_sema','sektor_temsil','BAT_istasyon','Ovaliptila_BAT','sondaj','giris']) {
    const group=byId(id);
    group.parentNode.append(group);
    for(const el of group.children) {
      el.classList.add('target');
      const circle=el.querySelector('circle');
      if(circle) {
        const hit=circle.cloneNode();
        hit.setAttribute('r','2.25');
        hit.style.cssText='fill:transparent;stroke:none';
        el.append(hit);
      }
    }
  }
  inputs.forEach(apply);
  scaleBar();
}
loadPlan().catch(()=>{wrapper.textContent='Plan açılamadı. Sayfayı yenileyin.';});
