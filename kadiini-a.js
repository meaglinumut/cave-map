'use strict';
const byId = id => document.getElementById(id);
const map = byId('map-container'), wrapper = byId('map-wrapper');
const info = byId('info');
const compact = matchMedia('(max-width:760px)');
let zoom = 1, drag = null;
function closeInfo() { info.hidden = true; }
info.querySelector('button').onclick = closeInfo;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeInfo(); });
const center = [381.86885,412.72975], pointers = new Map();
let atlas, pinch;
function unit() { return Math.min(map.clientWidth/810, map.clientHeight/800); }
function scaleBar() {
  const pixels=unit()*zoom,limit=compact.matches?80:128;
  const meters=[.1,.2,.5,1,2,5,10,20,25,50,100,200,500,1000,2000,5000].filter(m=>m*pixels<=limit).pop()||.1;
  const width=meters*pixels;
  byId('scale-track').style.width=width+'px';
  byId('scale-ticks').style.width=width+'px';
  const fmt=n=>n.toLocaleString('tr-TR',{maximumFractionDigits:2});
  byId('scale-mid').textContent=width>=64?fmt(meters/2):'';
  byId('scale-end').textContent=fmt(meters)+' m';
}
// Label anchors and preferred callout offsets in plan metres.
const areaNames = {
  damage:['Yüzey tahribatı','10,17 ha',-274,181,-330,355],
  existing:['İlk ÇED','15,29 ha',-508,-205,-187,-150],
  extra:['İlave ÇED','26,07 ha',130,-315,174,-132],
  huib:['HÜİB sınırı','53,66 ha',-112,-405,-80,-80],
  har:['Maden ihale sahası','19,68 ha',392,-100,245,-116],
  sit:['2019 arkeolojik sit','2,76 ha',640,724,-243,175],
  total:['Toplam ÇED','41,36 ha',-117,-320,-118,140],
  pit:['Planlanan kazı','40,16 ha',100,-158,135,120],
  plant:['Kırma-eleme','0,55 ha',-292,92,155,47],
  stock:['Ürün stoku','0,54 ha',-326,12,-120,-55],
  camp:['Şantiye','0,03 ha',-330,63,-150,46],
  soil:['Toprak deposu','0,08 ha',-289,139,-135,120],
  research:['Maden noktası','',-375,-65,-170,-30],
  galeri:['Kadıini Mağarası','',322,431,330,-140],
  mouth:['Kadıini Mağarası ağzı','',727.998857,769.225753,130,-70]
};
const labelSVG=byId('mapLabels');
const metrics=document.createElement('canvas').getContext('2d');
// Keep callouts attached to visible portions of the plan polygons on zoom.
function visibleAnchor(key, W, H, px) {
  if (['galeri','mouth','research'].includes(key)) return null;
  const path=byId(key).querySelector('path');
  if (!path || !path.isPointInFill) return null;
  const box=path.getBBox();
  const left=Math.max(box.x,center[0]-W/2/px), right=Math.min(box.x+box.width,center[0]+W/2/px);
  const top=Math.max(box.y,center[1]-H/2/px), bottom=Math.min(box.y+box.height,center[1]+H/2/px);
  if (right<=left || bottom<=top) return null;
  const order=[.5,.25,.75,.125,.875,0,1,.375,.625];
  for(const u of order) for(const v of order) {
    const point=atlas.createSVGPoint(); point.x=left+(right-left)*u; point.y=top+(bottom-top)*v;
    if(path.isPointInFill(point)) return [W/2+(point.x-center[0])*px,H/2+(point.y-center[1])*px];
  }
  return null;
}
function renderNames() {
  const active=Object.keys(areaNames).filter(k=>k==='mouth'||(k!=='galeri'&&byId(k).style.display!=='none'));
  const px=unit()*zoom;
  byId('hatch').setAttribute('patternTransform','scale('+(1/px)+') rotate(45)');
  if(!active.length) {labelSVG.replaceChildren();return;}
  const W=map.clientWidth,H=map.clientHeight,small=W<650;
  const size=small?11:14,lineHeight=small?13:16,margin=7;
  metrics.font=size+'px Arial';
  const block=['fixed-legend','north','navtools','map-title','scale'].map(id=>byId(id).getBoundingClientRect()).map(r=>({l:r.left-5,t:r.top-5,r:r.right+5,b:r.bottom+5})),lines=[],boxes=[];
  const clamp=(x,a,b)=>Math.min(Math.max(a,x),b);
  const top=compact.matches?55:margin, bottom=H-42;
  for(const key of active) {
    const [name,value,X,Y,dx,dy]=areaNames[key];
    let x=W/2+(X-center[0])*px, y=H/2+(Y-center[1])*px;
    if(x<0||x>W||y<0||y>H) {
      const anchor=visibleAnchor(key,W,H,px);
      if(!anchor) continue;
      [x,y]=anchor;
    }
    const w=Math.ceil(metrics.measureText(name).width)+14,h=(value?2:1)*lineHeight+8;
    const offset=(n,m)=>Math.sign(n)*clamp(Math.abs(n)*px,m,small?100:204);
    const tx=x+offset(dx,w/2+14),ty=y+offset(dy,h/2+12);
    let best=null;
    for(let i=0;i<=Math.ceil(H/(h+5));i++) {
      for(const side of [1,-1]) {
        const cx=clamp(x+(tx-x)*side,margin+w/2,W-margin-w/2);
        const cy=clamp(ty+Math.ceil(i/2)*(i%2?1:-1)*(h+5),top+h/2,bottom-h/2);
        const l=cx-w/2,t=cy-h/2;
        const collisions=block.filter(b=>l<b.r+4 && l+w>b.l-4 && t<b.b+4 && t+h>b.t-4).length;
        const score=collisions*1e5+Math.hypot(cx-tx,cy-ty)+Math.hypot(x-cx,y-cy)*.3+
          (x>l-6 && x<l+w+6 && y>t-6 && y<t+h+6?500:0);
        if(!best||score<best.score) best={l,t,r:l+w,b:t+h,cx,cy,score};
      }
      if(i>2 && best.score<100)break;
    }
    const {l,t,cx,cy}=best;block.push(best);
    const path='M'+x+' '+y+' L'+cx+' '+cy;
    if(key==='mouth')lines.push('<circle cx="'+x+'" cy="'+y+'" r="4" fill="#203238" stroke="white" stroke-width="1.5"/>');
    lines.push('<path d="'+path+'" stroke="#14222e" stroke-opacity=".9" stroke-width="3"/><path d="'+path+'" stroke="white" stroke-width="1.5"/>');
    boxes.push('<g data-name="'+key+'" transform="translate('+l+' '+t+')"><rect width="'+w+'" height="'+h+'" rx="2"/><text text-anchor="middle" x="'+w/2+'" y="'+(size+3)+'">'+name+'</text>'+(value?'<text class="area-value" text-anchor="middle" x="'+w/2+'" y="'+(size+3+lineHeight)+'">'+value+'</text>':'')+'</g>');
  }
  labelSVG.innerHTML=lines.join('')+boxes.join('');
}

