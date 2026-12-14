'use strict';
const $=id=>document.getElementById(id), icons={
back:'M20 12H4m7-7-7 7 7 7',layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
map:'M3 5l6-3 6 3 6-3v17l-6 3-6-3-6 3zM9 2v17m6-14v17',info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6M12 7v.5',
plus:'M4 12h16M12 4v16',minus:'M4 12h16',reset:'M3 10a9 9 0 1 1 2 8M3 4v6h6',full:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
cube:'M12 2l10 5v10l-10 5-10-5V7zM2 7l10 5 10-5M12 12v10',profile:'M2 17l6-10 4 5 4-8 6 13M2 21h20',close:'M6 6l12 12M18 6 6 18'};
document.querySelectorAll('[data-icon]').forEach(b=>b.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[b.dataset.icon]+'"/></svg>'));
const canvas=$('ink'),land=$('land'),pi=Math.PI,clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
let W,H,dpr,D,terrain,view,selected=-1,frame,animation;
let hover=-1;
let ctx=canvas.getContext('2d'),satellite,loading=false;
const under=$('under'),back=under.getContext('2d'),front=ctx;
const palette=[[161,105,40],[189,146,90],[214,189,141],[237,234,194],[181,200,184],[121,167,172],[40,135,161]];
const pin=true;
const [cols,rows,west,north,spanX,spanY,minZ,rangeZ]=[226,180,-3610,1170,5500,5480,1458,1529];
const layers=[
 ['model','Wallshot hacim modeli','#af652e',true],[1,'Ölçüm hatları','#143f5b',true],[2,'İstasyonlar','#143f5b',false,'dot'],[3,'Giriş (G:0)','#bf371e',true,'dot'],['places','Önemli noktalar','#713226',false,'dot'],['walls','Duvar atışları','#886354',false,'dash'],['ends','Duvar noktaları','#72422b',false,'dot'],
 ['dem','Rölyef','#866e4a',true,'ramp'],['sat','Uydu görüntüsü','#537b88',false],['contour','Eşyükselti eğrileri · 50 m','#756853',false,'dash']
];
const on={};
const branchNames=['Giriş – Plaj','Plaj – Çöl','Yan kollar','18 m çıkışı – ayrım','Romen Kolu','Türk Kolu','Ana Kol','Kristal Kol'];
const hues=['#a34009','#0269ab','#7952ab','#317d82','#007249','#8e3541','#925e0c','#c62474'];
let active=-1,branches=[],parts=[],focusButtons=[],busy=false,idle;
function pinInit(){
 const segments=group=>group.flatMap(([a,b])=>[D[2][a],D[2][b],null]);
 branches=D.branches.map(segments);D[1]=branches.flat();
 parts=[...branches,...D.minor.map(segments)];
 const names=branchNames.concat(D.minor.map(g=>'Yan kol · '+D.stations[g[0][0]][0]));
 for(let i=0;i<names.length;i++){
  const b=document.createElement('button');
  b.textContent=names[i];b.style.setProperty('--key',hues[i<8?i:2]);
  b.onclick=()=>focusOn(i);b.setAttribute('aria-pressed','false');
  $(i<8?'branches':'minor').append(b);focusButtons.push(b);
 }
 D.marks.forEach(([name,p])=>{
  const b=document.createElement('button');b.textContent=name;
  b.onclick=()=>{
   markBranch(-1);$('cave').checked=true;$('xray').checked=true;on.places=true;on[1]=true;sync();
   if(innerWidth<=1000)panel(false);
   select(-1);setMode('iso');animate({center:p,x:0,y:10,a:0,e:.8,zoom:Math.min(W/118,H/115)});
  };
  $('landmarks').append(b);
 });
 $('allBranches').onclick=()=>{markBranch(-1);preset('iso')};
 $('quick').onclick=()=>{panel(true);$('panel').scrollTop=0};
}
function markBranch(i){
 active=i;focusButtons.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
 $('allBranches').setAttribute('aria-pressed',String(i<0));
 $('quick').textContent=i<0?'Kollar':focusButtons[i].textContent;
}
function focusOn(i){
 markBranch(i);$('cave').checked=true;$('xray').checked=true;on[1]=true;sync();
 preset(view.mode==='side'?'side':view.mode==='topview'?'topview':'iso');
}
function pinTarget(mode){
 if(mode==='area'){
  markBranch(-1);
  return {a:-.19,e:.81,zoom:Math.min(W/7100,H/6300),center:[-860,-1570,2110],x:0,y:0};
 }
 const profile=mode==='side',a=profile?pi/2:mode==='topview'?0:-.25,e=profile?0:mode==='topview'?pi/2:.79;
 const points=(active<0?D[2]:parts[active]).filter(Boolean);
 const heights=new Map(D[2].map((p,i)=>[p,D.stations[i][1]]));
 const coords=points.map(([x,y,z])=>[Math.cos(a)*x+Math.sin(a)*y,(-Math.sin(a)*x+Math.cos(a)*y)*Math.sin(e)+z*Math.cos(e)]);
 if(profile)points.forEach((p,i)=>coords.push([coords[i][0],heights.get(p)]));
 const range=k=>{const v=coords.map(p=>p[k]);return [Math.min(...v),Math.max(...v)]};
 const [l,r]=range(0),[b,t]=range(1),u=(l+r)/2,v=(b+t)/2;
 const z=profile?v:points.reduce((sum,p)=>sum+p[2],0)/points.length;
 const y=profile?0:(v-z*Math.cos(e))/Math.sin(e);
 const center=[Math.cos(a)*u-Math.sin(a)*y,Math.sin(a)*u+Math.cos(a)*y,z];
 const zoom=.88*Math.min(Math.max(100,W-96)/(r-l+18),Math.max(80,H-136)/(t-b+18));
 return {a,e,center,zoom,x:-10,y:W<700?20:4};
}
function pinHighlight(P,path,stroke,dot,tag,profile){
 if(on.walls&&(!profile||active<0)){path(D.walls);stroke('#886354a8',.9)}
 if(on.ends&&(!profile||active<0))for(const p of D.walls)if(p)dot(p,'#72422b',1.35);
 if(on[1]){
  const data=active<0?D[1]:parts[active];
  if(active>=0&&!profile){path(D[1]);stroke('#273f5677',1.2)}
  path(data);stroke('#fffffff0',5);
  if(active<0)branches.forEach((g,i)=>{path(g);stroke(hues[i],2.55)});
  else stroke(hues[active<8?active:2],3);
 }
 if(on.places&&(!profile||active<0)){
  const used=[];
  for(const [name,p] of D.marks){
   const [x,y]=P(p);dot(p,'#713226',3);
   if(used.some(([a,b])=>Math.abs(x-a)<115&&Math.abs(y-b)<30))continue;
   if(x>=0&&x<W&&y>=0&&y<H){used.push([x,y]);tag(p,name,0,-23)}
  }
 }
}
async function decodeMesh(k,rows){
 const files=await Promise.all([0,1].map(async i=>{
  const res=await fetch('pin-'+k+'-'+i+'.bin');if(!res.ok)throw Error('mesh');return res.arrayBuffer()
 }));
 const stream=new Blob(files).stream().pipeThrough(new DecompressionStream('gzip'));
 const raw=new Uint8Array(await new Response(stream).arrayBuffer()),n=rows*3;
 if(raw.length!==4*n)throw Error('length');
 const result=new Uint32Array(n);
 for(let axis=0;axis<3;axis++){
  let v=0;
  for(let j=0;j<rows;j++){
   const i=axis*rows+j;
   v=(v+((raw[i])|(raw[i+n]<<8)|(raw[i+2*n]<<16)|(raw[i+3*n]<<24)))>>>0;
   result[3*j+axis]=v;
  }
 }
 return k?result:new Float32Array(result.buffer);
}
function motion(){
 if(!pin||!on.model)return;
 busy=true;clearTimeout(idle);idle=setTimeout(()=>{busy=false;draw()},150);
}
function sync(){
 for(const [k] of layers){
  const row=$('row'+k);
  row.setAttribute('aria-pressed',String(Boolean(on[k]&&(k==='dem'||k==='sat'||k==='contour'||$('cave').checked))));
 }
 $('xray').disabled=!$('cave').checked;
}
for(const [k,label,color,start,type] of layers){
 on[k]=!!start;
 const row=document.createElement('button');row.id='row'+k;
 if(k==='dem'||k===10)$('options').insertAdjacentHTML('beforeend','<hr>');
 row.innerHTML='<i class="'+(type||'')+'" style="--swatch:'+color+'"></i>'+label;
 row.onclick=()=>{
  if((k==='sat'||k==='dem')&&view?.mode==='side'){
   preset('iso');

  }
  if(!['dem','sat','contour'].includes(k)&&!$('cave').checked){$('cave').checked=true;on[k]=true}else on[k]=!on[k];
  
  
  sync();select(-1);
  if(k==='sat'&&on.sat&&!satellite)loadSatellite();
 };
 if(k==='dem'||k==='sat'){
   row.textContent=label;$('surface').append(row);
  }else $('options').append(row);
}
$('cave').onchange=$('xray').onchange=()=>{sync();select(-1)};sync();
let satelliteLoading=false;
async function loadSatellite(){
 if(satellite||satelliteLoading)return;
 satelliteLoading=true;
 try{
  const z=15,n=2**z,tileSize=256,R=6378137,lat0=37.695301*pi/180,lon0=31.309103*pi/180;
  const corners=[[west,north],[west+spanX,north],[west,north-spanY],[west+spanX,north-spanY]];
  const world=corners.map(([x,y])=>{
   const rho=Math.hypot(x,y),c=rho/R;
   const lat=Math.asin(Math.cos(c)*Math.sin(lat0)+(y*Math.sin(c)*Math.cos(lat0))/rho);
   const lon=lon0+Math.atan2(x*Math.sin(c),rho*Math.cos(lat0)*Math.cos(c)-y*Math.sin(lat0)*Math.sin(c));
   return [(lon/(2*pi)+.5)*n*tileSize,(.5-Math.asinh(Math.tan(lat))/ (2*pi))*n*tileSize];
  });
  const minX=Math.min(...world.map(p=>p[0])),maxX=Math.max(...world.map(p=>p[0]));
  const minY=Math.min(...world.map(p=>p[1])),maxY=Math.max(...world.map(p=>p[1]));
  const x0=Math.floor(minX/tileSize),x1=Math.floor((maxX-1)/tileSize),y0=Math.floor(minY/tileSize),y1=Math.floor((maxY-1)/tileSize);
  const canvas=document.createElement('canvas');canvas.width=Math.ceil(maxX-minX);canvas.height=Math.ceil(maxY-minY);
  const g=canvas.getContext('2d',{willReadFrequently:true});
  const jobs=[];
  for(let ty=y0;ty<=y1;ty++)for(let tx=x0;tx<=x1;tx++)jobs.push(new Promise((resolve,reject)=>{
   const img=new Image();img.crossOrigin='anonymous';
   img.onload=()=>{g.drawImage(img,tx*tileSize-minX,ty*tileSize-minY);resolve()};
   img.onerror=()=>reject(Error('Uydu karosu yüklenemedi'));
   img.src=`https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`;
  }));
  await Promise.all(jobs);satellite=canvas;$('attribution').hidden=false;draw();
 }catch(err){
  console.error(err);on.sat=false;sync();$('msg').textContent='Uydu servisine bağlanılamadı.';$('msg').hidden=false;
  setTimeout(()=>{if($('msg').textContent==='Uydu servisine bağlanılamadı.')$('msg').hidden=true},3500);
 }finally{satelliteLoading=false}
}
function caveEnabled(){return $('cave').checked}
function visibleCave(){return $('cave').checked&&(view.mode==='side'||$('xray').checked||!(on.dem)||Number($('opacity').value)<100)}
function initLand(){
 const gl=land.getContext('webgl',{alpha:true,antialias:true});
 const pts=D[0],indices=[],vertices=[];
 // DEM rows run from north to south. Average adjacent gradients for hill shading.
 for(let i=0;i<pts.length;i++){
  const a=i%cols,b=Math.floor(i/cols),p=pts[i],l=pts[a?i-1:i],r=pts[a<cols-1?i+1:i],u=pts[b?i-cols:i],v=pts[b<rows-1?i+cols:i];
  vertices.push(...p,(l[2]-r[2])/(r[0]-l[0]),(v[2]-u[2])/(u[1]-v[1]),1,(p[0]-west)/spanX,(north-p[1])/spanY);
  if(a<cols-1&&b<rows-1)indices.push(i,i+1,i+cols+1,i,i+cols+1,i+cols);
 }
 let uploaded=false;
 if(!gl)return fallback(pts,indices);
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
 float r=clamp((h-${minZ}.)/${rangeZ}.,0.,1.)*6.;
 vec3 base=mix(vec3(161.,105.,40.),vec3(189.,146.,90.),min(r,1.));
 base=mix(base,vec3(214.,189.,141.),clamp(r-1.,0.,1.));
 base=mix(base,vec3(237.,234.,194.),clamp(r-2.,0.,1.));
 base=mix(base,vec3(181.,200.,184.),clamp(r-3.,0.,1.));
 base=mix(base,vec3(121.,167.,172.),clamp(r-4.,0.,1.));
 base=mix(base,vec3(40.,135.,161.),clamp(r-5.,0.,1.));
 vec3 col=mix(base/255.*(.64+.52*light),texture2D(tex,T).rgb,sat);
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
 gl.texImage2D(tex,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
 for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(tex,p,gl.CLAMP_TO_EDGE);
 gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
 const loc=k=>gl.getUniformLocation(prog,k);gl.enable(gl.DEPTH_TEST);
 return ({c,s,t,u,z,x,y,center})=>{
  if(satellite&&!uploaded){
   gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
   gl.texImage2D(tex,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,satellite);uploaded=true;
  }
  gl.viewport(0,0,land.width,land.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.uniform3fv(loc('center'),center);gl.uniform3f(loc('right'),2*c*z/W,2*s*z/W,0);
  gl.uniform3f(loc('up'),-2*s*t*z/H,2*c*t*z/H,2*u*z/H);
  gl.uniform3f(loc('depth'),-s*u/5000,c*u/5000,-t/5000);gl.uniform2f(loc('pan'),2*x/W,-2*y/H);
  gl.uniform1f(loc('sat'),on.sat&&satellite?1.:0.);gl.uniform1f(loc('contour'),+on.contour);gl.uniform1f(loc('width'),1.3/z);
  gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
 };
}
// Software depth buffer for browsers without WebGL.
function fallback(pts,idx){
 const g=land.getContext('2d');
 let pixels;
 return ({project,c,s,t,u,z})=>{
  if(on.sat&&satellite&&!pixels)pixels=satellite.getContext('2d').getImageData(0,0,satellite.width,satellite.height).data;
  const w=land.width,h=land.height,im=g.createImageData(w,h),out=im.data;
  const depth=new Float32Array(w*h).fill(-Infinity);
  const xy=pts.map(p=>project(p).map(n=>n*dpr)),order=pts.map(p=>(s*p[0]-c*p[1])*u+p[2]*t);
  for(let i=0;i<idx.length;i+=3){
   const a=idx[i],b=idx[i+1],j=idx[i+2];
   const [x,y]=xy[a],[X,Y]=xy[b],[U,V]=xy[j];
   const det=(X-x)*(V-y)-(Y-y)*(U-x);
   if(Math.abs(det)<.00001)continue;
   const l=Math.max(0,Math.floor(Math.min(x,X,U))),r=Math.min(w,Math.ceil(Math.max(x,X,U)));
   const top=Math.max(0,Math.floor(Math.min(y,Y,V))),bottom=Math.min(h,Math.ceil(Math.max(y,Y,V)));
   const A=pts[a],B=pts[b],C=pts[j];
   const slopeX=(pts[a+1][2]-A[2])/25,slopeY=(A[2]-pts[a+cols][2])/31;
   const light=.64+.52*(.65*slopeX-.32*slopeY+.78)/Math.hypot(1,slopeX,slopeY);
   for(let v=top;v<bottom;v++)for(let q=l;q<r;q++){
    const f=((q+.5-x)*(V-y)-(v+.5-y)*(U-x))/det;
    const m=((v+.5-y)*(X-x)-(q+.5-x)*(Y-y))/det,n=1-f-m;
    if(f<-.000001||m<-.000001||n<-.000001)continue;
    const k=v*w+q,d=n*order[a]+f*order[b]+m*order[j];
    if(d<depth[k])continue;
    depth[k]=d;
    const height=n*A[2]+f*B[2]+m*C[2],val=clamp((height-minZ)*6/rangeZ,0,6),p=Math.min(5,Math.floor(val));
    const line=on.contour&&Math.abs(height-Math.round(height/50)*50)<.26/z?.25:0;
    let src=-1;
    if(on.sat&&pixels){
     const sx=clamp(Math.floor((n*A[0]+f*B[0]+m*C[0]-west)*satellite.width/spanX),0,satellite.width-1);
     const sy=clamp(Math.floor((north-n*A[1]-f*B[1]-m*C[1])*satellite.height/spanY),0,satellite.height-1);
     src=4*(sy*satellite.width+sx);
    }
    for(let t=0;t<3;t++){
     const value=src<0?light*(palette[p][t]+(palette[p+1][t]-palette[p][t])*(val-p)):pixels[src+t];
     out[4*k+t]=value*(1-line)+255*line;
    }
    out[4*k+3]=255;
   }
  }
  g.putImageData(im,0,0);
 };
}
const fmt=(x,n=2)=>x.toLocaleString('tr-TR',{minimumFractionDigits:n,maximumFractionDigits:n});
function select(i){
 hover=-1;selected=i;$('tip').hidden=i<0;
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
 ctx=front;back.setTransform(dpr,0,0,dpr,0,0);back.clearRect(0,0,W,H);
 const cam=camera(),{project:P,z}=cam,profile=view.mode==='side',alpha=$('opacity').value/100;
 const cover=(on.dem)&&!profile?alpha:0;
 land.style.opacity=cover;
 if(cover)terrain(cam);
 $('xray').disabled=profile||!caveEnabled();
 $('profileNote').hidden=!profile;
 $('attribution').hidden=!(on.sat&&satellite);
 if(profile)$('profileNote').textContent='G → K'+' · Girişten yatay uzaklık (m) · Kot (m) · 1:1';
 $('compass').hidden=profile;
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);ctx.lineCap=ctx.lineJoin='round';
 const stroke=(col,w,dash=[])=>{ctx.setLineDash(dash);ctx.lineWidth=w;ctx.strokeStyle=col;ctx.stroke();ctx.setLineDash([])};
 function path(data){ctx.beginPath();let start=true;for(const p of data){if(!p){start=true;continue}const [x,y]=P(p);if(start)ctx.moveTo(x,y);else ctx.lineTo(x,y);start=false}}
 function dot(p,color,r){ctx.beginPath();ctx.arc(...P(p),r,0,pi*2);ctx.fillStyle=color;ctx.fill()}
 function tag(point,title,dx,dy,color='#143f5b'){
  const [x,y]=P(point);ctx.font='600 '+(W<600?11:13)+'px Arial';
  const w=ctx.measureText(title).width+20,h=28,l=clamp(x+dx-w/2,5,W-w-5),b=y+dy-h/2;
  if(x<0||x>W||y<0||y>H)return;
  ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(l+w/2,b+h/2);stroke('#294558aa',1);
  ctx.fillStyle='#fffffff5';ctx.beginPath();ctx.roundRect(l,b,w,h,7);ctx.fill();stroke('#29455844',1);
  ctx.fillStyle=color;ctx.fillText(title,l+10,b+18);
 }
 const cave=$('cave').checked;
 if(profile){
  const x0=P(D[3][0])[0],floor=1400,base=P([0,0,floor])[1],step=z<.23?400:z<.45?200:z<.9?100:z<2?50:z<6?20:10;
  ctx.font='11px Arial';ctx.fillStyle='#4d6274';
  for(let h=floor;h<=3050;h+=step){
   const y=base-(h-floor)*z;if(y<44||y>H-36)continue;
   ctx.beginPath();ctx.moveTo(41,y);ctx.lineTo(W-35,y);stroke('#dbe2e5',1);
   ctx.fillText(h,9,y+4);
  }
  for(let dist=0;dist<=1800;dist+=step){
   const x=x0-dist*z;if(x<39||x>W-25)continue;
   ctx.beginPath();ctx.moveTo(x,42);ctx.lineTo(x,Math.min(H-30,base));stroke('#dbe2e5',1,[3,4]);
   ctx.fillText(dist,x-6,Math.min(H-13,base+35));
  }
  if(on.dem&&cave){
   const heights=new Map(D[2].map((p,i)=>[p.join(),D.stations[i][1]]));
   const surface=(active<0?D[1]:parts[active]).map(p=>p?[p[0],p[1],heights.get(p.join())]:null);
   const tint=ctx.createLinearGradient(0,base-980*z,0,base);
   tint.addColorStop(0,'#80b8be88');tint.addColorStop(.55,'#e8dcb486');tint.addColorStop(1,'#c485471e');
   ctx.beginPath();
   for(let i=0;i<surface.length-1;i+=3){
    let a=P(surface[i]),b=P(surface[i+1]);if(a[0]>b[0])[a,b]=[b,a];
    ctx.moveTo(a[0],base);ctx.lineTo(...a);ctx.lineTo(...b);ctx.lineTo(b[0],base);ctx.closePath();
   }
   ctx.globalAlpha=alpha;ctx.fillStyle=tint;ctx.fill();path(surface);stroke('#34776e',1.9);ctx.globalAlpha=1;
  }
 }
 const behind=!profile&&!$('xray').checked&&cover>0;
 if(behind)ctx=back;
 if(cave){
  if(on.model&&volume&&!busy){
   ctx.globalAlpha=active>=0&&profile&&on[1]?.16:1;
   volume(cam);ctx.globalAlpha=1;
  }
  pinHighlight(P,path,stroke,dot,tag,profile);
  if(on[2])for(const p of D[2]){
   if(profile&&active>=0&&!parts[active].includes(p))continue;
   dot(p,'white',2.8);dot(p,'#143f5b',1.7)
  }
  if(on[3]&&(!profile||active<=0)){
   ctx=front;const p=D[3][0];tag(p,'Giriş',28,26,'#bf371e');dot(p,'white',6);dot(p,'#bf371e',4);
  }
  ctx=front;
  const focus=selected>=0?selected:profile?hover:-1;
  if(profile&&focus>=0&&visibleCave()){
   const [name,surface,gap]=D.stations[focus];
   $('profileNote').textContent='İstasyon '+name+'  ·  Kot '+fmt(D[2][focus][2])+' m  ·  Yüzey '+fmt(surface)+' m  ·  Fark '+fmt(gap)+' m'
  }
  if(focus>=0&&visibleCave()){
   const p=D[2][focus],q=[p[0],p[1],D.stations[focus][1]];
   path([p,q]);stroke('#9b3c29',1.6,[4,3]);dot(q,'#9b3c29',4);dot(p,'white',7);dot(p,'#9b3c29',4);
   if(profile&&W>560)tag(q,fmt(q[2])+' m',0,-24);
  }
 }
 ctx=front;
 $('needle').setAttribute('transform','rotate('+view.a*180/pi+' 20 20)');
 const m=[.1,.2,.5,1,2,5,10,20,50,100,200,500,1000,2000].filter(n=>n*z<=(innerWidth<760?65:110)).pop()||.1;
 $('scale').style.width=m*z+'px';$('scale').innerHTML='<span>'+fmt(m,m<1?1:0)+' m</span>';
}
function setMode(mode){
 view.mode=mode;
 for(const k of ['iso','topview','side','area'])$(k).setAttribute('aria-pressed',String(k===mode));
}
function animate(target){
 cancelAnimationFrame(animation);
 const from={...view},start=performance.now(),duration=matchMedia('(prefers-reduced-motion: reduce)').matches?0:460;
 const tick=now=>{
  const f=duration?1-(1-clamp((now-start)/duration,0,1))**3:1;
  for(const k of Object.keys(target))view[k]=k==='center'?target[k].map((v,i)=>from[k][i]+(v-from[k][i])*f):from[k]+(target[k]-from[k])*f;
  motion();draw();if(f<1)animation=requestAnimationFrame(tick);
 };
 animation=requestAnimationFrame(tick);
}
function preset(mode,instant=false){
 if(!D)return;
 const side=mode==='side',top=mode==='topview',mobile=W<700;
 const target=pinTarget(mode);
 if(instant||!view||!land.getContext("webgl")){cancelAnimationFrame(animation);view=target;draw()}else animate(target);
 setMode(mode);select(-1);if(innerWidth<=1000)panel(false);
}
function resize(){
 W=canvas.parentElement.clientWidth;H=canvas.parentElement.clientHeight;dpr=Math.min(2,devicePixelRatio);
 for(const el of [canvas,land,under]){el.width=W*dpr;el.height=H*dpr}
 if(view)draw();
}
function panel(open){document.body.classList.toggle('open',open);$('panel').hidden=!open;$('layers').setAttribute('aria-expanded',String(open));resize()}
$('layers').onclick=()=>panel($('panel').hidden);
$('opacity').oninput=()=>{$('value').textContent='%'+$('opacity').value;draw()};$('opacity').oninput();
$('info').onclick=()=>$('help').showModal();$('help').querySelector('button').onclick=()=>$('help').close();
$('tip').querySelector('button').onclick=()=>select(-1);
if(!document.fullscreenEnabled)$('full').hidden=true;
$('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
for(const k of ['iso','topview','side','area'])$(k).onclick=()=>preset(k);
$('home').onclick=()=>{markBranch(-1);preset('iso')};
$('compass').onclick=()=>{if(view){setMode('');animate({a:0,e:Math.max(view.e,.5)})}};
function zoom(f,x=W/2,y=H/2){
 if(!view)return;cancelAnimationFrame(animation);motion();
 motion();const next=clamp(view.zoom*f,.045,55),r=next/view.zoom;
 view.x+=(x-W/2-view.x)*(1-r);view.y+=(y-H/2-view.y)*(1-r);view.zoom=next;draw();
}
$('plus').onclick=()=>zoom(1.35);$('minus').onclick=()=>zoom(1/1.35);
canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-clamp(e.deltaY*(e.deltaMode?18:1),-240,240)*.0016),e.clientX,e.offsetY)};
canvas.ondblclick=e=>zoom(1.7,e.clientX,e.offsetY);
canvas.oncontextmenu=e=>e.preventDefault();
const pointers=new Map();let moved,startX,startY,pan;
const touch=()=>{
 const [a,b]=pointers.values();
 return [(a.x+b.x)/2,(a.y+b.y)/2,Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))];
};
canvas.onpointerdown=e=>{
 if(!view)return;
 cancelAnimationFrame(animation);if(innerWidth<=1000&&!$('panel').hidden)panel(false);canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,e);
 moved=pointers.size>1;startX=e.x;startY=e.y;pan=e.button!==0||e.shiftKey;
};
function orbit(dx,dy){
 setMode('');view.a=(view.a-dx*.007)%(2*pi);view.e=clamp(view.e+dy*.006,0,pi/2);draw();
}
function nearest(x,y){
 if(!visibleCave()||!(on[1]||on[2]||on[6]||on.model))return -1;
 let best=-1,r=19;const P=camera().project;
 D[2].forEach((p,i)=>{if(view.mode==='side'&&active>=0&&!parts[active].includes(p))return;const [a,b]=P(p),dist=Math.hypot(x-a,y-b);if(dist<r){r=dist;best=i}});
 return best;
}
canvas.onpointermove=e=>{
 if(!view)return;
 if(!pointers.has(e.pointerId)){
  const i=nearest(e.x,e.offsetY);
  canvas.style.cursor=i>=0?'pointer':'grab';
  if(view.mode==='side'&&e.pointerType==='mouse'&&selected<0&&i!==hover){hover=i;draw()}
  return;
 }
 const old=pointers.get(e.pointerId),before=pointers.size===2?touch():null;
 pointers.set(e.pointerId,e);if(Math.hypot(e.x-startX,e.y-startY)>4)moved=true;
 if(before){
  const [x,y,d]=touch();zoom(d/before[2],before[0],before[1]-canvas.getBoundingClientRect().top);view.x+=x-before[0];view.y+=y-before[1];
 }else if(moved&&pointers.size===1){
  const dx=e.x-old.x,dy=e.y-old.y;
  motion();if(pan||view.mode==='side'){view.x+=dx;view.y+=dy}else orbit(dx,dy);
 }
 draw();
};
canvas.onpointerup=e=>{
 if(!pointers.delete(e.pointerId))return;
 if(!moved&&!pan)select(nearest(e.x,e.offsetY));
};
canvas.onpointerleave=()=>{hover=-1;draw()};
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
panel(innerWidth>1000);
// The LRUD mesh has its own depth buffer. Composite it above or below the DEM.
let volume;
async function loadVolume(){
 const [v,idx]=await Promise.all([decodeMesh(0,878573),decodeMesh(1,1757234)]);
 let last='';
 const surface=document.createElement('canvas'),gl=surface.getContext('webgl',{antialias:true,alpha:true,preserveDrawingBuffer:true});
 if(!gl){
  // Rasterise only at the scale needed for this view.
  const g=surface.getContext('2d');
  volume=cam=>{
   const key=JSON.stringify([W,H,view]);
   if(last===key){ctx.drawImage(surface,0,0,W,H);return}last=key;
   surface.width=W;surface.height=H;
   const im=g.createImageData(W,H),depth=new Float32Array(W*H).fill(-Infinity);
   const {project,c,s,t,u}=cam,pts=[];
   for(let i=0;i<v.length;i+=3)pts.push([...project(v.subarray(i,i+3)),(s*v[i]-c*v[i+1])*u+t*v[i+2]]);
   for(let i=0;i<idx.length;i+=3){
    const [x,y,h]=pts[idx[i]],[X,Y,H1]=pts[idx[i+1]],[U,V,H2]=pts[idx[i+2]],det=(X-x)*(V-y)-(U-x)*(Y-y);
    if(Math.abs(det)<.0001)continue;
    const xmax=Math.min(W,Math.ceil(Math.max(x,X,U))),ymax=Math.min(H,Math.ceil(Math.max(y,Y,V)));
    for(let r=Math.max(0,Math.floor(Math.min(y,Y,V)));r<ymax;r++)for(let a=Math.max(0,Math.floor(Math.min(x,X,U)));a<xmax;a++){
     const b=((a-x)*(V-y)-(r-y)*(U-x))/det,m=((r-y)*(X-x)-(a-x)*(Y-y))/det;
     if(b<0||m<0||b+m>1)continue;
     const k=r*W+a,z=h+b*(H1-h)+m*(H2-h);if(z<=depth[k])continue;
     depth[k]=z;im.data.set([176,112,60,255],4*k);
    }
   }
   g.putImageData(im,0,0);ctx.drawImage(surface,0,0,W,H);
  };
 }else{
  const normals=new Float32Array(v.length);
  for(let i=0;i<idx.length;i+=3){
   const a=3*idx[i],b=3*idx[i+1],c=3*idx[i+2];
   const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2],X=v[c]-v[a],Y=v[c+1]-v[a+1],Z=v[c+2]-v[a+2];
   const nx=y*Z-z*Y,ny=z*X-x*Z,nz=x*Y-y*X;for(let k=0;k<3;k++){const j=idx[i+k]*3;normals[j]+=nx;normals[j+1]+=ny;normals[j+2]+=nz}
  }
  const prog=gl.createProgram();
  for(const [type,src] of [[gl.VERTEX_SHADER,`
   attribute vec3 pos, normal; uniform vec3 center, right, up, depth; uniform vec2 pan;
   varying vec3 n;
   void main(){vec3 p=pos-center;gl_Position=vec4(vec2(dot(right,p),dot(up,p))+pan,dot(depth,p),1.); n=normalize(normal);}`],
   [gl.FRAGMENT_SHADER,`precision mediump float;varying vec3 n;
   void main(){float d=abs(dot(normalize(n),normalize(vec3(-.6,-.48,.72))));gl_FragColor=vec4(mix(vec3(.34,.16,.075),vec3(.98,.72,.38),d),1.);}`]]){
   const sh=gl.createShader(type);gl.shaderSource(sh,src);gl.compileShader(sh);gl.attachShader(prog,sh);
  }
  gl.linkProgram(prog);gl.useProgram(prog);gl.enable(gl.DEPTH_TEST);
  const indexed=gl.getExtension('OES_element_index_uint');
  for(const [name,arr] of [['pos',v],['normal',normals]]){
   const buf=indexed?arr:new Float32Array(idx.length*3);
   if(!indexed)for(let i=0;i<buf.length;i++)buf[i]=arr[3*idx[Math.floor(i/3)]+i%3];
   gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,buf,gl.STATIC_DRAW);
   const loc=gl.getAttribLocation(prog,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,3,gl.FLOAT,false,0,0);
  }
  if(indexed){gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,idx,gl.STATIC_DRAW)}
  const loc=k=>gl.getUniformLocation(prog,k);
  volume=({c,s,t,u,z,x,y,center})=>{
   const key=JSON.stringify([W,H,view]);
   if(last===key){ctx.drawImage(surface,0,0,W,H);return}last=key;
   if(surface.width!==canvas.width||surface.height!==canvas.height){surface.width=canvas.width;surface.height=canvas.height}
   gl.viewport(0,0,surface.width,surface.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
   gl.uniform3fv(loc('center'),center);gl.uniform3f(loc('right'),2*c*z/W,2*s*z/W,0);
   gl.uniform3f(loc('up'),-2*s*t*z/H,2*c*t*z/H,2*u*z/H);
   gl.uniform3f(loc('depth'),-s*u/5000,c*u/5000,-t/5000);gl.uniform2f(loc('pan'),2*x/W,-2*y/H);
   if(indexed)gl.drawElements(gl.TRIANGLES,idx.length,gl.UNSIGNED_INT,0);else gl.drawArrays(gl.TRIANGLES,0,idx.length);
   ctx.drawImage(surface,0,0,W,H);
  };
 }
 draw();
}

fetch('pinargozu.json').then(res=>res.json()).then(data=>{
 D=data;
 {
  pinInit();markBranch(-1);
  D[0]=D.z.map((h,i)=>[west+(i%cols+.5)*spanX/cols,north-(Math.floor(i/cols)+.5)*spanY/rows,h]);
  $('load').hidden=false;$('load').textContent='Hacim modeli yükleniyor…';
  loadVolume().then(()=>$('load').hidden=true).catch(()=>{on.model=false;sync();$('load').textContent='Hacim modeli açılamadı.';$('load').hidden=false});
 }
 terrain=initLand();preset('iso',true);$('msg').hidden=true;
}).catch(err=>{console.error(err);$('msg').textContent='Harita açılamadı. Sayfayı yenileyin.'});
