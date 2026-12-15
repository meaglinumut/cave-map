import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {registerHooks} from 'node:module';
import {setTimeout} from 'node:timers/promises';
import {adaptSurvey,geographicFrame,mercator,unmercator} from '../viewer/core/data.js';
import {createTrail} from '../viewer/core/trail.js';

const root=new URL('../',import.meta.url);
const json=async(path)=>JSON.parse(await readFile(new URL(path,root),'utf8'));
const manifest=await json('viewer/data/kopek/manifest.json');
const data=adaptSurvey(await json('kopek.json'));
const localGrid=manifest.terrain.localGrid;
const bounds=[localGrid.west,localGrid.north-localGrid.height,localGrid.west+localGrid.width,localGrid.north];
assert.ok(manifest.imagery.original.boundsLocal.every((value,i)=>Math.abs(value-bounds[i])<1e-8));
for(const url of manifest.imagery.original.quadrants){
  assert.equal((await readFile(new URL(url,new URL('viewer/data/kopek/manifest.json',root)))).toString('ascii',8,12),'WEBP');
}
const caves=await json('viewer/data/kopek/bolkar-caves.geojson');
assert.equal(caves.features.length,24);
assert.ok(caves.features.every(feature=>feature.geometry.type==='Point'&&feature.properties.name!=='Köpek Düdeni'));
const frame=geographicFrame(manifest.frame);
for(const station of data.stations){
  const xyz=frame.toLocal(station.lon,station.lat);
  assert.ok(Math.hypot(xyz[0]-station.point[0],xyz[1]-station.point[1])<.5);
  const roundtrip=frame.toGeo(...xyz);
  assert.ok(Math.hypot(roundtrip[0]-station.lon,roundtrip[1]-station.lat)<1e-9);
  assert.ok(Math.hypot(...unmercator(...mercator(...roundtrip)).map((v,i)=>v-roundtrip[i]))<1e-9);
}
const trail=createTrail(data,manifest.survey);
assert.equal(trail.stations.length,47);
assert.equal(trail.at(0).station.id,'0');
assert.equal(trail.at(Infinity).station.id,'46');
assert.ok(trail.length>235&&trail.length<237);
assert.notDeepEqual(trail.at(1).point,trail.at(2).point);
const route=await json('viewer/data/kopek/route.geojson');
const [line,camp]=route.features;
assert.equal(line.geometry.coordinates.length,829);
assert.deepEqual(line.geometry.coordinates[0],camp.geometry.coordinates);
assert.deepEqual(line.geometry.coordinates.at(-1).slice(0,2),[34.568707,37.399692]);
const osm=await json('viewer/data/kopek/osm.geojson');
assert.equal(osm.features.find(feature=>feature.properties.name==='Pilottepe')?.properties.symbol,'summit');
assert.equal(osm.features.filter(feature=>feature.properties.symbol==='water').length,2);
assert.equal(camp.properties.symbol,'tent');
assert.equal(manifest.survey.entranceLabel,'Köpek Düdeni');
for(const [id,name] of [[28978253,'Karagöl'],[279680893,'Çiniligöl']]){
  const lake=osm.features.find(feature=>feature.properties.osmId===id);
  assert.equal(lake.properties.name,name);
  assert.equal(lake.geometry.type,'Polygon');
  assert.equal(lake.properties.license,'ODbL-1.0');
  assert.deepEqual(lake.geometry.coordinates[0][0],lake.geometry.coordinates[0].at(-1));
}

const three=new URL('../viewer/core/vendor/three.module.min.js',import.meta.url).href;
registerHooks({resolve(specifier, context, next){return specifier==='three'?{url:three,shortCircuit:true}:next(specifier,context);}});
const {branchRoutes,fitView}=await import('../viewer/core/branches.js');
const {sectionAzimuth}=await import('../viewer/core/section.js');
const configured=adaptSurvey(await json('kopek.json'),manifest.survey);
const fullTrail=branchRoutes(configured,manifest.survey);
assert.equal(fullTrail.length,trail.length);
assert.equal(configured.main.length,data.main.length);
assert.equal(configured.edges.length,57);
assert.equal(manifest.imagery.baseZoom,15);
assert.equal(manifest.navigation.orthographic,true);
assert.deepEqual(configured.sections.map(item=>item.end),['46','52','5a','15a2','21a']);
const {elevationModel}=await import('../viewer/core/terrain.js');
const {imageryCache}=await import('../viewer/core/imagery.js');
const browserFetch=globalThis.fetch;
globalThis.fetch=async(url)=>new Response(await readFile(new URL(url)));
const model=await elevationModel(manifest.terrain,data,new URL('viewer/data/kopek/manifest.json',root),assert.fail);
for(const part of configured.sections){
  assert.equal(part.trail.stations[0].id,'0');
  assert.equal(part.trail.stations.at(-1).id,part.end);
  const fit=fitView(manifest,configured,model,part,'section',sectionAzimuth(part.sectionPath));
  assert.ok(fit.target.every(Number.isFinite));
  assert.ok(part.edges.every(([a,b])=>configured.edges.some(pair=>pair.includes(a)&&pair.includes(b))));
}
assert.equal(model.outer.rows,335);
assert.equal(model.outer.product,'alos');
assert.equal(model.outer.vertical,'EGM96');
assert.ok(model.outer.overlap.rmse<2);
assert.ok(Number.isFinite(model.sample(-4900,4900)));
assert.ok(Number.isFinite(model.sample(0,0)));
assert.ok(Math.abs(model.sample(0,0)-data.stations[0].surface)<4);
assert.equal(model.sample(-5100,5100),null);

const oldStorage=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:()=>null}});
globalThis.createImageBitmap=async()=>({width:256,height:256,close(){}});
const requests=[];
globalThis.fetch=async(url)=>{requests.push(url);return new Response('tile',{status:url.includes('/18/')?404:200});};
const provider={url:'https://tiles.invalid/{z}/{x}/{y}',minZoom:16,maxZoom:18};
const cache=imageryCache({provider:'test',providers:{test:provider}},()=>{},8);
const tile={z:18,x:32,y:48};
cache.begin();assert.equal(cache.find(tile),null);cache.end();
await setTimeout(20);
cache.begin();const parent=cache.find(tile);cache.end();
assert.equal(parent.z,17);assert.equal(parent.scale,.5);
const {LinearMipmapLinearFilter}=await import('three');
assert.equal(parent.texture.minFilter,LinearMipmapLinearFilter);
assert.equal(parent.texture.generateMipmaps,true);assert.equal(parent.texture.anisotropy,8);
assert.ok(requests.some(url=>url.includes('/18/')));
assert.equal(requests.filter(url=>url.includes('/18/')).length,1);
cache.dispose();globalThis.fetch=browserFetch;
if(oldStorage)Object.defineProperty(globalThis,'sessionStorage',oldStorage);else delete globalThis.sessionStorage;
delete globalThis.createImageBitmap;
console.log(`PASS: five connected sections, four original imagery quadrants, ${caves.features.length} Bolkar cave points, ${data.stations.length} station transforms, ${trail.stations.length} trail stations, 829 KMZ vertices, lakes, hybrid DEM and failed-child imagery fallback.`);
