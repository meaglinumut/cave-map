import {Vector3} from 'three';
import {format} from './data.js';

// One local east/north rectangle per selection. Its geographic footprint
// remains fixed while the orthographic camera rotates.
export function profileBounds(points,margin,extent){
  let west=Infinity,south=Infinity,east=-Infinity,north=-Infinity;
  for(const point of points){
    if(!point)continue;
    west=Math.min(west,point[0]);east=Math.max(east,point[0]);
    south=Math.min(south,point[1]);north=Math.max(north,point[1]);
  }
  return [Math.max(extent[0],west-margin),Math.max(extent[1],south-margin),
    Math.min(extent[2],east+margin),Math.min(extent[3],north+margin)];
}

const steps=[1,2,5,10,20,25,50,100,200,500,1000];
export function profileOverlay(viewport,datum,survey,elevation,world,signedGap=false) {
  const canvas=document.createElement('canvas');canvas.className='profile-axis';canvas.hidden=true;viewport.append(canvas);
  const ctx=canvas.getContext('2d');
  const point=new Vector3();
  function sampleLine(a,b){
    const count=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/3));
    return Array.from({length:count+1},(_,i)=>{
      const x=a[0]+(b[0]-a[0])*i/count,y=a[1]+(b[1]-a[1])*i/count,z=elevation.sample(x,y);
      return z===null?null:world([x,y,z]);
    });
  }
  let surface=[],source;
  return (active,camera,width,height,azimuth,focus,lines=survey.lines) => {
    canvas.hidden=!active;
    if(!active)return;
    if(source!==lines){
      source=lines;surface=[];
      for(let i=1;i<lines.length;i++)if(lines[i-1]&&lines[i])surface.push(sampleLine(lines[i-1],lines[i]));
    }
    const dpr=Math.min(devicePixelRatio,2);
    if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);}
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
    ctx.font='11px Arial';ctx.fillStyle='#4d6274';ctx.strokeStyle='#dbe2e5';
    const span=camera.right-camera.left, scale=width/span, step=steps.find(n=>n*scale>=48)??1000;
    point.set(0,0,0).project(camera);
    const ox=(point.x+1)*width/2,oy=(1-point.y)*height/2;
    const left=44,right=width-38,top=width>930?25:112,bottom=Math.max(top+20,height-60);
    for(let value=Math.ceil((left-ox)/scale/step)*step;ox+value*scale<right;value+=step){
      const x=ox+value*scale;ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,bottom);ctx.stroke();ctx.fillText(format(value),x+2,bottom+13);
    }
    for(let z=Math.ceil((datum+(oy-bottom)/scale)/step)*step;oy-(z-datum)*scale>top;z+=step){
      const y=oy-(z-datum)*scale;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.fillText(format(z),5,y-2);
    }
    ctx.fillText('Girişten yatay izdüşüm (m)',left,bottom+29);
    const project=p=>{point.copy(p).project(camera);return [(point.x+1)*width/2,(1-point.y)*height/2];};
    ctx.lineWidth=1.9;ctx.strokeStyle='#34776e';ctx.beginPath();
    for(const segment of surface){
      let started=false;
      for(const p of segment){
        if(!p){started=false;continue;}
        ctx[started?'lineTo':'moveTo'](...project(p));started=true;
      }
    }
    ctx.stroke();
    if(focus){
      const p=focus.point,z=elevation.sample(...p.slice(0,2));
      if(z!==null){
        const a=project(world(p)),b=project(world([p[0],p[1],z]));
        ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.setLineDash([4,3]);ctx.strokeStyle='#9b3c29';ctx.lineWidth=1.6;ctx.stroke();ctx.setLineDash([]);
        for(const [x,y] of [a,b]){ctx.beginPath();ctx.arc(x,y,3.7,0,Math.PI*2);ctx.fillStyle='#9b3c29';ctx.fill();}
        if(b[0]>=0&&b[0]<=width&&b[1]>=0&&b[1]<=height){
          const text=`${format(signedGap?z-p[2]:Math.abs(z-p[2]),2)} m`;
          ctx.font='600 13px Arial';
          const w=ctx.measureText(text).width+20,h=25;
          const x=Math.max(5,Math.min(width-w-5,b[0]-w/2)),y=Math.max(4,b[1]-h-9);
          ctx.fillStyle='#fffffff5';ctx.beginPath();ctx.roundRect(x,y,w,h,7);ctx.fill();
          ctx.fillStyle='#143f5b';ctx.textBaseline='middle';ctx.fillText(text,x+10,y+h/2);ctx.textBaseline='alphabetic';
        }
      }
    }
    ctx.lineWidth=1;
  };
}
