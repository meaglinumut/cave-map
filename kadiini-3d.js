'use strict';
const $=id=>document.getElementById(id), icons={
back:'M20 12H4m7-7-7 7 7 7',layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
map:'M3 5l6-3 6 3 6-3v17l-6 3-6-3-6 3zM9 2v17m6-14v17',info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6M12 7v.5',
plus:'M4 12h16M12 4v16',minus:'M4 12h16',reset:'M3 10a9 9 0 1 1 2 8M3 4v6h6',full:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
cube:'M12 2l10 5v10l-10 5-10-5V7zM2 7l10 5 10-5M12 12v10',profile:'M2 17l6-10 4 5 4-8 6 13M2 21h20',close:'M6 6l12 12M18 6 6 18'};
document.querySelectorAll('[data-icon]').forEach(b=>b.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[b.dataset.icon]+'"/></svg>'));
const canvas=$('ink'),ctx=canvas.getContext('2d'),land=$('land'),pi=Math.PI,clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
let W,H,dpr,D,terrain,view,selected=-1,frame,animation;
const layers=[
 ['sat','Uydu görüntüsü','#a5ac8a'],['contour','Eşyükselti eğrileri','#c3e3d9',true,'50 m'],[21,'Akarsular','#61c9ff'],
 [1,'Ölçüm hattı','#ffb34c',true],[2,'İstasyonlar','#fff',false,'360'],[5,'Uzak uç örtüsü','#ffdba4',true],
 [10,'Aktif kazı','#ff705d',false,'7,42 ha',11],[7,'Planlanan kazı','#ffd660',false,'40,16 ha',8],[12,'İlave ÇED','#ffa350',false,'26,07 ha'],[17,'Toplam ÇED','#ebc3ff',false,'41,36 ha'],[16,'HÜİB sınırı','#fff',false,'53,66 ha'],[18,'İhale sahası','#c697ff',false,'3482409/1',19],[13,'Arkeolojik sit','#55eadc',false,'2019',14]];
