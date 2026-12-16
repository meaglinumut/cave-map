import * as T from 'three';
import {limestoneMaterial} from './limestone.js';

// Fixed section plane orientation per measured route. With +v towards
// the initial camera, retain the terrain on the -v side when orbiting.
export function sectionAzimuth(path){
  const a=path[0],b=path.at(-1);
  return (Math.atan2(a[1]-b[1],b[0]-a[0])*180/Math.PI+360)%360;
}

export function volumeCenterline(vertices,stations,edges,spacing=2){
  // Assign mesh vertices to their nearest 3D survey leg. For each short
  // longitudinal bin, estimate the passage centre from opposing walls.
  const byPoint=new Map(stations.map((s,i)=>[s.point,i]));
  const byEdge=new Map();
  const legs=edges.map(([a,b])=>{
    const p=stations[a].point,q=stations[b].point;
    const d=q.map((v,i)=>v-p[i]),len=Math.hypot(...d);
    const n=Math.max(1,Math.ceil(len/spacing));
    const bins=Array.from({length:n},()=>({lo:[Infinity,Infinity,Infinity],hi:[-Infinity,-Infinity,-Infinity],count:0}));
    const leg={a,b,p,q,d,len,n,bins};
    byEdge.set(a+":"+b,{leg,reverse:false});byEdge.set(b+":"+a,{leg,reverse:true});
    return leg;
  });
  for(let i=0;i<vertices.length;i+=3){
    const x=vertices[i],y=vertices[i+1],z=vertices[i+2];
    let best=null,dist=Infinity,tBest=0;
    for(const leg of legs){
      if(leg.len<1e-8)continue;
      const {p,d,len}=leg;
      const dx=x-p[0],dy=y-p[1],dz=z-p[2];
      const t=Math.max(0,Math.min(1,(dx*d[0]+dy*d[1]+dz*d[2])/(len*len)));
      const dd=(dx-t*d[0])**2+(dy-t*d[1])**2+(dz-t*d[2])**2;
      if(dd<dist){dist=dd;best=leg;tBest=t;}
    }
    if(!best)continue;
    const {p,d,bins,n}=best,bin=bins[Math.min(n-1,Math.floor(tBest*n))];
    const off=[x-p[0]-tBest*d[0],y-p[1]-tBest*d[1],z-p[2]-tBest*d[2]];
    for(let j=0;j<3;j++){bin.lo[j]=Math.min(bin.lo[j],off[j]);bin.hi[j]=Math.max(bin.hi[j],off[j]);}
    bin.count++;
  }
  for(const leg of legs){
    const offsets=leg.bins.map(b=>b.count>=4?b.lo.map((v,j)=>(v+b.hi[j])/2):null);
    for(let i=0;i<offsets.length;i++)if(!offsets[i]){
      let a=i-1,b=i+1;
      while(a>=0&&!offsets[a])a--;
      while(b<offsets.length&&!offsets[b])b++;
      const l=offsets[a],r=offsets[b];
      offsets[i]=l&&r?l.map((v,j)=>v+(r[j]-v)*(i-a)/(b-a)):l??r??[0,0,0];
    }
    const at=(t,offset)=>leg.p.map((v,j)=>v+t*leg.d[j]+offset[j]);
    leg.centres=[at(0,offsets[0]),...offsets.map((o,i)=>at((i+.5)/leg.n,o)),at(1,offsets.at(-1))];
    // Horizontal half-width bound from the actual local mesh samples.
    const radii=leg.bins.map(b=>b.count>=4?Math.hypot(b.hi[0]-b.lo[0],b.hi[1]-b.lo[1])/2:0);
    leg.centres.forEach((p,i)=>p.push(radii[Math.max(0,Math.min(radii.length-1,i-1))]));
  }
  return path=>{
    const result=[];
    for(let i=1;i<path.length;i++){
      const entry=byEdge.get(byPoint.get(path[i-1])+":"+byPoint.get(path[i]));
      const line=entry?(entry.reverse?[...entry.leg.centres].reverse():entry.leg.centres):[[...path[i-1],0],[...path[i],0]];
      if(result.length){const prev=result.pop();result.push(prev.map((v,j)=>(v+line[0][j])/2));}
      else result.push(line[0]);
      result.push(...line.slice(1));
    }
    if(result.length<2)return path;
    // One local pass suppresses bin noise, without changing route topology.
    return result.map((p,i)=>i===0||i===result.length-1?p:p.map((v,j)=>.25*result[i-1][j]+.5*v+.25*result[i+1][j]));
  };
}

