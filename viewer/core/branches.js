import {profileBounds} from './profile.js';
import {connectedTrail,createTrail} from './trail.js';

// A leg may be traversed in either direction, even inside a survey loop.
const legKey=(a,b,count)=>Math.min(a,b)*count+Math.max(a,b);

export function branchRoutes(data,config){
  const {entranceId,destinationId}=config;
  const main=destinationId?connectedTrail(data,data.edges,[entranceId,destinationId]):createTrail(data,config);
  if(destinationId)data.main=main.stations.map(s=>s.point);
  for(const part of data.parts)if(part.path){
    part.trail=connectedTrail(data,part.edges,part.path);
    part.sectionPath=part.trail.stations.map(s=>s.point);
  }
  const indices=new Map(data.stations.map((station,i)=>[station,i]));
  data.sections=(config.sections??[]).map(({name,end})=>{
    const trail=end===destinationId?main:connectedTrail(data,data.edges,[entranceId,end]);
    const sequence=trail.stations.map(station=>indices.get(station));
    const edges=sequence.slice(1).map((b,i)=>[sequence[i],b]);
    const sectionPath=trail.stations.map(station=>station.point);
    const includes=new Set(edges.map(([a,b])=>legKey(a,b,data.stations.length)));
    const strokes=data.parts.filter(part=>!part.minor).map(({edges,color})=>({
      color,edges:edges.filter(([a,b])=>includes.has(legKey(a,b,data.stations.length)))
    })).filter(stroke=>stroke.edges.length);
    return {name:'Giriş – '+name,fromEntrance:true,end,trail,sectionPath,edges,indices:new Set(sequence),
      strokes,lines:sectionPath,color:strokes.at(-1).color};
  });
  return main;
}

// Fit projected coordinates in metres, including the surface in profile.
// The screen-right axis matches the camera convention used in scene.js.
export function fitView(config,data,model,part,mode,azimuth){
  const preset=config.views[mode], profile=mode==='profile';
  const az=azimuth??(profile?part?.azimuth:undefined)??preset.azimuth;
  const angle=(az+(profile?180:0))*Math.PI/180, tilt=(preset.elevation??0)*Math.PI/180;
  const c=Math.cos(angle),s=Math.sin(angle),sin=Math.sin(tilt),cos=Math.cos(tilt);
  const points=part?[...part.indices].map(i=>data.stations[i]):data.stations;
  let left=Infinity,right=-Infinity,top=-Infinity,bottom=Infinity,depth=0;
  for(const {point:[x,y,h]} of points){
    const u=-c*x+s*y, v=-s*x-c*y, z=h-config.survey.entranceElevation;
    left=Math.min(left,u);right=Math.max(right,u);
    depth+=v*cos-z*sin;
    const b=v*sin+z*cos;
    bottom=Math.min(bottom,b);top=Math.max(top,b);
    if(profile||mode==='section'){
      const surface=(model.sample(x,y)??h)-config.survey.entranceElevation;
      const projected=v*sin+surface*cos;
      top=Math.max(top,projected);bottom=Math.min(bottom,projected);
    }
  }
  if(profile&&config.terrain.profileBuffer){
    const [west,south,east,north]=profileBounds(part?.lines??data.lines,config.terrain.profileBuffer,config.terrain.extent);
    for(const x of [west,east])for(const y of [south,north]){
      const u=-c*x+s*y;
      left=Math.min(left,u);right=Math.max(right,u);
    }
    // Include DEM extrema across the whole rectangle, not just above stations.
    const grid=model.local,dx=grid.width/grid.cols,dy=grid.height/grid.rows;
    const nx=Math.ceil((east-west)/dx),ny=Math.ceil((north-south)/dy);
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      const h=model.sample(west+(east-west)*i/nx,south+(north-south)*j/ny);
      if(h===null)continue;
      const z=h-config.survey.entranceElevation;
      top=Math.max(top,z);bottom=Math.min(bottom,z);
    }
  }
  depth/=points.length;
  const u=(left+right)/2,b=(bottom+top)/2,v=b*sin+depth*cos,z=b*cos-depth*sin;
  return {target:[-c*u-s*v,s*u-c*v,z],elevation:preset.elevation??0,width:(right-left+18)/.88,height:(top-bottom+18)/.88,azimuth:az};
}

export function branchControls(get,data,controls,choose,landmark){
  const select=get('profile-branch'), buttons=[];
  get('quick').onclick=()=>{controls.panelOpen(true);get('layers').scrollTop=0;};
  const close=()=>{if(innerWidth<=1000)controls.panelOpen(false);};
  function add(parent,text,action,color){
    const b=document.createElement('button');b.type='button';b.textContent=text;
    if(color)b.style.setProperty('--key',color);
    b.onclick=()=>{close();action();};get(parent).append(b);return b;
  }
  [null,...data.parts].forEach((part,i)=>{
    const name=part?.name??'Tüm mağara';
    buttons.push(add(part?.minor?'minor':'branches',name,()=>choose(part),part?.color));
    select.add(new Option(name,i));
  });
  const profiles=[null,...data.parts,...data.sections];
  for(const route of data.sections)select.add(new Option(route.name,profiles.indexOf(route)));
  select.hidden=false;
  select.onchange=()=>choose(profiles[Number(select.value)]);
  for(const [name,point] of data.marks)add('landmarks',name,()=>landmark(point));
  return part=>{
    const index=profiles.indexOf(part);
    buttons.forEach((button,i)=>button.setAttribute('aria-pressed',String(index===i)));
    select.value=index;get('quick').textContent=part?.fromEntrance?'Kollar':part?.name??'Kollar';
  };
}