const on={};
for(const [k,label,color,start,val] of layers){
 on[k]=!!start;
 const row=document.createElement('label');
 if(k===1||k===10)$('options').insertAdjacentHTML('beforeend','<hr><h3>'+(k===1?'Mağara':'Saha sınırları')+'</h3>');
 row.innerHTML='<input type="checkbox" '+(start?'checked':'')+'><i style="background:'+color+'"></i>'+label+'<span>'+(val||'')+'</span>';
 row.firstChild.onchange=e=>{on[k]=e.target.checked;if(k===1||k===2)select(-1);draw()};
 $('options').append(row);
}
function initLand(){
 const gl=land.getContext('webgl',{alpha:true,antialias:true});
 const pts=D[0],indices=[],vertices=[];
 // DEM rows run from north to south. Average adjacent gradients for hill shading.
 for(let i=0;i<pts.length;i++){
  const a=i%104,b=Math.floor(i/104),p=pts[i],l=pts[a?i-1:i],r=pts[a<103?i+1:i],u=pts[b?i-104:i],v=pts[b<60?i+104:i];
  vertices.push(...p,(l[2]-r[2])/(r[0]-l[0]),(v[2]-u[2])/(u[1]-v[1]),1,a/103,b/60);
  if(a<103&&b<60)indices.push(i,i+1,i+105,i,i+105,i+104);
 }
 const rgb=Uint8Array.from(atob(D.rgb),s=>s.charCodeAt(0));
 if(!gl)return fallback(pts,indices,rgb);
 function shader(type,source){
  const sh=gl.createShader(type);gl.shaderSource(sh,source);gl.compileShader(sh);
  if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));return sh;
 }
 const prog=gl.createProgram();
 gl.attachShader(prog,shader(gl.VERTEX_SHADER,`
 attribute vec3 pos,n;attribute vec2 uv;
 uniform vec3 right,up,depth,center;uniform vec2 pan;
 varying vec3 N;varying vec2 T;varying float h;
 void main(){vec3 p=pos-center;gl_Position=vec4(vec2(dot(right,p),dot(up,p))+pan,dot(depth,p),1.);N=n;T=uv;h=pos.z;}`));
 gl.attachShader(prog,shader(gl.FRAGMENT_SHADER,`
 precision highp float;
 varying vec3 N;varying vec2 T;varying float h; uniform sampler2D tex;uniform float sat,contour,width;
 void main(){
 vec3 normal=normalize(N);
 float light=dot(normal,normalize(vec3(-.65,.32,.78)));
 vec3 base=mix(vec3(.085,.235,.253),vec3(.32,.51,.454),smoothstep(75.,410.,h));
 base=mix(base,vec3(.80,.79,.62),smoothstep(370.,760.,h));
 vec3 col=mix(base*(.53+.72*light),texture2D(tex,T).rgb*(.84+.27*light),sat);
 float dist=abs(mod(h+25.,50.)-25.);
 float line=1.-smoothstep(.0,width*max(.14,length(N.xy)),dist);
 col=mix(col,vec3(.93,.99,.87),line*contour*.32);
 gl_FragColor=vec4(col,1.);}`));
 gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));
 gl.useProgram(prog);
 for(const [type,values] of [[gl.ARRAY_BUFFER,new Float32Array(vertices)],[gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices)]]){
  gl.bindBuffer(type,gl.createBuffer());gl.bufferData(type,values,gl.STATIC_DRAW);
 }
 for(const [name,count,off] of [['pos',3,0],['n',3,12],['uv',2,24]]){
  const loc=gl.getAttribLocation(prog,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,count,gl.FLOAT,false,32,off);
 }
 const tex=gl.TEXTURE_2D;
 gl.bindTexture(tex,gl.createTexture());gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
 gl.texImage2D(tex,0,gl.RGB,516,301,0,gl.RGB,gl.UNSIGNED_BYTE,rgb);
 for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(tex,p,gl.CLAMP_TO_EDGE);
 gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
 const loc=k=>gl.getUniformLocation(prog,k);gl.enable(gl.DEPTH_TEST);
 return ({c,s,t,u,z,x,y,center})=>{
  gl.viewport(0,0,land.width,land.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.uniform3fv(loc('center'),center);gl.uniform3f(loc('right'),2*c*z/W,2*s*z/W,0);
  gl.uniform3f(loc('up'),-2*s*t*z/H,2*c*t*z/H,2*u*z/H);
  gl.uniform3f(loc('depth'),-s*u/5000,c*u/5000,-t/5000);gl.uniform2f(loc('pan'),2*x/W,-2*y/H);
  gl.uniform1f(loc('sat'),+on.sat);gl.uniform1f(loc('contour'),+on.contour);gl.uniform1f(loc('width'),1.3/z);
  gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
 };
}
function fallback(pts,idx,rgb){
 const g=land.getContext('2d'),faces=[];
 for(let i=0;i<idx.length;i+=3)faces.push(idx.slice(i,i+3));
 return ({project,c,s})=>{
  g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,W,H);
  const xy=pts.map(project),order=pts.map(p=>c*p[1]-s*p[0]);
  faces.sort((a,b)=>order[b[0]]-order[a[0]]);
  for(const f of faces){
   const i=f[0],v=pts[i][2]/6,j=3*(Math.floor(i/104)*2580+i%104*5);
   g.fillStyle=g.strokeStyle=on.sat?'rgb('+rgb.slice(j,j+3).join(',')+')':'rgb('+[18+v,60+v,64+v*.7].join(',')+')';
   g.beginPath();for(const k of f)g.lineTo(...xy[k]);g.closePath();g.fill();g.stroke();
   if(on.contour){
    const heights=f.map(k=>pts[k][2]);
    for(let h=Math.ceil(Math.min(...heights)/50)*50;h<Math.max(...heights);h+=50){
     g.beginPath();g.strokeStyle='#ffffff44';
     f.forEach((a,m)=>{const b=f[(m+1)%3],r=(h-pts[a][2])/(pts[b][2]-pts[a][2]);if(r>=0&&r<1)g.lineTo(...xy[a].map((v,k)=>v+r*(xy[b][k]-v)))});
     g.stroke();
    }
   }
  }
 };
}
const fmt=(x,n=2)=>x.toLocaleString('tr-TR',{minimumFractionDigits:n,maximumFractionDigits:n});
function select(i){
 selected=i;$('tip').hidden=i<0;
 if(i>=0){
  const [name,h,gap,lat,lon]=D.stations[i];
  $('details').innerHTML='<h3>İstasyon '+name+'</h3>'+[['Kot',D[2][i][2]],['Yüzey',h],['Düşey fark',gap]].map(([k,v])=>'<p>'+k+'<b>'+fmt(v)+' m</b></p>').join('')+'<hr><small>'+fmt(lat,6)+'° K · '+fmt(lon,6)+'° D</small>';
 }
 draw();
}
function camera(){
 const {a,e,x,y,center}=view,c=Math.cos(a),s=Math.sin(a),t=Math.sin(e),u=Math.cos(e),z=view.zoom;
 const project=([X,Y,Z])=>{X-=center[0];Y-=center[1];Z-=center[2];return [W/2+x+(c*X+s*Y)*z,H/2+y-((-s*X+c*Y)*t+u*Z)*z]};
 return {c,s,t,u,z,x,y,center,project};
}
function draw(){if(!frame&&view)frame=requestAnimationFrame(render)}
function render(){
 frame=0;
 const cam=camera(),{project:P,z}=cam,profile=view.mode==='side',alpha=$('opacity').value/100;
 land.style.opacity=alpha*(profile?.18:1);
 if(alpha)terrain(cam);
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);ctx.lineCap=ctx.lineJoin='round';
 const stroke=(col,w,dash=[])=>{ctx.setLineDash(dash);ctx.lineWidth=w;ctx.strokeStyle=col;ctx.stroke();ctx.setLineDash([])};
 function path(data){ctx.beginPath();let start=true;for(const p of data){if(!p){start=true;continue}const [x,y]=P(p);if(start)ctx.moveTo(x,y);else ctx.lineTo(x,y);start=false}}
 function dot(p,color,r){ctx.beginPath();ctx.arc(...P(p),r,0,pi*2);ctx.fillStyle=color;ctx.fill()}
 function tag(point,title,dx,dy,color='#fff'){
  const [x,y]=P(point);ctx.font='600 '+(W<600?11:13)+'px Arial';
  const w=ctx.measureText(title).width+20,h=28,l=clamp(x+dx-w/2,5,W-w-5),b=y+dy-h/2;
  if(x<0||x>W||y<0||y>H)return;
  ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(l+w/2,b+h/2);stroke('#cedddb99',1);
  ctx.fillStyle='#0b171ef2';ctx.beginPath();ctx.roundRect(l,b,w,h,7);ctx.fill();stroke('#ffffff33',1);
  ctx.fillStyle=color;ctx.fillText(title,l+10,b+18);
 }
 for(const [k,label,color,,,fill] of layers){
  if(!on[k]||!(k>=7))continue;
  if(fill){
   ctx.beginPath();const tri=D[fill];
   for(let i=0;i<tri.length;i+=3){ctx.moveTo(...P(tri[i]));ctx.lineTo(...P(tri[i+1]));ctx.lineTo(...P(tri[i+2]));ctx.closePath()}
   ctx.fillStyle=color+'50';ctx.fill();
  }
  path(D[k]);stroke('#08151c88',k===21?2.5:4);stroke(color,k===21?1.25:2);
 }
 if(profile){
  ctx.font='11px Arial';
  for(let h=0;h<=700;h+=100){
   const y=P([0,0,h])[1];if(y<90||y>H-90||(W<700&&h%200!==0))continue;
   ctx.beginPath();ctx.moveTo(68,y);ctx.lineTo(W-75,y);stroke('#ffffff24',1,[4,6]);ctx.fillStyle='#acc2c6';ctx.fillText(h+' m',W<700?6:16,y+4);
  }
  if(on[1]){
   const heights=new Map(D[2].map((p,i)=>[p.join(),D.stations[i][1]]));
   path(D[1].map(p=>p?[p[0],p[1],heights.get(p.join())??p[2]]:null));stroke('#99debd',2);
  }
 }
 if(on[5]&&cam.u>.16){
  path(D[5]);stroke('#102129bb',3);stroke('#ffdda4',1.6,[4,4]);dot(D[5][1],'#ffdda4',3);
  tag(D[5][1],'Örtü  ·  427,21 m',0,-24,'#ffdda4');
 }
 if(on[1]){path(D[1]);stroke('#26180cdf',6);stroke('#ff9b36',3.7);stroke('#ffda82',1.6)}
 if(on[2])for(const p of D[2]){dot(p,'#102029',3);dot(p,'#fff',1.8)}
 if(on[1])for(const i of [3,4]){
  const p=D[i][0];tag(p,i===3?'Giriş':'Uzak uç',i===3?(profile&&W<700?0:28):-30,i===3?28:26);dot(p,'#102029',7);dot(p,'#ffc068',5);dot(p,'#fff',2.4);
 }
 if(selected>=0){
  const p=D[2][selected],q=[p[0],p[1],D.stations[selected][1]];
  path([p,q]);stroke('#fff',1,[3,4]);dot(q,'#fff',3);dot(p,'#142025',8);dot(p,'white',5);
 }
 $('needle').setAttribute('transform','rotate('+view.a*180/pi+' 20 20)');
 const m=[.1,.2,.5,1,2,5,10,20,50,100,200,500,1000,2000].filter(n=>n*z<=110).pop()||.1;
 $('scale').style.width=m*z+'px';$('scale').innerHTML='<span>'+fmt(m,m<1?1:0)+' m</span>';
}
function setMode(mode){
 view.mode=mode;
 for(const k of ['iso','topview','side'])$(k).setAttribute('aria-pressed',String(k===mode));
}
function animate(target){
 cancelAnimationFrame(animation);
 const from={...view},start=performance.now(),duration=matchMedia('(prefers-reduced-motion: reduce)').matches?0:460;
 const tick=now=>{
  const f=duration?1-(1-clamp((now-start)/duration,0,1))**3:1;
  for(const k of Object.keys(target))view[k]=k==='center'?target[k].map((v,i)=>from[k][i]+(v-from[k][i])*f):from[k]+(target[k]-from[k])*f;
  draw();if(f<1)animation=requestAnimationFrame(tick);
 };
 animation=requestAnimationFrame(tick);
}
function preset(mode,instant=false){
 if(!D)return;
 const side=mode==='side',top=mode==='topview',mobile=W<700;
 const target={a:side?-.771:top?0:mobile?.30:-.38,e:side?0:top?pi/2:.60,
 zoom:side?Math.min(W/(mobile?1630:1270),H/880):top?Math.min(W/(mobile?2110:2040),H/1920):mobile?Math.min(W/1330,H/1510):Math.min(W/3080,H/1920),
 center:side?[-360,350,284]:top?[-593,499,240]:mobile?[-397,360,249]:[-678,437,309],x:0,y:0};
 if(instant||!view){cancelAnimationFrame(animation);view=target;draw()}else animate(target);
 setMode(mode);select(-1);panel(false);
}
function resize(){
 W=innerWidth;H=innerHeight;dpr=Math.min(2,devicePixelRatio);
 for(const el of [canvas,land]){el.width=W*dpr;el.height=H*dpr}
 if(view&&view.mode)preset(view.mode,true);else if(view)draw();
}
function panel(open){$('panel').hidden=!open;$('layers').setAttribute('aria-expanded',String(open))}
$('layers').onclick=()=>panel($('panel').hidden);
$('opacity').oninput=()=>{$('value').textContent='%'+$('opacity').value;draw()};$('opacity').oninput();
$('info').onclick=()=>$('help').showModal();$('help').querySelector('button').onclick=()=>$('help').close();
$('tip').querySelector('button').onclick=()=>select(-1);
if(!document.fullscreenEnabled)$('full').hidden=true;
$('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
for(const k of ['iso','topview','side'])$(k).onclick=()=>preset(k);
$('home').onclick=()=>preset('iso');
$('compass').onclick=()=>{if(view){setMode('');animate({a:0,e:Math.max(view.e,.5)})}};
function zoom(f,x=W/2,y=H/2){
 if(!view)return;cancelAnimationFrame(animation);
 const next=clamp(view.zoom*f,.045,55),r=next/view.zoom;
 view.x+=(x-W/2-view.x)*(1-r);view.y+=(y-H/2-view.y)*(1-r);view.zoom=next;draw();
}
$('plus').onclick=()=>zoom(1.35);$('minus').onclick=()=>zoom(1/1.35);
canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-clamp(e.deltaY*(e.deltaMode?18:1),-240,240)*.0016),e.clientX,e.clientY)};
canvas.ondblclick=e=>zoom(1.7,e.clientX,e.clientY);
canvas.oncontextmenu=e=>e.preventDefault();
const pointers=new Map();let moved,startX,startY,pan;
const touch=()=>{
 const [a,b]=pointers.values();
 return [(a.x+b.x)/2,(a.y+b.y)/2,Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))];
};
canvas.onpointerdown=e=>{
 if(!view)return;
 cancelAnimationFrame(animation);panel(false);canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,e);
 moved=pointers.size>1;startX=e.x;startY=e.y;pan=e.button!==0||e.shiftKey;
};
function orbit(dx,dy){
 setMode('');view.a=(view.a+dx*.007)%(2*pi);view.e=clamp(view.e+dy*.006,0,pi/2);draw();
}
function nearest(x,y){
 if(!(on[1]||on[2]))return -1;
 let best=-1,r=19;const P=camera().project;
 D[2].forEach((p,i)=>{const [a,b]=P(p),dist=Math.hypot(x-a,y-b);if(dist<r){r=dist;best=i}});
 return best;
}
canvas.onpointermove=e=>{
 if(!view)return;
 if(!pointers.has(e.pointerId)){canvas.style.cursor=nearest(e.x,e.y)>=0?'pointer':'grab';return}
 const old=pointers.get(e.pointerId),before=pointers.size===2?touch():null;
 pointers.set(e.pointerId,e);if(Math.hypot(e.x-startX,e.y-startY)>4)moved=true;
 if(before){
  const [x,y,d]=touch();zoom(d/before[2],before[0],before[1]);view.x+=x-before[0];view.y+=y-before[1];
 }else if(moved&&pointers.size===1){
  const dx=e.x-old.x,dy=e.y-old.y;
  if(pan){view.x+=dx;view.y+=dy}else orbit(dx,dy);
 }
 draw();
};
canvas.onpointerup=e=>{
 if(!pointers.delete(e.pointerId))return;
 if(!moved&&!pan)select(nearest(e.x,e.y));
};
canvas.onpointercancel=e=>pointers.delete(e.pointerId);
window.addEventListener('keydown',e=>{
 if(e.key==='Escape'){panel(false);select(-1)}
 if(!view||$('help').open||e.target.tagName==='INPUT')return;
 if(e.key==='+'||e.key==='=')zoom(1.25);
 if(e.key==='-')zoom(.8);
 if(e.key.startsWith('Arrow')){cancelAnimationFrame(animation);orbit(({ArrowRight:12,ArrowLeft:-12})[e.key]||0,({ArrowDown:12,ArrowUp:-12})[e.key]||0)}
});
window.addEventListener('resize',resize);
land.addEventListener('webglcontextlost',e=>e.preventDefault());
land.addEventListener('webglcontextrestored',()=>{terrain=initLand();draw()});
resize();
fetch('kadiini-3d.json').then(res=>res.json()).then(data=>{
 D=data;terrain=initLand();preset('iso',true);$('msg').hidden=true;
}).catch(err=>{console.error(err);$('msg').textContent='Harita açılamadı. Sayfayı yenileyin.'});
