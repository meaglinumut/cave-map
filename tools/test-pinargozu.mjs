import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {registerHooks} from 'node:module';
import {adaptSurvey,geographicFrame,mercator,unmercator,decodeStream} from '../viewer/core/data.js';

import {connectedTrail} from '../viewer/core/trail.js';
const base=new URL('../viewer/data/pinargozu/manifest.json',import.meta.url);
const url=p=>new URL(p,base),read=path=>readFile(path);
const config=JSON.parse(await read(base)),s=config.survey;
const data=adaptSurvey(JSON.parse(await read(url(s.url))),s);
const three=new URL('../viewer/core/vendor/three.module.min.js',import.meta.url).href;
registerHooks({resolve(name,ctx,next){return name==='three'?{url:three,shortCircuit:true}:next(name,ctx);}});
const {branchRoutes,fitView}=await import('../viewer/core/branches.js');
const {profileBounds}=await import('../viewer/core/profile.js');
const {sectionFrame,sectionAzimuth}=await import('../viewer/core/section.js');
const {elevationModel}=await import('../viewer/core/terrain.js');
const frame=geographicFrame(config.frame),model=await elevationModel(config.terrain,data,base,assert.fail);
const route=branchRoutes(data,s);
assert.equal(data.stations.length,1268);
assert.equal(data.edges.length,1275);
assert.equal(data.parts.length,14);
assert.equal(data.marks.length,7);
assert.equal(route.stations.at(-1).id,'AK1:127');
assert.equal(route.stations[0].id,'G:0');
assert.throws(()=>connectedTrail(data,data.parts[2].edges,['5','130']));
assert.equal(data.sections.length,10);
assert.deepEqual(data.sections.slice(0,5).map(p=>p.end),['AK1:127','K1:125','K1:51A67WS','18M:180','62A:46']);
for(const part of [null,...data.parts,...data.sections]){
  const trail=part?part.trail:route;
  if(part?.fromEntrance){
    assert.equal(trail.stations[0].id,config.survey.entranceId);
    assert.equal(trail.stations.at(-1).id,part.end);
    assert.equal(part.strokes.flatMap(p=>p.edges).length,part.edges.length);
    assert.equal(part.indices.size,trail.stations.length);
  }
  const lines=part?.lines??data.lines;
  const [west,south,east,north]=profileBounds(lines,config.terrain.profileBuffer,config.terrain.extent);
  const xs=lines.filter(Boolean).map(p=>p[0]),ys=lines.filter(Boolean).map(p=>p[1]);
  assert.deepEqual([west,south,east,north],[Math.min(...xs)-200,Math.min(...ys)-200,Math.max(...xs)+200,Math.max(...ys)+200]);
  const fit=fitView(config,data,model,part,'profile');
  assert.ok(fit.width>0&&fit.height>0&&fit.target.every(Number.isFinite));
  if(!trail){assert.equal(part.name,'Yan kollar');continue;}
  const path=part?.sectionPath??data.main;
  const {uv,c,s}=sectionFrame(path);
  const cutFit=fitView(config,data,model,part,'section',sectionAzimuth(path));
  assert.equal(cutFit.elevation,config.views.section.elevation);
  assert.ok(uv.at(-1)[0]>0&&Math.abs(uv.at(-1)[1])<1e-8);
  for(let k=0;k<path.length;k++){
    const [u,v]=uv[k];
    assert.ok(Math.hypot(path[0][0]+u*c+v*s-path[k][0],path[0][1]-u*s+v*c-path[k][1])<1e-8);
  }
  const edges=part?.fromEntrance?data.edges:part?.edges??data.edges;
  trail.stations.slice(1).forEach((station,i)=>{
    const a=data.stations.indexOf(trail.stations[i]),b=data.stations.indexOf(station);
    assert.ok(edges.some(edge=>edge.includes(a)&&edge.includes(b)));
  });
  assert.ok(trail.at(trail.length/2).point.every(Number.isFinite));
}
const endpoint=data.sections[2].trail.at(Infinity).point;
const z=model.sample(endpoint[0],endpoint[1]);
assert.deepEqual([endpoint[2],z,z-endpoint[2]].map(v=>v.toFixed(2)),['1726.54','1774.46','47.92']);
const above=[],errors=[];
for(const {id,point:[x,y,z],lon,lat} of data.stations){
  const [u,v]=frame.toLocal(lon,lat);
  errors.push(Math.hypot(x-u,y-v));
  const [a,b]=frame.toLocal(...unmercator(...mercator(...frame.toGeo(x,y))));
  assert.ok(Math.hypot(a-x,b-y)<.0001);
  const h=model.sample(x,y);
  assert.notEqual(h,null);
  if(h<z)above.push([id,z-h]);
}
assert.ok(Math.max(...errors)<.001);
assert.deepEqual(above.map(p=>p[0]),['G:0','1']);
const north=mercator(...frame.toGeo(0,1170)),south=mercator(...frame.toGeo(0,-4310));
assert.ok(north[1]<south[1]);
assert.ok(Math.abs(frame.toGeo(-3610,1170)[0]-31.26816500679774)<1e-9);
const mesh=s.mesh,vertices=new Float32Array((await decodeStream(mesh.vertices,mesh.vertexCount,url,read)).buffer);
const indices=await decodeStream(mesh.triangles,mesh.triangleCount,url,read);
assert.ok(indices.every(i=>i<mesh.vertexCount));
let exposed=0,maximum=0,range=0,legsAbove=0;
for(let i=0;i<vertices.length;i+=3){
  const x=vertices[i],y=vertices[i+1],z=vertices[i+2],h=model.sample(x,y);
  assert.ok(Number.isFinite(h)&&Number.isFinite(z));
  if(z>h){exposed++;maximum=Math.max(maximum,z-h);range=Math.max(range,Math.hypot(x,y));}
}
for(const [a,b] of data.edges){
  const p=data.stations[a].point,q=data.stations[b].point;
  const count=Math.ceil(Math.hypot(...p.map((v,i)=>v-q[i]))/.5);
  let outside=false;
  for(let i=0;i<=count;i++){
    const [x,y,z]=p.map((v,k)=>v+(q[k]-v)*i/count);
    if(z>model.sample(x,y))outside=true;
  }
  if(outside)legsAbove++;
}
console.log({route:route.length,maxError:Math.max(...errors),above,legsAbove,exposed,maximum,range});

const {imageryCache}=await import('../viewer/core/imagery.js');
Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:()=>null}});
globalThis.createImageBitmap=async()=>({width:256,height:256,close(){}});
const requests=[];
globalThis.fetch=async url=>{requests.push(url);return new Response('tile',{status:url.includes('/16/')?404:200});};
const cache=imageryCache(config.imagery,()=>{},16);
const parent={z:15,x:19233,y:12674},child={z:16,x:38467,y:25348};
cache.begin();cache.request(parent);cache.end();
await new Promise(resolve=>setImmediate(resolve));
cache.begin();
const baseTile=cache.find(parent);
assert.equal(baseTile.z,15);
const inherited=cache.find(child);
assert.equal(inherited.texture,baseTile.texture);
assert.deepEqual([inherited.x,inherited.y,inherited.scale],[.5,.5,.5]);
cache.end();
await new Promise(resolve=>setImmediate(resolve));
for(let i=0;i<200;i++){
  cache.begin();
  if(i%2)assert.equal(cache.find(child).texture,baseTile.texture);
  cache.end();
}
assert.equal(requests.length,2);
cache.dispose();
console.log('PASS: measured routes, grid, model, profile fits and resident parent on failed refinement');
