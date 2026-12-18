import {read,geographicFrame,adaptSurvey,loadVolume,format} from '../core/data.js';

const $=id=>document.getElementById(id);
const status=$('loading');
const C=window.Cesium;
const manifestUrl=new URL('../data/derme/manifest.json?v=9',location.href);
const url=path=>new URL(path,manifestUrl);
let viewer;
function message(text,error=false){status.textContent=text;status.hidden=false;status.classList.toggle('error',error);}
function fail(error){
  console.error(error);
  const text=error?.message||String(error);
  message(/WebGL/i.test(text)?'WebGL başlatılamadı. Bu cihazda Cesium 3B çalışmıyor. V1 bağlantısını ya da WebGL destekli bir tarayıcıyı kullanın.':'Derme V2 açılamadı: '+text,true);
  document.querySelectorAll('header button:not(#info),.surface button,.camera-tools button,#trail button,#trail input,footer button,#layers input,#layers select').forEach(el=>el.disabled=true);
}
$('info').onclick=()=>$('help').showModal();
function webglOptions(){
  // Cesium defaults to WebGL2 even on devices that expose its constructor
  // but cannot create a context. Probe the actual available context first.
  for(const kind of ['webgl2','webgl']){
    const canvas=document.createElement('canvas');
    let context=null;
    try{context=canvas.getContext(kind,{failIfMajorPerformanceCaveat:false});}catch{}
    if(context){
      context.getExtension('WEBGL_lose_context')?.loseContext();
      return {requestWebgl1:kind==='webgl',webgl:{failIfMajorPerformanceCaveat:false}};
    }
  }
  throw Error('WebGL context unavailable');
}
function number(n,d=1){return Number.isFinite(n)?format(n,d):'–';}