function draw() {
  if(!atlas) return;
  atlas.classList.toggle("overview",zoom*unit()<1.6);
  atlas.classList.toggle('closeup',unit()*zoom>6);
  atlas.querySelectorAll('.pin').forEach(el=>el.setAttribute('transform','scale('+(1/(unit()*zoom))+')'));
  atlas.classList.toggle('showSpecies',zoom*unit()>3);
  const w=map.clientWidth/(unit()*zoom), h=map.clientHeight/(unit()*zoom);
  atlas.setAttribute('viewBox',[center[0]-w/2,center[1]-h/2,w,h].join(' '));
  scaleBar();
  renderNames();
}
function resize(z,x=0,y=0,focus=null) {
  const next=Math.min(32,Math.max(.1,z));
  const delta=(1/zoom-1/next)/unit();
  center[0]=focus ? focus[0] : center[0]+x*delta;
  center[1]=focus ? focus[1] : center[1]+y*delta;
  zoom=next;
  draw();
}
function preset(z,point) {
  resize(z,0,0,point);
  closeInfo();
}
byId('plus').onclick=()=>resize(zoom*1.5);
byId('minus').onclick=()=>resize(zoom/1.5);
byId('fit').onclick=()=>preset(1,[381.86885,412.72975]);
byId('extent').onclick=()=>{if(atlas)showAreas();};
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
    if(drag.target) {
      showRecord(drag.target);
    } else closeInfo();
  }
  drag=null;
};
function showRecord(target) {
  const title=target.querySelector('title');if(!title)return;
  byId('record').textContent=title.textContent;
  info.hidden=false;
  info.scrollTop=0;
}
function surface() {
  const image=byId('yuzey');if(!image)return;
  image.style.opacity=1;
  const status=byId('status');status.textContent='Uydu görüntüsü yükleniyor…';
  image.onload=()=>{status.textContent='';};
  image.onerror=()=>{status.textContent='Uydu görüntüsü yüklenemedi.';};
  image.setAttribute('href','kadiini-yuzey.webp');
}
function fitBounds(x,y,width,height) {
  const factor=.88*Math.min(map.clientWidth/width,map.clientHeight/height)/unit();
  preset(factor,[x+width/2,y+height/2]);
}
function showAreas(){fitBounds(-765,-470,1660,1400);}
const offLayers=['istasyon','giris','mouth','refLabels','corners','damage','huib','har','total','pit','plant','soil','stock','camp','research','zon_model','darkRecord'];
function applyFixedLayers(){
  for(const id of offLayers){const layer=byId(id);if(layer)layer.style.display='none';}
  surface();
}

