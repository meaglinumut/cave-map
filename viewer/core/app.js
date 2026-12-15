import * as T from 'three';
import {read, geographicFrame, adaptSurvey, format} from './data.js';
import {buildScene} from './scene.js';
import {elevationModel, createTerrain} from './terrain.js';
import {layerControls} from './layers.js';
import {createTrail} from './trail.js';
import {profileOverlay} from './profile.js';
import {renderIcons} from '../ui/icons.js';

const get=id=>document.getElementById(id);
const viewport=get('viewport'), status=get('status');
const manifestUrl=new URL(document.body.dataset.manifest,location.href);
const datumWarnings=[];
const report=message=>{datumWarnings.push(message);status.textContent=message;status.hidden=false;};

async function main(){
  renderIcons();get('info').onclick=()=>get('help').showModal();
  const config=await read(manifestUrl), url=path=>new URL(path,manifestUrl);
  document.title=`${config.title} · BÜMAK`; get('subtitle').textContent=config.subtitle;
  const data=adaptSurvey(await read(url(config.survey.url)));
  const frame=geographicFrame(config.frame), datum=config.survey.entranceElevation;
  const elevation=await elevationModel(config.terrain,data,manifestUrl,report);
  let queued=0, dead=false, ready=false;
  function invalidate(){if(ready&&!queued&&!dead)queued=requestAnimationFrame(draw);}
  const viewer=buildScene(viewport,config,data,invalidate);
  const controls=layerControls(get,invalidate,config);
  const terrain=createTerrain({scene:viewer.scene,renderer:viewer.renderer,model:elevation,frame,config:config.terrain,imagery:config.imagery,datum,base:manifestUrl,invalidate,report});
  viewport.dataset.anisotropy=terrain.anisotropy;viewport.dataset.gpuMaxAnisotropy=terrain.maxAnisotropy;
  const profile=profileOverlay(viewport,datum,data,elevation,viewer.world);
  const profileStatus=document.createElement('div');profileStatus.id='profile-status';profileStatus.hidden=true;document.body.append(profileStatus);
  const geodata=[];
  const note=get('data-note');
  note.textContent=config.frame.vertical;
  if(elevation.outer)note.textContent+=` · Geniş alan: ${elevation.outer.vertical}.`;
  if(elevation.outer?.verticalBasis)note.textContent+=` ${elevation.outer.verticalBasis}`;
  if(elevation.outer?.overlap)note.textContent+=` · Merkez/çevre örtüşmesi RMSE ${format(elevation.outer.overlap.rmse,2)} m.`;
  const frameError=Math.max(...data.stations.map(s=>{
    const [x,y]=frame.toLocal(s.lon,s.lat);
    return Math.hypot(x-s.point[0],y-s.point[1]);
  }));
  note.textContent+=` · İstasyon koordinat uyumu: en büyük fark ${format(frameError,2)} m.`;
  if(!datumWarnings.length)status.hidden=true;

  function credit(label,href){
    const element=href?document.createElement('a'):document.createElement('span');
    if(href){element.href=href;element.target='_blank';element.rel='noopener';}
    element.textContent=label;get('credits').append(element);
    return element;
  }
  const imageCredit=terrain.provider?credit(terrain.provider.attribution,terrain.provider.creditUrl):null;
  const originalCredit=config.imagery.original?credit(` · ${config.imagery.original.attribution}`):null;
  if(config.imagery.local?.attribution)credit(` · ${config.imagery.local.attribution}`);
  if(elevation.outer){
    credit(elevation.outer.product==='alos'?' · ALOS AW3D30':' · Copernicus DEM',elevation.outer.source).title=elevation.outer.attribution;
    get('dem-credit').textContent=elevation.outer.attribution;
  }
  const osmCredit=config.context?credit(' · © OpenStreetMap contributors','https://www.openstreetmap.org/copyright'):null;

  function labelAt(point,name,group,title){
    const xy=frame.toLocal(point[0],point[1]),z=elevation.sample(...xy);
    if(z===null)return null;
    const element=document.createElement('div');element.className='world-label';element.textContent=name;
    if(group.type==='caves')element.classList.add('cave-spot');
    if(title)element.title=title;viewport.append(element);
    group.labels.push({element,point:viewer.world([...xy,z+4]),priority:group.type==='route'?0:title?1:2});
    return viewer.world([...xy,z+2]);
  }
  function lineAt(points,group,color){
    const segments=[];
    for(let i=1;i<points.length;i++){
      const a=frame.toLocal(...points[i-1].slice(0,2)),b=frame.toLocal(...points[i].slice(0,2));
      const n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/7));let previous=null;
      for(let j=0;j<=n;j++){
        const x=a[0]+(b[0]-a[0])*j/n,y=a[1]+(b[1]-a[1])*j/n,z=elevation.sample(x,y);
        const current=z===null?null:viewer.world([x,y,z+1.3]);
        if(current&&previous)segments.push(previous,current);
        previous=current;
      }
    }
    if(segments.length)group.object.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(segments),new T.LineBasicMaterial({color})));
  }
  function addGeo(collection,type){
    const group={object:new T.Group(),labels:[],type};geodata.push(group);viewer.scene.add(group.object);
    const pins=[];
    for(const {geometry,properties} of collection.features){
      const {type:shape,coordinates}=geometry;
      if(type==='context'&&(shape==='Polygon'||shape==='MultiPolygon'))continue;
      if(type==='lakes'&&shape!=='Polygon'&&shape!=='MultiPolygon')continue;
      if(shape==='LineString')lineAt(coordinates,group,type==='route'?0xffc557:0xb2cbce);
      if(shape==='Point'){
        const point=labelAt(coordinates,`${properties.symbol==='tent'?'⛺ ':''}${properties.name}`,group);
        if(type==='caves'&&point)pins.push(point);
      }
      if(shape==='Polygon'||shape==='MultiPolygon'){
        const polygons=shape==='Polygon'?[coordinates]:coordinates;
        for(const rings of polygons)for(const ring of rings)lineAt(ring,group,0x7ce7ff);
        if(properties.label)labelAt(properties.label,properties.name,group,`${properties.osmType} ${properties.osmId} · ${properties.dataDate}`);
      }
    }
    if(pins.length){
      const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;
      const ink=canvas.getContext('2d');ink.beginPath();ink.arc(16,16,11,0,2*Math.PI);ink.fillStyle='#59466e';ink.fill();ink.strokeStyle='#fff';ink.lineWidth=4;ink.stroke();
      const icon=new T.CanvasTexture(canvas);icon.colorSpace=T.SRGBColorSpace;
      const material=new T.PointsMaterial({map:icon,size:13,sizeAttenuation:false,transparent:true,alphaTest:.25,depthWrite:false});
      group.object.add(new T.Points(new T.BufferGeometry().setFromPoints(pins),material));
      viewport.dataset.cavePoints=pins.length;
    }
    invalidate();
  }
  if(config.route)read(url(config.route)).then(collection=>addGeo(collection,'route')).catch(e=>report(`Kamp yolu açılamadı · ${e.message}`));
  if(config.context)read(url(config.context)).then(collection=>{addGeo(collection,'context');addGeo(collection,'lakes');}).catch(e=>report(`Çevre verisi açılamadı · ${e.message}`));
  if(config.caves)read(url(config.caves)).then(collection=>addGeo(collection,'caves')).catch(e=>report(`Bolkar mağara noktaları açılamadı · ${e.message}`));
  if(config.survey.mesh)read(url(config.survey.mesh),'arrayBuffer').then(bytes=>viewer.loadMesh(bytes,config.survey.meshVertices)).catch(e=>report(`Hacim modeli açılamadı · ${e.message}`));

  const inlet=data.stations.find(s=>s.id===config.survey.entranceId);
  const inletLabel=document.createElement('div');inletLabel.className='world-label entrance';inletLabel.textContent='Giriş';viewport.append(inletLabel);
  if(inlet)get('subtitle').textContent=`${format(inlet.lat,6)}° K · ${format(inlet.lon,6)}° D`;
  let selected=null,tapFocus=null,hover=-1,trailPosition=null,activeCamera=null;
  function availableStation(){return controls.state.model||controls.state.centerline||controls.state.mainline||controls.state.stations;}
  function hit(event){
    if(!activeCamera||!availableStation())return -1;
    const bounds=viewport.getBoundingClientRect();
    return viewer.nearest(event.clientX-bounds.left,event.clientY-bounds.top,activeCamera);
  }
  function select(index,touch=false){
    selected=data.stations[index]??null;get('station').hidden=!selected;
    tapFocus=touch?selected:null;
    if(selected){
      get('station-title').textContent=`İstasyon ${selected.id}`;
      const z=elevation.sample(...selected.point.slice(0,2));
      const rows=[['Ölçüm kotu',selected.point[2]],['Yüzey kotu (DEM)',z],['Düşey fark',z===null?null:z-selected.point[2]]];
      const info=get('station-info');info.replaceChildren();
      for(const [name,value] of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=name;dd.textContent=value===null?'—':`${format(value,2)} m`;info.append(dt,dd);}
    }
    invalidate();
  }
  const azimuth=get('azimuth'), azimuthValue=get('azimuth-value');
  const profiles=[config.views.profile,...(config.profilePresets??[])], profileBranch=get('profile-branch');
  let currentProfile=profiles[0];
  get('profile-preset').textContent=currentProfile.label;
  if(profiles.length>1){
    profileBranch.hidden=false;
    profiles.forEach((item,index)=>{const option=document.createElement('option');option.value=index;option.textContent=item.name??item.label;profileBranch.append(option);});
    profileBranch.onchange=()=>{currentProfile=profiles[Number(profileBranch.value)];get('profile-preset').textContent=currentProfile.label;setView('profile');};
  }
  const viewButtons=[...document.querySelectorAll('[data-view]')];
  function setView(name){
    viewButtons.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.view===name)));
    get('profile').hidden=name!=='profile';
    hover=-1;
    viewer.preset(name,true,name==='profile'?currentProfile:undefined);
  }
  for(const button of viewButtons)button.onclick=()=>setView(button.dataset.view);
  azimuth.oninput=()=>viewer.move({...viewer.view,azimuth:Number(azimuth.value)},false);
  get('profile-preset').onclick=()=>viewer.move({...viewer.view,azimuth:currentProfile.azimuth},true);
  get('close-station').onclick=()=>select(-1);

  try{
    const trail=createTrail(data,config.survey), slider=get('progress');
    slider.max=trail.length;
    function update(distance,animate){
      const current=trail.at(distance);slider.value=current.distance;
      get('trail-value').textContent=`İst. ${current.station.id} · ${format(current.point[2],1)} m · ${format(current.distance,1)} m`;
      trailPosition=current.point;
      if(animate!==null)viewer.follow(current.point,animate);
      invalidate();
    }
    slider.oninput=()=>update(Number(slider.value),false);
    get('entrance').onclick=()=>update(0,true);
    get('bottom').onclick=()=>update(trail.length,true);
    update(0,null);
  }catch(error){get('trail').hidden=true;report(error.message);}

  get('plus').onclick=()=>viewer.zoom(.76);get('minus').onclick=()=>viewer.zoom(1.31);
  get('reset').onclick=()=>setView(viewer.mode);get('north').onclick=()=>viewer.move({...viewer.view,azimuth:0},true);
  get('fullscreen').onclick=()=>{
    const request=document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.();
    request?.catch(()=>report('Tam ekran açılmadı.'));
  };
  const pointers=new Map();let moved=false;
  viewport.oncontextmenu=event=>event.preventDefault();
  viewport.onwheel=event=>{event.preventDefault();viewer.zoom(Math.exp(Math.max(-160,Math.min(160,event.deltaY))*.002));};
  viewport.onpointerdown=event=>{viewport.focus({preventScroll:true});viewport.setPointerCapture(event.pointerId);viewer.stop();pointers.set(event.pointerId,event);moved=pointers.size>1;};
  viewport.onpointermove=event=>{
    const previous=pointers.get(event.pointerId);
    if(!previous){
      if(viewer.mode==='profile'&&event.pointerType==='mouse'){
        const index=hit(event);if(index!==hover){hover=index;invalidate();}
      }
      return;
    }
    const dx=event.clientX-previous.clientX,dy=event.clientY-previous.clientY;
    if(!moved&&Math.hypot(dx,dy)<3)return;
    moved=true;pointers.set(event.pointerId,event);
    if(pointers.size===2){
      const other=[...pointers.values()].find(p=>p.pointerId!==event.pointerId);
      const gap=p=>Math.hypot(p.clientX-other.clientX,p.clientY-other.clientY);
      viewer.zoom(Math.max(1,gap(previous))/Math.max(1,gap(event)));viewer.pan(dx/2,dy/2);
    }else if(viewer.mode==='profile'||event.buttons===2||event.shiftKey)viewer.pan(dx,dy);
    else viewer.orbit(dx,dy);
  };
  viewport.onpointerup=event=>{if(pointers.delete(event.pointerId)&&!moved&&event.button===0)select(hit(event),event.pointerType!=='mouse');};
  viewport.onpointerleave=()=>{if(hover!==-1){hover=-1;invalidate();}};
  viewport.onpointercancel=event=>pointers.delete(event.pointerId);
  viewport.ondblclick=()=>viewer.zoom(.69);
  viewport.onkeydown=event=>{
    const directions={ArrowUp:[0,18],ArrowDown:[0,-18],ArrowLeft:[18,0],ArrowRight:[-18,0]};
    if(event.key in directions){event.preventDefault();const step=directions[event.key];if(viewer.mode==='profile'||event.shiftKey)viewer.pan(...step);else viewer.orbit(...step);}
    if(['+','=','-'].includes(event.key)){event.preventDefault();viewer.zoom(event.key==='-'?1.22:.82);}
    if(event.key==='Escape'){controls.panelOpen(false);select(-1);}
  };

  function draw(){
    queued=0;if(!viewer.width||!viewer.height)return;
    const state=controls.state, mode=viewer.mode, cam=viewer.camera(state.terrain&&state.opacity>0?elevation.sample:null);
    activeCamera=cam;
    const stats=terrain.update(cam,viewer.width,viewer.height,state,mode);
    viewport.dataset.imageryZoom=stats.finest;viewport.dataset.imageryTiles=stats.shown;
    viewport.dataset.originalImageryTiles=stats.originalTiles;
    viewport.dataset.cameraElevation=viewer.view.elevation.toFixed(1);
    if(!datumWarnings.length){
      const tileError=state.satellite&&!state.relief&&stats.selected>0&&stats.shown===0&&!stats.originalTiles&&(stats.unavailable||!terrain.enabled);
      if(tileError)status.textContent='Uydu karoları alınamadı. Rölyef görünümü kullanılabilir.';
      status.hidden=!tileError;
    }
    if(imageCredit)imageCredit.hidden=!state.satellite||state.relief||!state.terrain||mode==='profile';
    if(originalCredit)originalCredit.hidden=!state.satellite||state.relief||!state.terrain||mode==='profile'||!stats.originalTiles;
    if(osmCredit)osmCredit.hidden=!state.context&&!state.lakes;
    if(mode==='profile'){
      const az=(Math.round(viewer.view.azimuth)+360)%360;
      azimuth.value=az;azimuthValue.textContent=`${az}°`;
    }
    const focus=availableStation()?(data.stations[hover]??tapFocus):null;
    profile(mode==='profile',cam,viewer.width,viewer.height,Number(azimuth.value),focus);
    profileStatus.hidden=mode!=='profile';
    get('north').hidden=mode==='profile';
    if(mode==='profile'){
      const surface=focus?elevation.sample(...focus.point.slice(0,2)):null;
      profileStatus.textContent=focus&&surface!==null?`İstasyon ${focus.id} · Kot ${format(focus.point[2],2)} m · Yüzey ${format(surface,2)} m · Fark ${format(surface-focus.point[2],2)} m`:`${format(Number(azimuth.value))}° · Yatay izdüşüm (m) · Kot (m) · 1:1`;
    }
    viewer.select(availableStation()?selected?.point:null);
    const labels=[];
    const inletPos=inlet&&state.entrance?viewer.project(viewer.world(inlet.point),cam):null;
    inletLabel.hidden=!inletPos?.inside;
    if(!inletLabel.hidden)labels.push({element:inletLabel,pos:{x:inletPos.x+27,y:inletPos.y-5},priority:-1});
    for(const group of geodata){
      group.object.visible=state[group.type]&&(state.terrain||group.type==='caves')&&mode!=='profile';
      for(const label of group.labels){
        const pos=viewer.project(label.point,cam);
        label.element.hidden=!group.object.visible||!pos.inside;
        if(!label.element.hidden)labels.push({...label,pos});
      }
    }
    if(labels.length){
      const bounds=viewport.getBoundingClientRect();
      const occupied=['trail','profile','tools','north','layers','station'].filter(id=>!get(id).hidden).map(id=>{
        const r=get(id).getBoundingClientRect();return {left:r.left-bounds.left,right:r.right-bounds.left,top:r.top-bounds.top,bottom:r.bottom-bounds.top};
      });
      const overlap=(a,b)=>a.left<b.right+4&&a.right>b.left-4&&a.top<b.bottom+4&&a.bottom>b.top-4;
      for(const {element,pos,priority} of labels.sort((a,b)=>a.priority-b.priority)){
        const w=element.offsetWidth,h=element.offsetHeight;
        const candidates=[[0,0],[0,-24],[-w*.55,-12],[w*.55,-12],[0,-48]];
        let placed=false;
        for(const [dx,dy] of candidates){
          const x=pos.x+dx,y=pos.y+dy,rect={left:x-w/2,right:x+w/2,top:y-h,bottom:y};
          if(rect.left<4||rect.right>viewer.width-4||rect.top<3||rect.bottom>viewer.height||occupied.some(other=>overlap(rect,other)))continue;
          element.style.left=`${x}px`;element.style.top=`${y}px`;occupied.push(rect);placed=true;break;
        }
        element.hidden=!placed;
      }
    }
    get('needle').style.transform=`rotate(${-viewer.view.azimuth-(mode==='profile'?180:0)}deg)`;
    const distance=cam.position.distanceTo(viewer.view.target);
    const perPixel=cam.isOrthographicCamera?(cam.right-cam.left)/viewer.width:2*distance*Math.tan(cam.fov*Math.PI/360)/viewer.height;
    const unit=10**Math.floor(Math.log10(perPixel*95));
    const bar=([5,2,1].find(v=>v*unit<=perPixel*95)??1)*unit;
    get('scale').style.width=`${bar/perPixel}px`;get('scale').firstElementChild.textContent=`${format(bar)} m`;
    viewer.render(cam,state,trailPosition,elevation);
  }
  window.addEventListener('pagehide',event=>{
    if(event.persisted)return;
    dead=true;cancelAnimationFrame(queued);terrain.dispose();viewer.dispose();
  },{once:true});
  ready=true;
  invalidate();
}

main().catch(error=>{console.error(error);report(`Görüntüleyici açılamadı · ${error.message}`);});