async function main(){
  if(!C)throw Error('CesiumJS yüklenemedi.');
  const contextOptions=webglOptions();
  const cfg=await read(manifestUrl);
  const [raw,dem,mesh,nearby,camp]=await Promise.all([
    read(url(cfg.survey.url)),read(url(cfg.terrain.gridUrl),'arrayBuffer'),
    loadVolume(cfg.survey,url),read(url(cfg.caves)),read(url(cfg.camp))
  ]);
  const data=adaptSurvey(raw,cfg.survey),frame=geographicFrame(cfg.frame);
  const g=cfg.terrain.localGrid,{cols,rows}=g;
  if(dem.byteLength!==cols*rows*2)throw Error('DEM boyutu hatalı.');
  const heights=new Int16Array(dem);
  const dx=g.width/cols,dy=g.height/rows;
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
  function sample(x,y,edge=false){
    let fx=(x-g.west)/dx-.5,fy=(g.north-y)/dy-.5;
    if(!edge&&(fx<0||fy<0||fx>cols-1||fy>rows-1))return null;
    fx=clamp(fx,0,cols-1);fy=clamp(fy,0,rows-1);
    const i=Math.min(cols-2,Math.floor(fx)),j=Math.min(rows-2,Math.floor(fy));
    const u=fx-i,v=fy-j;
    const a=heights[j*cols+i],b=heights[j*cols+i+1],c=heights[(j+1)*cols+i],d=heights[(j+1)*cols+i+1];
    if([a,b,c,d].some(h=>h===cfg.terrain.gridNoData)){
      if(!edge)return null;
      for(let r=1;r<=5;r++)for(let yy=Math.max(0,j-r);yy<=Math.min(rows-1,j+r);yy++)for(let xx=Math.max(0,i-r);xx<=Math.min(cols-1,i+r);xx++){
        const h=heights[yy*cols+xx];if(h!==cfg.terrain.gridNoData)return h;
      }
      return cfg.terrain.reliefMin;
    }
    return (a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v;
  }
  const inlet=data.stations.find(s=>s.id===cfg.survey.entranceId);
  if(!inlet)throw Error('Giriş istasyonu bulunamadı.');
  const surface=sample(inlet.point[0],inlet.point[1]);
  if(!Number.isFinite(surface))throw Error('Giriş DEM dışında.');
  const offset=cfg.survey.alignEntranceToDEM?surface-inlet.point[2]:0;
  // Keep source station coordinates and mesh untouched; apply one common display offset.
  const world=(p,shift=0)=>{const [lon,lat]=frame.toGeo(p[0],p[1]);return C.Cartesian3.fromDegrees(lon,lat,p[2]+shift);};
  const stationWorld=data.stations.map(s=>world(s.point,offset));
  $('datum').textContent='Giriş DEM: '+number(surface,2)+' m · Model kaydırması: '+number(offset,2)+' m. Düşey datum belirsiz, V1 ile aynı görsel hizalama.';
  // Geographic tiling is confined to the supplied DEM. Inset a pixel to avoid
  // inventing elevations outside the source raster near the projected corners.
  const west=g.west+dx,north=g.north-dy,east=g.west+g.width-dx,south=g.north-g.height+dy;
  const nw=frame.toGeo(west,north),ne=frame.toGeo(east,north),sw=frame.toGeo(west,south),se=frame.toGeo(east,south);
  const bbox=C.Rectangle.fromDegrees(Math.max(nw[0],sw[0]),Math.max(sw[1],se[1]),Math.min(ne[0],se[0]),Math.min(nw[1],ne[1]));
  const scheme=new C.GeographicTilingScheme({rectangle:bbox,numberOfLevelZeroTilesX:2,numberOfLevelZeroTilesY:2});
  const size=65;
  function sampleGeo(lon,lat,edge=false){return sample(...frame.toLocal(lon,lat),edge);}
  const provider=new C.CustomHeightmapTerrainProvider({
    width:size,height:size,tilingScheme:scheme,credit:new C.Credit(cfg.terrain.credit),
    callback(x,y,level){
      const rect=scheme.tileXYToRectangle(x,y,level),result=new Float32Array(size*size);
      for(let j=0;j<size;j++)for(let i=0;i<size;i++){
        const lon=C.Math.toDegrees(rect.west+(rect.east-rect.west)*i/(size-1));
        const lat=C.Math.toDegrees(rect.north-(rect.north-rect.south)*j/(size-1));
        result[j*size+i]=sampleGeo(lon,lat,true);
      }
      return result;
    }
  });
  // The standard estimate assumes worldwide coverage. Use the true local
  // root size and stop refinement once the source's 25 m grid is oversampled.
  const rootError=Math.max(g.width,g.height)/(2*(size-1));
  provider.getLevelMaximumGeometricError=level=>level>=6?0:rootError/2**level;
  viewer=new C.Viewer('map',{
    terrainProvider:provider,contextOptions,showRenderLoopErrors:false,baseLayer:false,baseLayerPicker:false,animation:false,timeline:false,
    geocoder:false,homeButton:false,sceneModePicker:false,navigationHelpButton:false,
    fullscreenButton:false,selectionIndicator:false,infoBox:false,skyBox:false,
    skyAtmosphere:false,requestRenderMode:true,maximumRenderTimeChange:Infinity
  });
  const scene=viewer.scene,globe=scene.globe,camera=viewer.camera;
  scene.backgroundColor=C.Color.fromCssColorString('#dce5e9');
  scene.fog.enabled=false;globe.showGroundAtmosphere=false;globe.enableLighting=false;
  globe.cartographicLimitRectangle=bbox;globe.depthTestAgainstTerrain=true;globe.maximumScreenSpaceError=2;
  globe.baseColor=C.Color.fromCssColorString('#b5c4b5');
  globe.undergroundColor=C.Color.TRANSPARENT;
  scene.screenSpaceCameraController.enableCollisionDetection=false;
  scene.screenSpaceCameraController.minimumZoomDistance=1;
  scene.screenSpaceCameraController.maximumZoomDistance=18000;
  const render=()=>scene.requestRender();
  const image=cfg.imagery.providers[cfg.imagery.provider];
  const satellite=viewer.imageryLayers.addImageryProvider(new C.UrlTemplateImageryProvider({
    url:image.url,minimumLevel:0,maximumLevel:image.maxZoom,rectangle:bbox,credit:new C.Credit(image.attribution)
  }));
  // Generate a georeferenced shaded relief image from the same DEM, available
  // without the satellite service. The ramp matches the original viewer.
  const palette=[[161,105,40],[189,146,90],[214,189,141],[237,234,194],[181,200,184],[121,167,172],[40,135,161]];
  const canvas=document.createElement('canvas');canvas.width=560;canvas.height=590;
  const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(canvas.width,canvas.height);
  for(let j=0;j<canvas.height;j++)for(let i=0;i<canvas.width;i++){
    const lon=C.Math.toDegrees(bbox.west+(bbox.east-bbox.west)*(i+.5)/canvas.width);
    const lat=C.Math.toDegrees(bbox.north-(bbox.north-bbox.south)*(j+.5)/canvas.height);
    const [x,y]=frame.toLocal(lon,lat),z=sample(x,y,true);
    const gx=(sample(x+dx,y,true)-sample(x-dx,y,true))/(2*dx);
    const gy=(sample(x,y+dy,true)-sample(x,y-dy,true))/(2*dy);
    const light=clamp((-.55*-gx+.47*-gy+.69)/Math.hypot(gx,gy,1),0,1);
    const level=clamp((z-cfg.terrain.reliefMin)/cfg.terrain.reliefRange,0,1)*6;
    const k=Math.min(5,Math.floor(level)),t=level-k,index=4*(j*canvas.width+i);
    for(let c=0;c<3;c++)pixels.data[index+c]=clamp((palette[k][c]*(1-t)+palette[k+1][c]*t)*(.66+.42*light),0,255);
    pixels.data[index+3]=255;
  }
  ctx.putImageData(pixels,0,0);
  const reliefProvider=await C.SingleTileImageryProvider.fromUrl(canvas.toDataURL('image/png'),{rectangle:bbox,credit:new C.Credit(cfg.terrain.credit)});
  const relief=viewer.imageryLayers.addImageryProvider(reliefProvider,0);
  let surfaceMode='satellite';
  function setSurface(mode){
    surfaceMode=mode;satellite.show=mode==='satellite';relief.show=true;
    for(const n of ['satellite','relief'])$(n).setAttribute('aria-pressed',String(n===mode));
    render();
  }
  $('satellite').onclick=()=>setSurface('satellite');$('relief').onclick=()=>setSurface('relief');
  satellite.imageryProvider.errorEvent.addEventListener(()=>{if(surfaceMode==='satellite')message('Bazı uydu karoları yüklenemedi; DEM rölyefi alt katmanda duruyor.');});
  // Import the actual triangulated LRUD model, not a tube approximation.
  const [vertices,indices]=mesh,count=vertices.length/3;
  const positions=new Float64Array(vertices.length);
  for(let i=0;i<vertices.length;i+=3){
    const p=world([vertices[i],vertices[i+1],vertices[i+2]],offset);
    positions[i]=p.x;positions[i+1]=p.y;positions[i+2]=p.z;
  }
  if(!indices.length||indices.some(i=>i>=count))throw Error('Model üçgen indisleri hatalı.');
  const geom=C.GeometryPipeline.computeNormal(new C.Geometry({
    attributes:{position:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.DOUBLE,componentsPerAttribute:3,values:positions})},
    indices,primitiveType:C.PrimitiveType.TRIANGLES,boundingSphere:C.BoundingSphere.fromVertices(positions)
  }));
  const model=scene.primitives.add(new C.Primitive({
    geometryInstances:new C.GeometryInstance({geometry:geom,attributes:{color:C.ColorGeometryInstanceAttribute.fromColor(C.Color.fromCssColorString('#f2b984'))}}),
    appearance:new C.PerInstanceColorAppearance({closed:false,translucent:false,faceForward:true}),
    asynchronous:false,allowPicking:false,releaseGeometryInstances:true
  }));
  const routes=data.parts.map(part=>{
    const ids=[part.edges[0][0],...part.edges.map(e=>e[1])];
    const points=ids.map(i=>data.stations[i].point);
    const distances=[0];
    for(let i=1;i<points.length;i++)distances.push(distances[i-1]+Math.hypot(...points[i].map((v,k)=>v-points[i-1][k])));
    return {part,ids,points,distances,length:distances.at(-1)};
  });
  const lineEntities=data.parts.map(part=>viewer.entities.add({polyline:{
    positions:[part.edges[0][0],...part.edges.map(e=>e[1])].map(i=>stationWorld[i]),
    arcType:C.ArcType.NONE,width:3,material:C.Color.fromCssColorString(part.color).brighten(.3,new C.Color())
  }}));
  const stationEntities=data.stations.map((s,i)=>viewer.entities.add({
    id:'station:'+i,position:stationWorld[i],point:{pixelSize:6,color:C.Color.WHITE,outlineColor:C.Color.fromCssColorString('#204867'),outlineWidth:1.5}
  }));
  const marker=(name,position,color,id)=>viewer.entities.add({
    id,name,position,point:{pixelSize:12,color,outlineColor:C.Color.WHITE,outlineWidth:2},
    label:{text:name,font:'600 13px Arial',fillColor:C.Color.fromCssColorString('#203c52'),showBackground:true,backgroundColor:C.Color.WHITE.withAlpha(.93),
      pixelOffset:new C.Cartesian2(0,-17),verticalOrigin:C.VerticalOrigin.BOTTOM,disableDepthTestDistance:Number.POSITIVE_INFINITY,
      translucencyByDistance:new C.NearFarScalar(1500,1,10500,.15)}
  });
  const entry=marker('Derme-2',world(inlet.point,offset+1),C.Color.fromCssColorString('#d2392c'),'entrance-marker');
  const fromGeo=(feature,i,type)=>{
    const [lon,lat]=feature.geometry.coordinates,z=sampleGeo(lon,lat);
    if(!Number.isFinite(z))return null;
    return marker(feature.properties.name,C.Cartesian3.fromDegrees(lon,lat,z+1.2),C.Color.fromCssColorString(type==='camp'?'#268e47':'#171c21'),type+':'+i);
  };
  const caveMarkers=nearby.features.filter(f=>f.geometry.type==='Point').map((f,i)=>fromGeo(f,i,'cave')).filter(Boolean);
  const campMarkers=camp.features.filter(f=>f.geometry.type==='Point').map((f,i)=>fromGeo(f,i,'camp')).filter(Boolean);
  const trailMarker=viewer.entities.add({position:stationWorld[0],point:{pixelSize:11,color:C.Color.CYAN,outlineColor:C.Color.fromCssColorString('#173b58'),outlineWidth:2,disableDepthTestDistance:Number.POSITIVE_INFINITY}});
  const coverLine=viewer.entities.add({show:false,polyline:{positions:[stationWorld[0],stationWorld[0]],arcType:C.ArcType.NONE,width:2,material:C.Color.CYAN}});
  let viewMode='area',routeIndex=0,selectedStation=null,progress=0,profileMetrics=null;
  for(const [i,r] of routes.entries())$('branch').append(new Option(r.part.name,i));
  function applyLayers(){
    globe.show=$('terrain').checked;
    globe.translucency.enabled=$('xray').checked;
    const alpha=$('xray').checked?Number($('opacity').value)/100:1;
    globe.translucency.frontFaceAlpha=alpha;globe.translucency.backFaceAlpha=alpha;
    $('opacity-value').textContent=Math.round(alpha*100)+'%';$('opacity').disabled=!$('xray').checked;
    model.show=$('volume').checked;lineEntities.forEach(e=>e.show=$('line').checked);
    stationEntities.forEach(e=>e.show=$('stations').checked);
    caveMarkers.forEach(e=>e.show=$('places').checked);campMarkers.forEach(e=>e.show=$('camp').checked);
    // In normal opaque mode show only physically visible geometry; retain the
    // entrance symbol. The route cursor is hidden when its cave layers are off.
    trailMarker.show=$('line').checked||$('volume').checked||$('stations').checked;
    if(!$('stations').checked)selectStation(null);
    render();
  }
  for(const id of ['terrain','xray','volume','line','stations','places','camp'])$(id).onchange=applyLayers;
  $('opacity').oninput=applyLayers;
  function selectStation(index){
    selectedStation=index;$('station-card').hidden=index===null;coverLine.show=false;
    if(index===null){render();return;}
    const s=data.stations[index],z=sample(s.point[0],s.point[1]),aligned=s.point[2]+offset;
    $('station-name').textContent='İstasyon '+s.id;
    const values=[['Ham ölçüm kotu',s.point[2]],['Hizalanmış kot',aligned],['Yüzey kotu',z],['Düşey örtü farkı',z===null?null:z-aligned]];
    const detail=$('station-details');detail.replaceChildren();
    for(const [key,val] of values){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=key;dd.textContent=Number.isFinite(val)?number(val,2)+' m':'–';detail.append(dt,dd);}
    if(Number.isFinite(z)){coverLine.polyline.positions=[stationWorld[index],world([s.point[0],s.point[1],z])];coverLine.show=true;}
    render();
  }
  $('close-station').onclick=()=>selectStation(null);
  function at(distance){
    const r=routes[routeIndex],d=clamp(distance,0,r.length);
    let i=r.distances.findIndex(v=>v>=d);i=Math.max(1,i<0?r.distances.length-1:i);
    const t=(d-r.distances[i-1])/(r.distances[i]-r.distances[i-1]||1);
    const p=r.points[i-1].map((v,k)=>v+(r.points[i][k]-v)*t);
    return {p,index:r.ids[t<.5?i-1:i],a:r.points[i-1],b:r.points[i]};
  }
  function look(target,heading,pitch,range){
    camera.lookAt(target,new C.HeadingPitchRange(C.Math.toRadians(heading),C.Math.toRadians(pitch),range));
    camera.lookAtTransform(C.Matrix4.IDENTITY);render();
  }
  function underground(current){
    const pos=world(current.p,offset),a=world(current.a,offset),b=world(current.b,offset);
    const dir=C.Cartesian3.normalize(C.Cartesian3.subtract(b,a,new C.Cartesian3()),new C.Cartesian3());
    let up=C.Ellipsoid.WGS84.geodeticSurfaceNormal(pos,new C.Cartesian3());
    if(Math.abs(C.Cartesian3.dot(dir,up))>.98)up=C.Cartesian3.normalize(C.Cartesian3.cross(dir,C.Cartesian3.UNIT_X,new C.Cartesian3()),new C.Cartesian3());
    camera.setView({destination:pos,orientation:{direction:dir,up}});
    render();
  }
  function setView(mode){
    viewMode=mode;for(const b of document.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view===mode));
    if(mode==='area'){
      const [x,y]=cfg.views.area.target;look(world([x,y,sample(x,y,true)]),0,-54,7000);
    }else if(mode==='top'){
      look(world([inlet.point[0],inlet.point[1],surface]),0,-89.9,600);
    }else if(mode==='underground'){
      $('xray').checked=true;$('opacity').value=12;applyLayers();underground(at(progress));
    }else{
      const r=routes[routeIndex],center=r.points.reduce((acc,p)=>acc.map((v,k)=>v+p[k]/r.points.length),[0,0,0]);
      const range=Math.max(110,Math.max(...r.points.map(p=>Math.hypot(...p.map((v,k)=>v-center[k]))))*3.1);
      look(world(center,offset),270,-24,range);
    }
  }
  for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>setView(b.dataset.view);
  function navigate(d,focus=true){
    progress=clamp(d,0,routes[routeIndex].length);
    const s=at(progress),z=sample(s.p[0],s.p[1]),h=s.p[2]+offset;
    $('progress').value=progress;trailMarker.position=world(s.p,offset);
    $('trail-value').textContent=data.stations[s.index].id+' · '+number(progress)+' m · kot '+number(h)+' m'+(z===null?'':' · örtü '+number(z-h)+' m');
    if(focus){if(viewMode==='underground')underground(s);else{viewMode='cave';for(const b of document.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view==='cave'));look(world(s.p,offset),C.Math.toDegrees(camera.heading),-24,115);}}
    if(!$('profile').hidden)drawProfile();render();
  }
  function setRoute(i){
    routeIndex=i;const r=routes[i];$('progress').max=r.length;$('branch').value=i;
    $('entrance').textContent=i===0?'Giriş':'Başlangıç';$('bottom').textContent=i===0?'Dip':'Kol sonu';
    navigate(0,false);if(viewMode==='underground')underground(at(0));else if(viewMode!=='area')setView('cave');
  }
  $('branch').onchange=()=>setRoute(Number($('branch').value));
  $('progress').oninput=()=>navigate(Number($('progress').value));$('entrance').onclick=()=>navigate(0);$('bottom').onclick=()=>navigate(routes[routeIndex].length);
  const controls=new C.ScreenSpaceEventHandler(scene.canvas);
  controls.setInputAction(e=>{
    const hit=scene.pick(e.position),id=hit?.id?.id;
    if(typeof id!=='string')return;
    if(id==='entrance-marker'){setRoute(0);setView('cave');return;}
    if(id.startsWith('station:'))selectStation(Number(id.split(':')[1]));
  },C.ScreenSpaceEventType.LEFT_CLICK);
  function drawProfile(){
    const r=routes[routeIndex],can=$('profile-canvas'),w=can.clientWidth,h=can.clientHeight;
    if(!w||!h)return;
    const dpr=Math.min(2,window.devicePixelRatio||1);can.width=w*dpr;can.height=h*dpr;
    const c=can.getContext('2d');c.scale(dpr,dpr);
    const n=Math.max(2,Math.ceil(r.length/2)+1),pts=Array.from({length:n},(_,i)=>{const d=r.length*i/(n-1),p=at(d).p;return [d,p[2]+offset,sample(p[0],p[1])];});
    const elev=pts.flatMap(p=>[p[1],p[2]]).filter(Number.isFinite),lo=Math.floor((Math.min(...elev)-5)/10)*10,hi=Math.ceil((Math.max(...elev)+5)/10)*10;
    const left=44,right=w-12,top=10,bottom=h-25;
    const px=d=>left+(right-left)*d/(r.length||1),py=z=>bottom-(bottom-top)*(z-lo)/(hi-lo||1);
    profileMetrics={left,right,length:r.length};
    c.font='10px Arial';c.textAlign='right';c.fillStyle='#5a7182';
    for(let k=0;k<=4;k++){const z=lo+(hi-lo)*k/4,y=py(z);c.strokeStyle='#dfe6eb';c.beginPath();c.moveTo(left,y);c.lineTo(right,y);c.stroke();c.fillText(String(Math.round(z)),left-5,y+3);}
    c.textAlign='center';[0,.25,.5,.75,1].forEach(t=>c.fillText(number(r.length*t,0),px(r.length*t),h-8));
    function plot(axis,color){c.strokeStyle=color;c.lineWidth=2;c.beginPath();let live=false;for(const p of pts){if(!Number.isFinite(p[axis])){live=false;continue;}if(live)c.lineTo(px(p[0]),py(p[axis]));else c.moveTo(px(p[0]),py(p[axis]));live=true;}c.stroke();}
    plot(2,'#4b8552');plot(1,'#245d84');
    c.strokeStyle='#0097aa';c.setLineDash([4,3]);c.beginPath();c.moveTo(px(progress),top);c.lineTo(px(progress),bottom);c.stroke();c.setLineDash([]);
  }
  function setProfile(open){$('profile').hidden=!open;$('profile-toggle').setAttribute('aria-pressed',String(open));if(open)drawProfile();}
  $('profile-toggle').onclick=()=>setProfile($('profile').hidden);$('close-profile').onclick=()=>setProfile(false);
  $('profile-canvas').onclick=e=>{if(!profileMetrics)return;const x=e.clientX-e.currentTarget.getBoundingClientRect().left,m=profileMetrics;navigate((x-m.left)/(m.right-m.left)*m.length);selectStation(at(progress).index);};
  $('profile-canvas').onpointermove=e=>{if(!profileMetrics||e.pointerType==='touch')return;const x=e.clientX-e.currentTarget.getBoundingClientRect().left,m=profileMetrics,p=at((x-m.left)/(m.right-m.left)*m.length).p,z=sample(p[0],p[1]),h=p[2]+offset;$('profile-note').textContent='DEM '+number(z,2)+' m · kot '+number(h,2)+' m · örtü '+number(z===null?null:z-h,2)+' m';};
  $('profile-canvas').onpointerleave=()=>{$('profile-note').textContent='Yeşil: DEM · Mavi: ölçüm hattı';};
  new ResizeObserver(()=>{if(!$('profile').hidden)drawProfile();}).observe($('profile'));
  $('north').onclick=()=>{if(viewMode==='underground'){setView('top');return;}const p=viewMode==='area'?cfg.views.area.target:[inlet.point[0],inlet.point[1],surface];look(world([p[0],p[1],sample(p[0],p[1],true)]),0,-55,viewMode==='area'?7000:400);};
  $('plus').onclick=()=>{camera.zoomIn(Math.max(2,Math.abs(camera.positionCartographic.height-surface)*.2));render();};
  $('minus').onclick=()=>{camera.zoomOut(Math.max(2,Math.abs(camera.positionCartographic.height-surface)*.25));render();};
  $('reset').onclick=()=>setView(viewMode);
  $('fullscreen').onclick=()=>{const p=document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.();p?.catch(()=>message('Tam ekran açılamadı.'));};
  $('toggle-layers').onclick=()=>{const open=$('layers').hidden;$('layers').hidden=!open;$('toggle-layers').setAttribute('aria-expanded',String(open));document.body.classList.toggle('layers-open',open);};
  $('info').onclick=()=>$('help').showModal();
  scene.renderError.addEventListener((_,error)=>fail(error));
  setRoute(0);setSurface('satellite');applyLayers();setView('area');status.hidden=true;
  document.body.dataset.ready='true';document.body.dataset.vertices=String(count);
  document.body.dataset.stations=String(data.stations.length);
  document.body.dataset.terrainHeight=surface.toFixed(2);
  document.body.dataset.offset=offset.toFixed(2);
  render();
}
main().catch(fail);
