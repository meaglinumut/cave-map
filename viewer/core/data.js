import {ellipsoidFrame} from './geodesy.js';

export async function read(url, type = 'json', options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`${response.status} · ${new URL(url).pathname.split('/').at(-1)}`);
  return response[type]();
}

const radians = Math.PI / 180;
export function geographicFrame({ longitude, latitude, radius, projection }) {
  if(projection==='aeqd-wgs84')return ellipsoidFrame(longitude,latitude);
  const lon0 = longitude * radians, lat0 = latitude * radians;
  const cos0 = Math.cos(lat0), sin0 = Math.sin(lat0);
  return {
    toLocal(lon, lat) {
      const phi = lat * radians, dl = lon * radians - lon0;
      const cosine = Math.max(-1, Math.min(1, sin0 * Math.sin(phi) + cos0 * Math.cos(phi) * Math.cos(dl)));
      const angle = Math.acos(cosine), scale = angle ? radius * angle / Math.sin(angle) : radius;
      return [scale * Math.cos(phi) * Math.sin(dl), scale * (cos0 * Math.sin(phi) - sin0 * Math.cos(phi) * Math.cos(dl))];
    },
    toGeo(x, y) {
      const d = Math.hypot(x, y);
      if (!d) return [longitude, latitude];
      const sin = Math.sin(d / radius), cos = Math.cos(d / radius);
      return [(lon0 + Math.atan2(x * sin, d * cos0 * cos - y * sin0 * sin)) / radians,
        Math.asin(cos * sin0 + y * sin * cos0 / d) / radians];
    }
  };
}

export function mercator(lon, lat) {
  return [.5 + lon / 360, .5 - Math.asinh(Math.tan(lat * radians)) / (2 * Math.PI)];
}
export function unmercator(x, y) {
  return [(x - .5) * 360, Math.atan(Math.sinh((.5 - y) * 2 * Math.PI)) / radians];
}

export function adaptSurvey(data, config) {
  const stations = data.stations.map(([id, surface, gap, lat, lon], i) => ({id, surface, gap, lat, lon, point: data[2][i]}));
  if(!config?.branches){
    const survey={stations,grid:data.z,lines:data[1],main:data[6]};
    if(!config?.sections)return survey;
    // Legacy line streams use XYZ coordinates and null separators.
    // Resolve each leg to a unique measured station pair, never by order.
    const edges=[];
    let previous=null;
    for(const p of survey.lines){
      if(!p){previous=null;continue;}
      const matches=[];
      stations.forEach(({point},i)=>{
        if(Math.hypot(...p.map((v,j)=>v-point[j]))<.001)matches.push(i);
      });
      if(matches.length!==1)throw Error('Kesit hattı istasyonu doğrulanamadı');
      const i=matches[0];
      if(previous!==null)edges.push([previous,i]);
      previous=i;
    }
    const part={edges,lines:survey.lines,color:'#143f5b',indices:new Set(edges.flat())};
    return {...survey,edges,parts:[part]};
  }
  const parts=[...config.branches,...config.minor].map((item,index)=>{
    const minor=index>=config.branches.length;
    const edges=minor?data.minor[index-config.branches.length]:data.branches[index];
    const indices=new Set(edges.flat());
    const lines=edges.flatMap(([a,b])=>[stations[a].point,stations[b].point,null]);
    return {...item,minor,name:item.name??'Yan kol · '+item.path[0],color:item.color??config.minorColor,indices,edges,lines};
  });
  const lines=parts.filter(p=>!p.minor).flatMap(p=>p.lines);
  return {stations,grid:data.z,lines,parts,edges:data.branches.flat(),walls:data.walls,marks:data.marks};
}

// The two files per stream are consecutive gzip fragments, with byte
// planes of delta-coded XYZ float bits (or triangle indices).
export async function decodeStream(paths, count, url, load=read){
  const chunks=await Promise.all(paths.map(p=>load(url(p),'arrayBuffer')));
  const stream=new Blob(chunks).stream().pipeThrough(new DecompressionStream('gzip'));
  const bytes=new Uint8Array(await new Response(stream).arrayBuffer()), n=count*3;
  if(bytes.length!==4*n)throw Error('Model veri boyutu hatalı');
  const result=new Uint32Array(n);
  for(let axis=0;axis<3;axis++){
    let value=0;
    for(let j=0;j<count;j++){
      const i=axis*count+j;
      value=(value+(bytes[i]|bytes[i+n]<<8|bytes[i+n*2]<<16|bytes[i+n*3]<<24))>>>0;
      result[3*j+axis]=value;
    }
  }
  return result;
}

export async function loadVolume(config,url){
  const m=config.mesh;
  if(typeof m==='string'){
    const bytes=await read(url(m),'arrayBuffer'),n=config.meshVertices*3;
    if(bytes.byteLength<=n*4||(bytes.byteLength-n*4)%12)throw Error('Hacim modeli biçimi geçersiz');
    return [new Float32Array(bytes,0,n),new Uint32Array(bytes,n*4)];
  }
  const [vertices,indices]=await Promise.all([decodeStream(m.vertices,m.vertexCount,url),decodeStream(m.triangles,m.triangleCount,url)]);
  return [new Float32Array(vertices.buffer),indices];
}

export function format(value, digits = 0) {
  return value.toLocaleString('tr-TR', {minimumFractionDigits: digits, maximumFractionDigits: digits});
}