// Mesh faces carry no branch IDs. For isolated profiles, classify each
// triangle by its closest measured leg in 3D. Never move survey vertices.
export function indexVolume(positions,indices,edges,points){
  const cells=new Map(),size=12;
  const key=(x,y,z)=>x*1048576+y*1024+z;
  const cell=v=>Math.floor(v/size);
  edges.forEach(([a,b],i)=>{
    const p=points[a],q=points[b];
    for(let x=cell(Math.min(p.x,q.x))-1;x<=cell(Math.max(p.x,q.x))+1;x++)
      for(let y=cell(Math.min(p.y,q.y))-1;y<=cell(Math.max(p.y,q.y))+1;y++)
        for(let z=cell(Math.min(p.z,q.z))-1;z<=cell(Math.max(p.z,q.z))+1;z++){
          const id=key(x,y,z);
          if(!cells.has(id))cells.set(id,[]);
          cells.get(id).push(i);
        }
  });
  const owners=new Int32Array(indices.length/3).fill(-1);
  for(let j=0;j<indices.length;j+=3){
    const a=indices[j]*3,b=indices[j+1]*3,c=indices[j+2]*3;
    const x=(positions[a]+positions[b]+positions[c])/3;
    const y=(positions[a+1]+positions[b+1]+positions[c+1])/3;
    const z=(positions[a+2]+positions[b+2]+positions[c+2])/3;
    const candidates=cells.get(key(cell(x),cell(y),cell(z)));
    if(!candidates)continue;
    let best=Infinity;
    for(const i of candidates){
      const edge=edges[i],p=points[edge[0]],q=points[edge[1]];
      const u=q.x-p.x,v=q.y-p.y,w=q.z-p.z,dx=x-p.x,dy=y-p.y,dz=z-p.z;
      const t=Math.max(0,Math.min(1,(dx*u+dy*v+dz*w)/(u*u+v*v+w*w||1)));
      const d=(dx-u*t)**2+(dy-v*t)**2+(dz-w*t)**2;
      if(d<best){best=d;owners[j/3]=i;}
    }
  }
  return part=>{
    const match=new Set(part.edges.map(([a,b])=>legKey(a,b,points.length)));
    const keep=edges.map(([a,b])=>match.has(legKey(a,b,points.length)));
    let count=0;
    for(const owner of owners)if(keep[owner])count+=3;
    const filtered=new Uint32Array(count);
    for(let j=0,k=0;j<owners.length;j++)if(keep[owners[j]]){
      filtered[k++]=indices[3*j];filtered[k++]=indices[3*j+1];filtered[k++]=indices[3*j+2];
    }
    return filtered;
  };
}

// WebGL line widths are typically limited to one pixel. Use the original
// screen-space stroke style for X-ray and orthographic profile overlays.
export function branchInk(viewport,parts,mainPath){
  const ink=document.createElement('canvas'),ctx=ink.getContext('2d');
  ink.style.pointerEvents='none';viewport.append(ink);
  return (camera,points,active,profile,state,width,height,pin)=>{
    ink.hidden=!state.centerline||(!state.xray&&!profile);
    if(ink.hidden)return;
    const scale=Math.min(devicePixelRatio,2);
    if(ink.width!==Math.round(width*scale)||ink.height!==Math.round(height*scale)){
      ink.width=Math.round(width*scale);ink.height=Math.round(height*scale);
    }
    ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,width,height);
    const project=p=>{const v=p.clone().project(camera);return [(1+v.x)*width/2,(1-v.y)*height/2];};
    const projected=points.map(project);
    ctx.lineCap='round';ctx.lineJoin='round';
    function draw(item,color,size){
      ctx.beginPath();
      for(const [a,b] of item.edges){ctx.moveTo(...projected[a]);ctx.lineTo(...projected[b]);}
      ctx.strokeStyle=color;ctx.lineWidth=size;ctx.stroke();
    }
    const main=parts.filter(item=>!item.minor);
    if(active&&!profile)for(const item of main)draw(item,'#273f5688',1.3);
    const focus=active?.strokes??(active?[active]:main);
    for(const item of focus)draw(item,'#ffffffe0',active?4.7:4);
    for(const item of focus)draw(item,item.color,active?2.8:2.2);
    // Keep the optional dashed main line visible above the opaque strokes.
    if(state.mainline&&!active&&mainPath){
      ctx.beginPath();
      mainPath.forEach((p,i)=>{
        const [x,y]=project(p);
        if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);
      });
      ctx.setLineDash([7,5]);ctx.strokeStyle='#e17828';ctx.lineWidth=2.5;ctx.stroke();ctx.setLineDash([]);
    }
    function dot([x,y],r,color){
      ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fillStyle=color;ctx.fill();
      ctx.lineWidth=1.4;ctx.strokeStyle='white';ctx.stroke();
    }
    if(state.stations)projected.forEach((p,i)=>{if(!active||active.indices.has(i))dot(p,2.6,'#143f5b');});
    if(pin.visible)dot(project(pin.position),6,'#00849d');
  };
}
