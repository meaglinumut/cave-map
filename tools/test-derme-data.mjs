import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {adaptSurvey,geographicFrame} from '../viewer/core/data.js';
import {connectedTrail} from '../viewer/core/trail.js';

const base=new URL('../viewer/data/derme/',import.meta.url);
const bytes=name=>readFileSync(new URL(name,base));
const json=name=>JSON.parse(bytes(name));
const cfg=json('manifest.json'), raw=json(cfg.survey.url), data=adaptSurvey(raw,cfg.survey);
const frame=geographicFrame(cfg.frame);
const edgeCount=data.edges.length;
assert.equal(data.stations.length,80);
assert.equal(edgeCount,79);
assert.equal(new Set(data.edges.map(([a,b])=>[Math.min(a,b),Math.max(a,b)].join(','))).size,79);
const main=connectedTrail(data,data.edges,[cfg.survey.entranceId,cfg.survey.destinationId]);
assert.ok(Math.abs(main.length-386.18)<.002);
assert.equal(main.at(main.length).station.id,'y:50');
for(const p of data.parts)assert.ok(connectedTrail(data,p.edges,p.path).length>0);
for(const s of data.stations){
  const xy=frame.toLocal(s.lon,s.lat);
  assert.ok(Math.hypot(xy[0]-s.point[0],xy[1]-s.point[1])<.001);
}
const dem=bytes(cfg.terrain.gridUrl),g=cfg.terrain.localGrid;
assert.equal(dem.length,g.cols*g.rows*2);
const read=(r,c)=>dem.readInt16LE((r*g.cols+c)*2);
function sample(x,y){
  const u=(x-g.west)*g.cols/g.width-.5,v=(g.north-y)*g.rows/g.height-.5;
  const c=Math.floor(u),r=Math.floor(v),a=u-c,b=v-r;
  const z=[read(r,c),read(r,c+1),read(r+1,c),read(r+1,c+1)];
  assert.ok(z.every(h=>h!==cfg.terrain.gridNoData));
  return (z[0]*(1-a)+z[1]*a)*(1-b)+(z[2]*(1-a)+z[3]*a)*b;
}
for(const s of data.stations)assert.ok(Math.abs(sample(...s.point.slice(0,2))-s.surface)<.001);
assert.equal(data.stations.filter(s=>sample(...s.point.slice(0,2))<s.point[2]).length,4);
const caves=json(cfg.caves),camp=json(cfg.camp),points=json('source-points.geojson');
assert.equal(caves.features.length,25);
assert.equal(camp.features.length,1);
assert.equal(points.features.length,27);
assert.equal(camp.features[0].properties.name,'2025 Kamp');
assert.ok(!caves.features.some(f=>f.properties.name==='DERME 2'));
for(const f of [...caves.features,...camp.features])assert.ok(Number.isFinite(sample(...frame.toLocal(...f.geometry.coordinates.slice(0,2)))));
const mesh=bytes(cfg.survey.mesh),n=cfg.survey.meshVertices*3;
assert.equal(mesh.length,n*4+352328*12);
for(let j=0;j<n;j++)assert.ok(Number.isFinite(mesh.readFloatLE(j*4)));
for(let j=n*4;j<mesh.length;j+=4)assert.ok(mesh.readUInt32LE(j)<cfg.survey.meshVertices);
for(const [name,hash] of Object.entries({'model.bin':'6ea00acdc66037dfcba282f08c797c3a426ce3eb6cfc1ae99ddef29ffa97b665','terrain.i16':'e5f61e585a823485cc1822fe5722d135e71022ed5c43b1603dde7b6286dd2853'}))assert.equal(createHash('sha256').update(bytes(name)).digest('hex'),hash);
console.log('Derme data checks passed: 80 stations, 79 legs, 25 other cave points, one camp, mesh and terrain checksums.');
