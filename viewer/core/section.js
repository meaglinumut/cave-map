import * as T from 'three';
import {limestoneMaterial} from './limestone.js';

// Fixed section plane orientation per measured route. With +v towards
// the initial camera, retain the terrain on the -v side when orbiting.
export function sectionAzimuth(path){
  const a=path[0],b=path.at(-1);
  return (Math.atan2(a[1]-b[1],b[0]-a[0])*180/Math.PI+360)%360;
}

export function sectionFrame(path){
  const [x,y]=path[0],az=sectionAzimuth(path)*Math.PI/180;
  const c=Math.cos(az),s=Math.sin(az);
  const uv=path.map(([a,b])=>[(a-x)*c-(b-y)*s,(a-x)*s+(b-y)*c]);
  const u=uv.map(p=>p[0]),v=uv.map(p=>p[1]);
  const left=Math.min(...u)-10,right=Math.max(...u)+10;
  const back=Math.min(...v)-10,front=Math.max(...v)+10;
  const matrix=new T.Matrix3().set(
    c/(right-left),-s/(right-left),(-c*x+s*y-left)/(right-left),
    s/(front-back),c/(front-back),(-s*x-c*y-back)/(front-back),
    0,0,1
  );
  return {matrix,uv,left,right,back,front,c,s};
}

export function createSection(group,model,datum,{resolution,material:style,bottomMargin=220}){
  const matrix=new T.Matrix3();
  const limestone=style==='limestone';
  const material=limestone?limestoneMaterial():new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide});
  const wall=new T.Mesh(new T.BufferGeometry(),material);
  wall.visible=false;group.add(wall);
  let source,mask;
  function build(path){
    source=path;
    const frame=sectionFrame(path),{left,right,back,front,c,s,uv}=frame;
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

    // Construct one wall exactly on the survey XY, never on offset banks.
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
    const a=path[0],b=path.at(-1);
    for(let d=Math.ceil(reach/5)*5;d>0;d-=5)sample(a[0]-d*c,a[1]+d*s);
    sample(a[0],a[1]);
    for(let i=1;i<path.length;i++){
      const p=path[i-1],q=path[i],dx=q[0]-p[0],dy=q[1]-p[1];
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