function localCut(uv,{clearance=1.5,maxClearance=3.5,smoothing=2.5,step=1}={}){
  if(uv.length<2)return uv;
  const distances=[0];
  for(let i=1;i<uv.length;i++)distances.push(distances.at(-1)+Math.hypot(uv[i][0]-uv[i-1][0],uv[i][1]-uv[i-1][1]));
  const total=distances.at(-1);
  if(total<1e-8)return uv.map(([u,v,r])=>[u,v-Math.min(maxClearance,Math.max(clearance,(r??0)+.5))]);
  // Keep route order, including folds. Never use the minimum across
  // different legs with overlapping screen-horizontal coordinates.
  const count=Math.max(1,Math.ceil(total/step)),samples=[];
  let j=1;
  for(let i=0;i<=count;i++){
    const s=total*i/count;
    while(j<distances.length-1&&distances[j]<s)j++;
    const a=uv[j-1],b=uv[j],t=(s-distances[j-1])/(distances[j]-distances[j-1]||1);
    samples.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,(a[2]??0)+((b[2]??0)-(a[2]??0))*t]);
  }
  return samples.map((p,i)=>{
    let u=0,v=0,w=0;
    const radius=Math.floor(smoothing/(total/count));
    for(let k=-radius;k<=radius;k++){
      const q=samples[Math.max(0,Math.min(count,i+k))],weight=radius+1-Math.abs(k);
      u+=q[0]*weight;v+=q[1]*weight;w+=weight;
    }
    // End points stay aligned with their original extended cut.
    if(i===0||i===count){u=p[0];v=p[1];w=1;}
    const offset=Math.min(maxClearance,Math.max(clearance,p[2]+.5));
    return [u/w,v/w-offset];
  });
}

function clearanceEnvelope(uv, clearance=7, smoothing=8, step=1){
  const lo=Math.min(...uv.map(p=>p[0])), hi=Math.max(...uv.map(p=>p[0]));
  const n=Math.max(1,Math.ceil((hi-lo)/step)),dx=(hi-lo)/n||step;
  // Min over all legs, including backwards legs and near-vertical folds.
  // A moving lower envelope prevents the wall from crossing the cave.
  function lowerAt(u){
    const left=u-smoothing,right=u+smoothing;
    let v=Infinity;
    for(let i=1;i<uv.length;i++){
      const [a,b]=uv[i-1],[c,d]=uv[i];
      if(Math.max(a,c)<left||Math.min(a,c)>right)continue;
      if(Math.abs(c-a)<1e-9){v=Math.min(v,b,d);continue;}
      const t0=Math.max(0,Math.min((left-a)/(c-a),(right-a)/(c-a)));
      const t1=Math.min(1,Math.max((left-a)/(c-a),(right-a)/(c-a)));
      if(t0<=t1)v=Math.min(v,b+(d-b)*t0,b+(d-b)*t1);
    }
    return v-clearance;
  }
  const raw=Array.from({length:n+1},(_,i)=>lowerAt(lo+i*dx));
  const half=Math.max(0,Math.floor((smoothing-dx)/(2*dx)));
  return raw.map((_,i)=>{
    let sum=0,count=0;
    for(let j=-half;j<=half;j++){sum+=raw[Math.max(0,Math.min(n,i+j))];count++;}
    return [lo+i*dx,sum/count];
  });
}

export function sectionFrame(path,options={}){
  const [x,y]=path[0],az=sectionAzimuth(path)*Math.PI/180;
  const c=Math.cos(az),s=Math.sin(az);
  const uv=(options.centerPath??path).map(([a,b,,r])=>[(a-x)*c-(b-y)*s,(a-x)*s+(b-y)*c,r??0]);
  const u=uv.map(p=>p[0]),v=uv.map(p=>p[1]);
  const cutUV=options.localFollow?localCut(uv,options):options.clearance>0?clearanceEnvelope(uv,options.clearance,options.smoothing??8,options.step??1):uv;
  const left=Math.min(...u,...cutUV.map(p=>p[0]))-10,right=Math.max(...u,...cutUV.map(p=>p[0]))+10;
  const back=Math.min(...v,...cutUV.map(p=>p[1]))-10,front=Math.max(...v,...cutUV.map(p=>p[1]))+10;
  const cutPath=options.localFollow||options.clearance>0?cutUV.map(([u,v])=>[x+u*c+v*s,y-u*s+v*c]):(options.centerPath??path);
  const matrix=new T.Matrix3().set(
    c/(right-left),-s/(right-left),(-c*x+s*y-left)/(right-left),
    s/(front-back),c/(front-back),(-s*x-c*y-back)/(front-back),
    0,0,1
  );
  return {matrix,uv:cutUV,cutPath,left,right,back,front,c,s};
}