// BAT 2017, güncel CSV. Yalnızca numara ve takson bilgisi kullanılır.
const batRecords=[["Hoplopholcus asiaeminoris","2,3,14,65",5,"BAT: Türkiye endemiği"],["Hoplopholcus sp.","5,7,28,29,65",6,"Ön teşhis; tür düzeyi belirsiz"],["Tegenaria percuriosa","36",6,"Bir örnek"],["Tegenaria sp.","25,36",7,"Ön teşhis"],["Dysderocrates sp.","4,31,60",7,"BAT: bilim için yeni olabileceği bildirilen takson; ön teşhis"],["Harpactea sp.","67",7,"Ön teşhis"],["Pritha sp.","3",7,"Cins düzeyi"],["Lepthyphantes leprosus","35",8,""],["Centromerus sp.","35",8,"Cins düzeyi"],["Troglohyphantes sp.","31",8,"Ön teşhis"],["Eurygyrus bilselii","12,13,17,19,46,47",9,"BAT: mağara içi hassasiyet değerlendirmesi"],["Troglophilus gajaci","40,45,48",11,"BAT: düşük yoğunluk; örnekleme sakıncalı görülmüş"],["Ovaliptila alanya","6,9,15,16,20,21,23,24,27,37,42,44,51,52,55,58,62,68,69",12,"Geniş dağılım; rastgele örnekleme önerilmiyor"]];
const dipRecords=[["A",["41"],17,5,4,2,6],["B",["37","37A","38","39"],47,11,14,4,18],["C",["35","36","37"],4,1,2,0,1],["D",["33","34"],2,1,1,0,0],["30A",["30"],4,0,0,1,3],["E",["27","28A","29"],null,null,null,null,null],["F",["28","27","26","25","24"],8,2,1,1,4],["G",["28","28A","22"],8,2,4,0,2]];
function rebuildDIP(){
  const stations=new Map([...byId('istasyon').children].map(g=>[g.querySelector('title').textContent.replace(/^İstasyon /,''),g.querySelector('circle')]));
  const byStation=new Map(),ns='http://www.w3.org/2000/svg';
  function describe(r){
    return 'DIP sektör '+r[0]+' · referans istasyonları: '+r[1].join(', ')+'\n'+(r[2]===null?'MNI tablosunda yer almıyor (veri yok).':'MNI: '+r[2]+' | Kadın: '+r[3]+' | Erkek: '+r[4]+' | Belirsiz erişkin: '+r[5]+' | Bebek/çocuk: '+r[6])+'\nSektör toplamı; istasyon başına değil.\nYılmaz Usta (2019), DIP PDF s. 11, Tablo 1; istasyonlar Demir ve Türkmen (2019), s. 143';
  }
  for(const r of dipRecords){
    for(const id of r[1]){if(!byStation.has(id))byStation.set(id,[]);byStation.get(id).push(r);}
    const marker=[...byId('sektor_temsil').children].find(g=>g.querySelector('title').textContent.startsWith(r[0]+' •'));
    if(marker){const t=marker.querySelector('title');if(r[2]===null)t.textContent=t.textContent.replace('0 birey','MNI verisi yok');t.textContent+='\n\n'+describe(r);}
  }
  const layer=document.createElementNS(ns,'g');layer.id='DIP_ref';layer.setAttribute('transform',byId('istasyon').getAttribute('transform'));
  for(const [id,recs] of byStation){const station=stations.get(id);if(!station)continue;
    const g=document.createElementNS(ns,'g'),title=document.createElementNS(ns,'title'),p=document.createElementNS(ns,'circle');
    title.textContent='DIP referans istasyonu '+id+'\n\n'+recs.map(describe).join('\n\n')+'\n\nKonum yalnızca istasyon numarası eşleşmesine dayanır; tekil buluntu konumu değildir.';
    for(const a of ['cx','cy'])p.setAttribute(a,station.getAttribute(a));p.setAttribute('r','1.7');p.setAttribute('fill','none');p.setAttribute('stroke','#d17b18');p.setAttribute('stroke-width','.6');
    g.append(title,p);layer.append(g);
    const stTitle=station.parentNode.querySelector('title');stTitle.textContent+='\n\n'+recs.map(describe).join('\n\n');
  }
  atlas.append(layer);
}
function rebuildBAT(){
  const stations=new Map([...byId('istasyon').children].map(g=>[g.querySelector('title').textContent.replace(/^İstasyon /,''),g.querySelector('circle')]));
  const records=new Map();
  for(const [name,list,page,note] of batRecords)for(const id of list.split(',')){
    if(!records.has(id))records.set(id,[]);
    records.get(id).push({name,page,note});
  }
  const ns='http://www.w3.org/2000/svg';
  const groups=[byId('BAT_istasyon'),byId('Ovaliptila_BAT')];
  groups.forEach(g=>g.replaceChildren());
  for(const [id,recs] of [...records].sort((a,b)=>Number(a[0])-Number(b[0]))){
    const station=stations.get(id);
    if(!station){console.warn('BAT istasyonu eşleşmedi:',id);continue;}
    for(const [i,layer] of groups.entries()){
      if(i===1&&!recs.some(r=>r.name==='Ovaliptila alanya'))continue;
      const g=document.createElementNS(ns,'g'),title=document.createElementNS(ns,'title'),p=document.createElementNS(ns,'circle');
      g.dataset.station=id;g.dataset.taxa=recs.map(r=>r.name).join('|');
      title.textContent='BAT istasyonu '+id+' · '+recs.length+' takson\n'+recs.map(r=>r.name+'\nBAT 2017, PDF s. '+(r.page-1)+' / BAT 2017 Ara Rapor 2, PDF s. '+r.page+(r.note?'\n'+r.note:'')).join('\n\n')+'\n\nDönem: Şubat/Ekim 2017 birleşik liste; kayıt bazında dönem ayrılmamış.\nKonum: yalnızca istasyon numarası eşleşmesi. BAT ve AKÜMAK istasyonlarının saha özdeşliği doğrulanmadı. CSV koordinatları kullanılmadı.';
      for(const a of ['cx','cy'])p.setAttribute(a,station.getAttribute(a));
      p.setAttribute('r',i===1?'1.15':'.88');p.setAttribute('fill',i===1?'#b32070':'#693aa2');p.setAttribute('stroke','white');p.setAttribute('stroke-width',i===1?'.3105':'.2376');
      g.append(title,p);layer.append(g);
    }
  }
}
async function loadPlan() {
  const response=await fetch('kadiini.svg?v=11');
  if(!response.ok) throw Error('SVG '+response.status);
  const svg=new DOMParser().parseFromString(await response.text(),'image/svg+xml').documentElement;
  if(svg.localName!=='svg') throw Error('SVG');
  wrapper.replaceChildren(document.importNode(svg,true));
  atlas=wrapper.querySelector('svg');
  rebuildBAT();
  rebuildDIP();
  byId('darkRecord')?.remove();
  for(const mark of atlas.querySelectorAll('.surface-feature > :not(.under)')) mark.classList.add('target');
  const sectors=byId('sektor_temsil').children;
  [...byId('sektor_sema').children].forEach((el,i)=>{
    el.querySelector('title').textContent=sectors[i].querySelector('title').textContent;
  });
  for(const id of ['zon_model','istasyon','sektor_sema','sektor_temsil','BAT_istasyon','Ovaliptila_BAT','sondaj','giris','mouth','DIP_ref']) {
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
  applyFixedLayers();
  if(location.hash==='#agiz') preset(13,[727.998857,769.225753]);
  else showAreas();
  draw();
}
loadPlan().catch(err=>{console.error(err.stack);wrapper.textContent='Plan açılamadı. Sayfayı yenileyin.';});
