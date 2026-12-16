import * as T from 'three';
import {read, geographicFrame, adaptSurvey, loadVolume, format} from './data.js?v=3fd54c7';
import {branchRoutes,branchControls,fitView} from './branches.js?v=3fd54c7';
import {sectionAzimuth,volumeCenterline} from './section.js?v=derme-mesh-cut-9';
import {buildScene} from './scene.js?v=3fd54c7';
import {elevationModel, createTerrain} from './terrain.js?v=derme-mesh-cut-9';
import {layerControls} from './layers.js';
import {createTrail} from './trail.js';
import {profileOverlay} from './profile.js';
import {renderIcons, mapAnnotation} from '../ui/icons.js';

const get=id=>document.getElementById(id);
const viewport=get('viewport'), status=get('status');
const manifestUrl=new URL(document.body.dataset.manifest,location.href);
const datumWarnings=[];
const report=message=>{datumWarnings.push(message);status.textContent=message;status.hidden=false;};

async function main(){
  renderIcons();get('info').onclick=()=>get('help').showModal();
  const config=await read(manifestUrl), url=path=>new URL(path,manifestUrl);
  document.title=`${config.title} · BÜMAK`; get('subtitle').textContent=config.subtitle;
  const data=adaptSurvey(await read(url(config.survey.url)),config.survey);
  if(config.terrain.gridUrl){
    const raw=await read(url(config.terrain.gridUrl),'arrayBuffer');
    const {cols,rows}=config.terrain.localGrid;
    if(raw.byteLength!==cols*rows*2)throw Error('DEM örnek sayısı hatalı');
    const view=new DataView(raw);
    data.grid=Float32Array.from({length:cols*rows},(_,i)=>{
      const value=view.getInt16(i*2,true);
      return value===config.terrain.gridNoData?NaN:value;
    });
  }
  const frame=geographicFrame(config.frame), datum=config.survey.entranceElevation;
  const elevation=await elevationModel(config.terrain,data,manifestUrl,report);
  // Align only the displayed cave, not the DEM or source survey.
  let caveOffset=0;
  if(config.survey.alignEntranceToDEM){
    const entrance=data.stations.find(s=>s.id===config.survey.entranceId);
    if(!entrance)throw Error('DEM hizalaması: giriş istasyonu bulunamadı');
    const surface=elevation.sample(entrance.point[0],entrance.point[1]);
    if(!Number.isFinite(surface))throw Error('DEM hizalaması: giriş kotu bulunamadı');
    caveOffset=surface-entrance.point[2];
    const shifted=new Set();
    const shift=p=>{
      if(!p||shifted.has(p))return;
      shifted.add(p);p[2]+=caveOffset;
    };
    for(const s of data.stations){s.rawElevation=s.point[2];shift(s.point);}
    for(const p of data.lines??[])shift(p);
    for(const p of data.main??[])shift(p);
    for(const part of data.parts??[])for(const p of part.lines??[])shift(p);
    for(const p of data.walls??[])shift(p);
    for(const [,p] of data.marks??[])shift(p);
    for(const s of data.stations){
      s.surface=elevation.sample(s.point[0],s.point[1]);
      s.gap=s.surface===null?null:s.surface-s.point[2];
    }
    viewport.dataset.caveElevationOffset=String(caveOffset);
    viewport.dataset.entranceDemElevation=String(surface);
    viewport.dataset.entranceModelElevation=String(entrance.point[2]);
  }
  const mainRoute=data.parts?branchRoutes(data,config.survey):null,nav=config.navigation??{};
  let part=null,markBranch;
  let queued=0, dead=false, ready=false;
  function invalidate(){if(ready&&!queued&&!dead)queued=requestAnimationFrame(draw);}
  const viewer=buildScene(viewport,config,data,invalidate);
  const controls=layerControls(get,invalidate,config);
  const terrain=createTerrain({scene:viewer.scene,renderer:viewer.renderer,model:elevation,frame,config:config.terrain,imagery:config.imagery,datum,base:manifestUrl,invalidate,report});
  // Source-derived centreline is in the original survey AEQD frame.
  // Apply exactly the same display-only vertical shift as the cave mesh.
  if(config.terrain.section?.centerlineUrl){
    const source=await read(url(config.terrain.section.centerlineUrl));
    if(source.projection!=='WGS84 azimuthal equidistant'||
      Math.abs(source.frame.longitude-config.frame.longitude)>1e-9||
      Math.abs(source.frame.latitude-config.frame.latitude)>1e-9||
      Math.abs(source.frame.elevation_m-datum)>1e-6)throw Error('SRV merkez hattı jeoreferansı uyuşmuyor');
    const points=new Map();
    for(const station of data.stations){
      const row=source.centers[station.id];
      if(!row||row.center.length!==3||!row.center.every(Number.isFinite))throw Error('SRV merkez noktası eksik: '+station.id);
      const error=Math.hypot(row.station[0]-station.point[0],row.station[1]-station.point[1],row.station[2]+caveOffset-station.point[2]);
      if(error>.002)throw Error('SRV istasyonu modelle uyuşmuyor: '+station.id);
      points.set(station.point,[row.center[0],row.center[1],row.center[2]+caveOffset]);
    }
    if(config.terrain.section.meshCenterlineUrl){
      const mesh=await read(url(config.terrain.section.meshCenterlineUrl));
      if(mesh.projection!==source.projection||
        Math.abs(mesh.frame.longitude-source.frame.longitude)>1e-9||
        Math.abs(mesh.frame.latitude-source.frame.latitude)>1e-9||
        Math.abs(mesh.frame.elevation_m-source.frame.elevation_m)>1e-6)throw Error('Hacim merkez hattı jeoreferansı uyuşmuyor');
      const ids=new Map(data.stations.map(s=>[s.point,s.id]));
      const edges=new Map();
      for(const edge of mesh.edges){
        if(edge.points.length<2||edge.points.some(p=>p.length!==3||!p.every(Number.isFinite)))throw Error('Geçersiz hacim merkez noktası');
        const line=edge.points.map(([x,y,z])=>[x,y,z+caveOffset]);
        // Use the sampled mesh centres in route order. For missing interior
        // slices, interpolate between adjacent measured mesh centres.
        for(let i=0;i<line.length;i++)if(edge.method[i]!=='mesh'){
          let lo=i-1,hi=i+1;
          while(lo>=0&&edge.method[lo]!=='mesh')lo--;
          while(hi<line.length&&edge.method[hi]!=='mesh')hi++;
          if(lo>=0&&hi<line.length)line[i]=line[lo].map((v,j)=>v+(line[hi][j]-v)*(i-lo)/(hi-lo));
        }
        edges.set(edge.from+'|'+edge.to,line);
        edges.set(edge.to+'|'+edge.from,[...line].reverse());
      }
      for(const [a,b] of data.edges)if(!edges.has(data.stations[a].id+'|'+data.stations[b].id))throw Error('Hacim merkez hattı bağlantısı eksik');
      terrain.setSectionCenterline(path=>{
        const line=[];
        for(let i=1;i<path.length;i++){
          const section=edges.get(ids.get(path[i-1])+'|'+ids.get(path[i]));
          if(!section)throw Error('Kesit için hacim merkez hattı bulunamadı');
          line.push(...section);
        }
        return line;
      });
      viewport.dataset.sectionCenterline='srv-mesh-sections';
      viewport.dataset.sectionCenterlineSamples=String(mesh.stats.samples);
    }else{
      terrain.setSectionCenterline(path=>path.map(p=>{
        const center=points.get(p);
        if(!center)throw Error('Kesit için SRV merkez noktası bulunamadı');
        return center;
      }));
      viewport.dataset.sectionCenterline='srv-tb';
    }
    viewport.dataset.sectionCenterlineStations=String(points.size);
  }
  viewport.dataset.anisotropy=terrain.anisotropy;viewport.dataset.gpuMaxAnisotropy=terrain.maxAnisotropy;
  const profile=profileOverlay(viewport,datum,data,elevation,viewer.world,config.profileSignedGap);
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
  if(config.terrain.credit){
    credit(' · '+config.terrain.credit);
    get('dem-credit').textContent=config.terrain.credit;
  }
  const osmCredit=config.context?credit(' · © OpenStreetMap contributors','https://www.openstreetmap.org/copyright'):null;

  function labelAt(point,name,group,kind,title){
    const xy=frame.toLocal(point[0],point[1]),z=elevation.sample(...xy);
    if(z!==null)group.labels.push(mapAnnotation(viewport,viewer.world([...xy,z]),name,kind,
      group.type==='route'?0:group.type==='lakes'?1:2,title));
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
    for(const {geometry,properties} of collection.features){
      const {type:shape,coordinates}=geometry;
      if(type==='context'&&(shape==='Polygon'||shape==='MultiPolygon'))continue;
      if(type==='lakes'&&shape!=='Polygon'&&shape!=='MultiPolygon')continue;
      if(shape==='LineString')lineAt(coordinates,group,type==='route'?0xec4397:0xb2cbce);
      if(shape==='Point')labelAt(coordinates,properties.name,group,type==='caves'?'cave':properties.symbol??'place');
      if(shape==='Polygon'||shape==='MultiPolygon'){
        const polygons=shape==='Polygon'?[coordinates]:coordinates;
        for(const rings of polygons)for(const ring of rings)lineAt(ring,group,0x7ce7ff);
        if(properties.label)labelAt(properties.label,properties.name,group,'lake',`${properties.osmType} ${properties.osmId} · ${properties.dataDate}`);
      }
    }
    if(type==='caves')viewport.dataset.cavePoints=group.labels.length;
    invalidate();
  }
  if(config.route)read(url(config.route)).then(collection=>addGeo(collection,'route')).catch(e=>report(`Kamp yolu açılamadı · ${e.message}`));
  if(config.context)read(url(config.context)).then(collection=>{addGeo(collection,'context');addGeo(collection,'lakes');}).catch(e=>report(`Çevre verisi açılamadı · ${e.message}`));
  if(config.caves)read(url(config.caves)).then(collection=>addGeo(collection,'caves')).catch(e=>report(`${config.caveLayerLabel??'Bolkar mağara noktaları'} açılamadı · ${e.message}`));
  if(config.camp)read(url(config.camp)).then(collection=>addGeo(collection,'camp')).catch(e=>report(`Kamp noktası açılamadı · ${e.message}`));
  if(config.survey.mesh)loadVolume(config.survey,url).then(([vertices,indices])=>{
    if(caveOffset)for(let i=2;i<vertices.length;i+=3)vertices[i]+=caveOffset;
    if(!config.terrain.section?.centerlineUrl&&config.terrain.section?.followVolumeCenterline&&data.edges){
      terrain.setSectionCenterline(volumeCenterline(vertices,data.stations,data.edges,config.terrain.section.centerlineSpacing??2));
      viewport.dataset.sectionCenterline='mesh';
    }
    viewer.loadMesh(vertices,indices);
  }).catch(e=>report(`Hacim modeli açılamadı · ${e.message}`));

  const inlet=data.stations.find(s=>s.id===config.survey.entranceId);
  const inletLabel=inlet?mapAnnotation(viewport,viewer.world(inlet.point),config.survey.entranceLabel??'Giriş','entrance',-1):null;
  if(inlet&&!config.preserveSubtitle)get('subtitle').textContent=`${format(inlet.lat,6)}° K · ${format(inlet.lon,6)}° D`;
  const places=data.marks?.map(([name,p])=>mapAnnotation(viewport,viewer.world(p),name,'place',1))??[];
  let selected=null,tapFocus=null,hover=-1,trailPosition=null,activeCamera=null;
  function availableStation(){return controls.state.cave&&(controls.state.model||controls.state.centerline||controls.state.mainline||controls.state.stations);}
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
      const rows=config.survey.alignEntranceToDEM?[['Ham ölçüm kotu',selected.rawElevation],['Hizalanmış model kotu',selected.point[2]],['Yüzey kotu (DEM)',z],['Düşey fark',z===null?null:z-selected.point[2]]]:[['Ölçüm kotu',selected.point[2]],['Yüzey kotu (DEM)',z],['Düşey fark',z===null?null:z-selected.point[2]]];
      const info=get('station-info');info.replaceChildren();
      for(const [name,value] of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=name;dd.textContent=value===null?'—':`${format(value,2)} m`;info.append(dt,dd);}
      if(data.parts){
        const xy=document.createElement('small');xy.style.gridColumn='1/-1';
        xy.textContent=`${format(selected.lat,6)}° K · ${format(selected.lon,6)}° D`;info.append(xy);
      }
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
  const sectionControls=get('section-controls'),sectionSelect=get('section-route');
  const sections=[];
  let lastSection=data.sections?.[0]??null;
  if(sectionSelect){
    function group(label,items){
      const options=document.createElement('optgroup');options.label=label;
      for(const item of items){
        const option=new Option(item?.name??'Tüm mağara',sections.length);
        options.append(option);sections.push(item);
      }
      sectionSelect.append(options);
    }
    group('Girişten başlayan kesitler',data.sections);
    group('Genel ve tek kol kesitleri',[null,...data.parts.filter(p=>p.sectionPath)]);
    sectionSelect.onchange=()=>{
      changePart(sections[Number(sectionSelect.value)]);
      setView('section');
    };
  }
  function changePart(next){
    part=next;viewer.focus(part);markBranch?.(part);select(-1);hover=-1;
    currentProfile={...config.views.profile,azimuth:part?.azimuth??config.views.profile.azimuth};
    get('profile-preset').textContent=part?'Sıfırla':currentProfile.label;
    get('profile-preset').title='Varsayılan yön · '+currentProfile.azimuth+'°';
    setupTrail();
  }
  if(config.focusEntrance&&inletLabel){
    const marker=inletLabel.marker;
    marker.removeAttribute('aria-hidden');
    marker.setAttribute('role','button');
    marker.setAttribute('tabindex','0');
    marker.setAttribute('aria-label',config.survey.entranceLabel+' mağarasına odaklan');
    marker.style.pointerEvents='auto';marker.style.cursor='pointer';
    const focus=()=>{changePart(null);showCave();setView('cave');};
    for(const type of ['pointerdown','pointerup','dblclick'])marker.addEventListener(type,event=>event.stopPropagation());
    marker.addEventListener('click',event=>{event.stopPropagation();focus();});
    marker.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();focus();}});
  }
  function showCave(){
    for(const key of ['cave','xray'])if(!controls.state[key])get(key).click();
    if(!controls.state.centerline)get('layer-centerline').click();
  }
  if(config.survey.branches){
    markBranch=branchControls(get,data,controls,next=>{
      changePart(next);showCave();
      setView(['profile','top','section'].includes(viewer.mode)?viewer.mode:'cave');
    },point=>{
      changePart(null);showCave();if(!controls.state.places)get('layer-places').click();
      setView('cave',{target:[point[0],point[1],point[2]-datum],width:118,height:115,azimuth:180,elevation:45.84});
    });
    markBranch(null);
  }
  function setView(name,override){
    if(data.parts){
      if(part?.fromEntrance&&name!=='section'&&!(name==='profile'&&config.survey.branches))changePart(null);
      if(name==='area'&&part)changePart(null);
      if(sectionControls){
        sectionControls.hidden=name!=='section';
        if(name==='section'){
          if(!part&&viewer.mode!=='section'&&lastSection)changePart(lastSection);
          if(part&&!part.sectionPath)changePart(data.parts.find(p=>p.minor&&p.sectionPath));
          lastSection=part;
          sectionSelect.value=sections.indexOf(part);
          const trail=part?.trail??mainRoute;
          get('section-length').textContent=format(trail.length)+' m';
          sectionSelect.title=trail.stations[0].id+' → '+trail.stations.at(-1).id;
        }
      }
      select(-1);
      if(name==='section'&&!controls.state.terrain)get('terrain').click();
      if(innerWidth<=1000)controls.panelOpen(false);
    }
    viewButtons.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.view===name)));
    get('profile').hidden=name!=='profile';
    hover=-1;
    const fitMode=part&&name==='cave'&&config.views.branch?'branch':name;
    const sectionAngle=name==='section'?sectionAzimuth(part?.sectionPath??data.main):undefined;
    const fit=data.parts&&name!=='area'&&!config.views[fitMode].target?fitView(config,data,elevation,part,fitMode,sectionAngle):null;
    viewer.preset(name,true,override??fit??(name==='profile'?currentProfile:undefined));
  }
  for(const button of viewButtons)button.onclick=()=>{
    if(part&&button.dataset.view==='cave'&&config.views.branch)changePart(null);
    setView(button.dataset.view);
  };
  function rotateProfile(angle,animate){
    hover=-1;
    if(config.survey.branches)viewer.preset('profile',animate,fitView(config,data,elevation,part,'profile',angle));
    else viewer.move({...viewer.view,azimuth:angle},animate);
  }
  azimuth.oninput=()=>rotateProfile(Number(azimuth.value),false);
  get('profile-preset').onclick=()=>rotateProfile(currentProfile.azimuth,true);
  get('close-station').onclick=()=>select(-1);

  function setupTrail(){
    const trail=part?part.trail:mainRoute??createTrail(data,config.survey), slider=get('progress');
    get('trail').hidden=!trail;
    trailPosition=null;
    if(!trail){
      if(innerWidth>1000)controls.panelOpen(true);
      get('minor').parentElement.open=true;
      return;
    }
    if(data.parts){
      get('entrance').textContent=part&&!part.fromEntrance?'Başlangıç':'Giriş';
      get('bottom').textContent=part?.end&&part.end===config.survey.bottomId?'Dip':part?.fromEntrance?'Hat sonu':part?'Kol sonu':config.survey.destinationLabel;
      get('entrance').title=trail.stations[0].id;get('bottom').title=trail.stations.at(-1).id;
      slider.setAttribute('aria-label',trail.stations[0].id+' – '+trail.stations.at(-1).id+' · mesafe');
    }
    slider.max=trail.length;
    let progress=0;
    function display(distance){
      const current=trail.at(distance);slider.value=current.distance;
      get('trail-value').textContent=`İst. ${current.station.id} · ${format(current.point[2],1)} m · ${format(current.distance,1)} m`;
      progress=current.distance;trailPosition=current.point;
      invalidate();
      return current.point;
    }
    function update(distance,animate){
      const start=progress;
      const tracking=animate&&nav.trailMinMs?
        {metres:Math.abs(distance-start),at:t=>display(start+(distance-start)*t)}:null;
      const point=display(distance);
      if(animate!==null)viewer.follow(point,animate,tracking);
    }
    slider.oninput=()=>update(Number(slider.value),false);
    get('entrance').onclick=()=>update(0,true);
    get('bottom').onclick=()=>update(trail.length,true);
    update(0,null);
  }
  try{setupTrail();}catch(error){get('trail').hidden=true;report(error.message);}

  get('plus').onclick=()=>viewer.zoom(.76);get('minus').onclick=()=>viewer.zoom(1.31);
  get('reset').onclick=()=>setView(viewer.mode);get('north').onclick=()=>viewer.move({...viewer.view,azimuth:nav.orthographic?180:0},true);
  get('fullscreen').onclick=()=>{
    const request=document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.();
    request?.catch(()=>report('Tam ekran açılmadı.'));
  };
  const pointers=new Map();let moved=false;
  viewport.oncontextmenu=event=>event.preventDefault();
  function zoomAt(f,event){
    if(!nav.orthographic)return viewer.zoom(f);
    const r=viewport.getBoundingClientRect();
    viewer.zoom(f,event.clientX-r.left,event.clientY-r.top);
  }
  viewport.onwheel=event=>{
    event.preventDefault();
    const limit=nav.wheel?240:160,delta=event.deltaY*(nav.wheel&&event.deltaMode?18:1);
    zoomAt(Math.exp(Math.max(-limit,Math.min(limit,delta))*(nav.wheel??.002)),event);
  };
  viewport.onpointerdown=event=>{
    if(data.parts&&innerWidth<=1000)controls.panelOpen(false);
    viewport.focus({preventScroll:true});viewport.setPointerCapture(event.pointerId);viewer.stop();if(controls.state.terrain)viewer.pivot(elevation);pointers.set(event.pointerId,event);moved=pointers.size>1;};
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
      zoomAt(Math.max(1,gap(previous))/Math.max(1,gap(event)),{clientX:(previous.clientX+other.clientX)/2,clientY:(previous.clientY+other.clientY)/2});viewer.pan(dx/2,dy/2);
    }else if(viewer.mode==='profile'||event.buttons===2||event.shiftKey)viewer.pan(dx,dy);
    else viewer.orbit(dx,dy);
  };
  viewport.onpointerup=event=>{if(pointers.delete(event.pointerId)&&!moved&&event.button===0)select(hit(event),event.pointerType!=='mouse');};
  viewport.onpointerleave=()=>{if(hover!==-1){hover=-1;invalidate();}};
  viewport.onpointercancel=event=>pointers.delete(event.pointerId);
  viewport.ondblclick=event=>zoomAt(nav.doubleClick?1/nav.doubleClick:.69,event);
  viewport.onkeydown=event=>{
    const directions={ArrowUp:[0,18],ArrowDown:[0,-18],ArrowLeft:[18,0],ArrowRight:[-18,0]};
    if(event.key in directions){event.preventDefault();const step=directions[event.key];if(viewer.mode==='profile'||event.shiftKey)viewer.pan(...step);else viewer.orbit(...step);}
    if(['+','=','-'].includes(event.key)){event.preventDefault();viewer.zoom(event.key==='-'?1.22:.82);}
    if(event.key==='Escape'){controls.panelOpen(false);select(-1);}
  };

  function draw(){
    queued=0;if(!viewer.width||!viewer.height)return;
    const state=controls.state.cave?controls.state:{...controls.state,model:false,centerline:false,mainline:false,stations:false,entrance:config.independentEntrance?controls.state.entrance:false,walls:false,ends:false,places:false}, mode=viewer.mode, cam=viewer.camera(state.terrain&&state.opacity>0?elevation.sample:null);
    activeCamera=cam;
    const stats=terrain.update(cam,viewer.width,viewer.height,state,mode,mode==='profile'?(part?.lines??data.lines):(part?.sectionPath??data.main));
    viewport.dataset.terrainTiles=stats.rendered;
    viewport.dataset.imageryZoom=stats.finest;viewport.dataset.imageryTiles=stats.shown;
    viewport.dataset.originalImageryTiles=stats.originalTiles;
    viewport.dataset.cameraElevation=viewer.view.elevation.toFixed(1);
    if(!datumWarnings.length){
      const tileError=state.satellite&&!state.relief&&stats.selected>0&&stats.shown===0&&!stats.originalTiles&&(stats.unavailable||!terrain.enabled);
      if(tileError)status.textContent='Uydu karoları alınamadı. Rölyef görünümü kullanılabilir.';
      status.hidden=!tileError;
    }
    if(imageCredit)imageCredit.hidden=!state.satellite||state.relief||!state.terrain||(mode==='profile'&&!stats.rendered);
    if(originalCredit)originalCredit.hidden=!state.satellite||state.relief||!state.terrain||mode==='profile'||!stats.originalTiles;
    if(osmCredit)osmCredit.hidden=mode==='profile'||mode==='section'||(!state.context&&!state.lakes);
    if(mode==='profile'){
      const az=((Math.round(viewer.view.azimuth)%360)+360)%360;
      azimuth.value=az;azimuthValue.textContent=`${az}°`;
    }
    const focus=availableStation()?(data.stations[hover]??tapFocus):null;
    profile(mode==='profile',cam,viewer.width,viewer.height,Number(azimuth.value),focus,state.cave?(part?.lines??data.lines):[]);
    profileStatus.hidden=mode!=='profile';
    get('north').hidden=mode==='profile';
    if(mode==='profile'){
      const surface=focus?elevation.sample(...focus.point.slice(0,2)):null;
      profileStatus.textContent=focus&&surface!==null?`İstasyon ${focus.id} · Kot ${format(focus.point[2],2)} m · Yüzey ${format(surface,2)} m · Fark ${format(surface-focus.point[2],2)} m`:`${format(Number(azimuth.value))}° · Yatay izdüşüm (m) · Kot (m) · 1:1`;
    }
    viewer.select(availableStation()?selected?.point:null);
    const labels=[];
    function positionAnnotation(label,enabled){
      const pos=enabled?viewer.project(label.point,cam):null;
      label.marker.toggleAttribute('hidden',!pos?.inside);
      label.element.hidden=!pos?.inside;
      if(!pos?.inside)return;
      label.marker.style.left=`${pos.x}px`;
      label.marker.style.top=`${pos.y}px`;
      labels.push({...label,pos});
    }
    if(inletLabel)positionAnnotation(inletLabel,state.entrance&&(!['profile','section'].includes(mode)||!part||part.indices.has(data.stations.indexOf(inlet))));
    for(const place of places)positionAnnotation(place,state.places&&!(['profile','section'].includes(mode)&&part));
    for(const group of geodata){
      const enabled=state[group.type]&&mode!=='profile'&&mode!=='section';
      group.object.visible=enabled&&state.terrain;
      for(const label of group.labels)positionAnnotation(label,enabled);
    }
    if(labels.length){
      const bounds=viewport.getBoundingClientRect();
      const controls=[...document.querySelectorAll('#section-controls,.surface,#quick,#trail,#profile,#tools,#north,#layers,#station')].filter(node=>!node.hidden);
      const occupied=[...controls,...labels.map(label=>label.marker)].map(node=>{
        const r=node.getBoundingClientRect();return {left:r.left-bounds.left,right:r.right-bounds.left,top:r.top-bounds.top,bottom:r.bottom-bounds.top};
      });
      const overlap=(a,b)=>a.left<b.right+4&&a.right>b.left-4&&a.top<b.bottom+4&&a.bottom>b.top-4;
      for(const {element,pos,priority} of labels.sort((a,b)=>a.priority-b.priority)){
        const w=element.offsetWidth,h=element.offsetHeight;
        const candidates=[[w/2+18,h/2],[-w/2-18,h/2],[0,-18],[0,h+18],[w/2+16,-18],[-w/2-16,-18]];
        let placed=false;
        for(const [dx,dy] of candidates){
          const x=pos.x+dx,y=pos.y+dy,rect={left:x-w/2,right:x+w/2,top:y-h,bottom:y};
          if(rect.left<4||rect.right>viewer.width-4||rect.top<3||rect.bottom>viewer.height||occupied.some(other=>overlap(rect,other)))continue;
          element.style.left=`${x}px`;element.style.top=`${y}px`;occupied.push(rect);placed=true;break;
        }
        element.hidden=!placed;
      }
    }
    get('needle').style.transform=`rotate(${nav.orthographic?180-viewer.view.azimuth:-viewer.view.azimuth-(mode==='profile'?180:0)}deg)`;
    const distance=cam.position.distanceTo(viewer.view.target);
    const perPixel=cam.isOrthographicCamera?(cam.right-cam.left)/viewer.width:2*distance*Math.tan(cam.fov*Math.PI/360)/viewer.height;
    const scaleWidth=data.parts&&innerWidth<600?60:95;
    const unit=10**Math.floor(Math.log10(perPixel*scaleWidth));
    const bar=([5,2,1].find(v=>v*unit<=perPixel*scaleWidth)??1)*unit;
    get('scale').style.width=`${bar/perPixel}px`;get('scale').firstElementChild.textContent=`${format(bar,bar<1?1:0)} m`;
    viewer.render(cam,state,state.cave?trailPosition:null,elevation);
  }
  window.addEventListener('pagehide',event=>{
    if(event.persisted)return;
    dead=true;cancelAnimationFrame(queued);terrain.dispose();viewer.dispose();
  },{once:true});
  ready=true;
  invalidate();
}

main().catch(error=>{console.error(error);report(`Görüntüleyici açılamadı · ${error.message}`);});