export function createSection(group,model,datum,{resolution,material:style,bottomMargin=220,clearance=0,smoothing=8,step=1,localFollow=false,maxClearance=3.5}){
  const matrix=new T.Matrix3();
  const limestone=style==='limestone';
  const material=limestone?limestoneMaterial():new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide});
  const wall=new T.Mesh(new T.BufferGeometry(),material);
  wall.visible=false;group.add(wall);
  let source,mask,resolveCenterline;
  function build(path){
    source=path;
    const frame=sectionFrame(path,{clearance,smoothing,step,localFollow,maxClearance,centerPath:resolveCenterline?.(path)}),{left,right,back,front,c,s,uv,cutPath}=frame;
    matrix.copy(frame.matrix);
    if(limestone)material.uniforms.axis.value.set(c,s);
    // Extend both ends to opposite edges. Clamped texture edges continue
    // the cut beyond the station bounds without stretching the survey.
    const canvas=document.createElement('canvas');
    const w=canvas.width=resolution,h=canvas.height=Math.max(256,Math.min(resolution,Math.ceil(resolution*(front-back)/(right-left))));
    const ctx=canvas.getContext('2d');
    const X=u=>(u-left)*w/(right-left),Y=v=>(v-back)*h/(front-back);
    ctx.fillStyle='black';ctx.fillRect(0,0,w,h);
    ctx.fillStyle='white';ctx.beginPath();ctx.moveTo(0,Y(uv[0][1]));
    for(const [u,v] of uv)ctx.lineTo(X(u),Y(v));
    ctx.lineTo(w,Y(uv.at(-1)[1]));ctx.lineTo(w,h);ctx.lineTo(0,h);ctx.closePath();
    ctx.fill('evenodd');
    const rgba=ctx.getImageData(0,0,w,h).data,field=new Uint8Array(w*h);
    for(let i=0;i<field.length;i++)field[i]=rgba[4*i];
    mask?.dispose();
    mask=new T.DataTexture(field,w,h,T.RedFormat);
    mask.unpackAlignment=1;mask.magFilter=mask.minFilter=T.LinearFilter;mask.needsUpdate=true;

    // Use the exact same cut geometry for the wall and the terrain mask.
    const positions=[],colors=[],indices=[];
    const base=Math.min(...path.map(p=>p[2]))-datum-bottomMargin;
    const topColor=new T.Color(0xd3c1a4),bottomColor=new T.Color(0x806856);
    let previous=-1;
    function sample(x,y){
      const z=model.sample(x,y);
      if(z===null||z-datum<=base){previous=-1;return;}
      const k=positions.length/3;
      positions.push(x,z-datum,-y,x,base,-y);
      if(limestone)colors.push(1,1,1,0,0,0);
      else colors.push(...topColor.toArray(),...bottomColor.toArray());
      if(previous>=0)indices.push(previous,k,previous+1,k,k+1,previous+1);
      previous=k;
    }
    const reach=Math.hypot(model.outer?.cols*model.outer?.step||model.local.width,model.outer?.rows*model.outer?.step||model.local.height);
    const a=cutPath[0],b=cutPath.at(-1);
    for(let d=Math.ceil(reach/5)*5;d>0;d-=5)sample(a[0]-d*c,a[1]+d*s);
    sample(a[0],a[1]);
    for(let i=1;i<cutPath.length;i++){
      const p=cutPath[i-1],q=cutPath[i],dx=q[0]-p[0],dy=q[1]-p[1];
      const count=Math.ceil(Math.hypot(dx,dy)/4);
      for(let k=1;k<=count;k++)sample(p[0]+dx*k/count,p[1]+dy*k/count);
    }
    for(let d=5;d<reach;d+=5)sample(b[0]+d*c,b[1]-d*s);
    wall.geometry.dispose();wall.geometry=new T.BufferGeometry();
    wall.geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    wall.geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    wall.geometry.setIndex(indices);
  }
  return {matrix,get mask(){return mask;},
    setCenterline(resolve){resolveCenterline=resolve;source=null;},
    update(active,path,opacity){
      wall.visible=active;
      if(!active)return;
      if(source!==path)build(path);
      if(limestone)material.uniforms.opacity.value=opacity;
      material.opacity=opacity;material.transparent=opacity<1;
    },
    dispose(){mask?.dispose();wall.geometry.dispose();material.dispose();group.remove(wall);}
  };
}
