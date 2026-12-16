import * as T from 'three';
import {profileBounds} from './profile.js';
import {createSection} from './section.js?v=derme-centerline-5';
import {read, mercator, unmercator} from './data.js';
import {imageryCache, filterImagery} from './imagery.js';

function bilinear(values, cols, rows, x, y, missing) {
  if (x < 0 || y < 0 || x > cols - 1 || y > rows - 1) return null;
  const i = Math.min(cols-2, Math.floor(x)), j = Math.min(rows-2, Math.floor(y));
  const a = x-i, b = y-j;
  const samples = [values[j*cols+i], values[j*cols+i+1], values[(j+1)*cols+i], values[(j+1)*cols+i+1]];
  if (samples.some(value => !Number.isFinite(value) || value === missing)) return null;
  return (samples[0]*(1-a)+samples[1]*a)*(1-b)+(samples[2]*(1-a)+samples[3]*a)*b;
}

export async function elevationModel(config, survey, base, report) {
  const local = config.localGrid;
  let outer, heights;
  if (config.outer) {
    try {
      const url = new URL(config.outer,base);
      outer = await read(url);
      const bytes = await read(new URL(outer.data,url),'arrayBuffer');
      heights = new Int16Array(bytes);
      if (heights.length !== outer.cols*outer.rows) throw new Error('Beklenmeyen DEM örnek sayısı');
    } catch(error) { outer = null; report(`Geniş alan DEM’i açılamadı · ${error.message}`); }
  }
  return {outer, local, sample(x,y) {
    const core = bilinear(survey.grid,local.cols,local.rows,(x-local.west)*local.cols/local.width-.5,(local.north-y)*local.rows/local.height-.5);
    const distant = outer ? bilinear(heights,outer.cols,outer.rows,(x-outer.west)/outer.step,(outer.north-y)/outer.step,outer.nodata) : null;
    if (core === null || distant === null) return core ?? distant;
    const edge = Math.min(x-local.west,local.west+local.width-x,local.north-y,y-local.north+local.height);
    let t = Math.max(0,Math.min(1,(edge-Math.max(local.width/local.cols,local.height/local.rows))/config.feather));
    t = t*t*(3-2*t);
    return distant+(core-distant)*t;
  }};
}

const vertexShader = `varying vec2 vUv; varying vec2 localUv; varying vec3 vertex; varying vec3 n;
attribute vec2 overlayUv;
void main(){vUv=uv;localUv=overlayUv;vertex=position;n=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
const fragmentShader = `varying vec2 vUv; varying vec2 localUv; varying vec3 vertex; varying vec3 n;
uniform sampler2D parentPhoto,cutMask;
uniform vec3 parentUv;
uniform mat3 cutFrame;
uniform vec4 profileRect;
uniform float detail,cut;
uniform sampler2D photo,overlay,originalNW,originalNE,originalSW,originalSE;
uniform vec3 photoUv,orthoUv; uniform vec4 originalBounds,originalReady;
uniform float satellite,localImage,tiledOrtho,relief,contours,opacity,zMin,zRange,datum;
void main(){
  if(cut>1.5){
    vec2 xy=vec2(vertex.x,-vertex.z);
    if(any(lessThan(xy,profileRect.xy))||any(greaterThan(xy,profileRect.zw)))discard;
  }else if(cut>.5){
    vec2 st=(cutFrame*vec3(vertex.x,-vertex.z,1.)).xy;
    if(texture2D(cutMask,st).r>.5)discard;
  }
  float light=dot(normalize(n),normalize(vec3(-.65,.78,-.32)));
  float r=clamp((vertex.y+datum-zMin)/zRange,0.,1.)*6.;
  vec3 ramp=mix(vec3(161.,105.,40.),vec3(189.,146.,90.),min(r,1.));
  ramp=mix(ramp,vec3(214.,189.,141.),clamp(r-1.,0.,1.));
  ramp=mix(ramp,vec3(237.,234.,194.),clamp(r-2.,0.,1.));
  ramp=mix(ramp,vec3(181.,200.,184.),clamp(r-3.,0.,1.));
  ramp=mix(ramp,vec3(121.,167.,172.),clamp(r-4.,0.,1.));
  ramp=mix(ramp,vec3(40.,135.,161.),clamp(r-5.,0.,1.));
  vec3 shaded=pow(clamp(ramp/255.*(.64+.52*light),0.,1.),vec3(2.2));
  vec3 col=relief>.5?shaded:vec3(.20,.25,.27)*(.76+.3*light);
  if(satellite>.5){col=texture2D(photo,photoUv.xy+vUv*photoUv.z).rgb; if(detail<1.)col=mix(texture2D(parentPhoto,parentUv.xy+vUv*parentUv.z).rgb,col,detail); if(relief>.5)col*=.83+.24*light;}
  vec2 originalUV=(vec2(vertex.x,-vertex.z)-originalBounds.xy)/originalBounds.zw;
  if(all(greaterThanEqual(originalUV,vec2(0.)))&&all(lessThanEqual(originalUV,vec2(1.)))){
    bool east=originalUV.x>=.5,north=originalUV.y>=.5;
    vec2 uv=clamp(originalUV*2.-vec2(east?1.:0.,north?1.:0.),0.,1.);
    if(north&&east&&originalReady.y>.5)col=texture2D(originalNE,uv).rgb;
    else if(north&&!east&&originalReady.x>.5)col=texture2D(originalNW,uv).rgb;
    else if(!north&&east&&originalReady.w>.5)col=texture2D(originalSE,uv).rgb;
    else if(!north&&!east&&originalReady.z>.5)col=texture2D(originalSW,uv).rgb;
  }
  if(localImage>.5 && all(greaterThanEqual(localUv,vec2(0.))) && all(lessThanEqual(localUv,vec2(1.)))){vec4 texel=texture2D(overlay,localUv);col=mix(col,texel.rgb,texel.a);}
  if(tiledOrtho>.5){vec4 texel=texture2D(overlay,orthoUv.xy+vUv*orthoUv.z);col=mix(col,texel.rgb,texel.a);}
  float height=vertex.y+datum;
  float line=1.-smoothstep(.0,max(.1,fwidth(height))*1.25,abs(mod(height+25.,50.)-25.));
  col=mix(col,vec3(.8,.76,.63),line*contours*.52);
  gl_FragColor=vec4(col,opacity);
  #include <colorspace_fragment>
}`;

export function createTerrain({scene, renderer, model, frame, config, imagery, datum, base, invalidate, report}) {
  const maxAnisotropy=renderer.capabilities.getMaxAnisotropy(), compact=matchMedia('(pointer: coarse)').matches;
  const anisotropy=Math.max(1,Math.min(maxAnisotropy,compact?8:16));
  const image = imageryCache(imagery,invalidate,anisotropy);
  const group = new T.Group();
  scene.add(group);
  const tiles = new Map();
  const frustum = new T.Frustum(), matrix = new T.Matrix4();
  const scratch = new T.Vector3();
  const projected=Array.from({length:9},()=>new T.Vector4());
  const [west,south,east,north] = config.extent;
  const corners = [[west,south],[west,north],[east,south],[east,north]].map(p=>mercator(...frame.toGeo(...p)));
  const bounds = [Math.min(...corners.map(p=>p[0])),Math.min(...corners.map(p=>p[1])),Math.max(...corners.map(p=>p[0])),Math.max(...corners.map(p=>p[1]))];
  const overlay = imagery.local;
  const original=imagery.original, originalTextures=Array(4).fill(null);
  const originalBounds=new T.Vector4(0,0,1,1);
  if(original){const [x,y,e,n]=original.boundsLocal;originalBounds.set(x,y,e-x,n-y);}
  const orthoCache=overlay?.tiles ? imageryCache({provider:'ortho',providers:{ortho:{...overlay,url:new URL(overlay.tiles,base).href.replace(/%7B/gi,'{').replace(/%7D/gi,'}')}}},invalidate,anisotropy) : null;
  const mercatorExtent=overlay?.bounds3857?.map((value,i)=>i%2===0?.5+value/(2*Math.PI*6378137):.5-value/(2*Math.PI*6378137));
  let localTexture, released = false;
  if(original) original.quadrants.forEach((path,i)=>new T.TextureLoader().load(new URL(path,base).href,texture=>{
    if(released){texture.dispose();return;}
    originalTextures[i]=filterImagery(texture,anisotropy);invalidate();
  },undefined,()=>report(`Yerel uydu mozaiği parça ${i+1} açılamadı. Bu alanda Esri kullanılacak.`)));
  if (overlay?.url) {
    new T.TextureLoader().load(new URL(overlay.url,base).href, texture => {
      if (released) { texture.dispose(); return; }
      localTexture=filterImagery(texture,anisotropy); invalidate();
    },undefined,()=>report('Yerel uydu görüntüsü açılamadı.'));
  }

  function localAt(x,y) { return frame.toLocal(...unmercator(x,y)); }
  function insideOriginal(tile){
    if(!original||originalTextures.some(texture=>!texture))return false;
    const n=2**tile.z,[x0,y0,x1,y1]=original.boundsLocal;
    for(const [dx,dy] of [[0,0],[1,0],[0,1],[1,1]]){
      const [x,y]=localAt((tile.x+dx)/n,(tile.y+dy)/n);
      if(x<x0+1||x>x1-1||y<y0+1||y>y1-1)return false;
    }
    return true;
  }
  const baseZoom=imagery.baseZoom;
  const profileRect=new T.Vector4();
  let profileSource;
  const section=config.section?createSection(group,model,datum,config.section):null;
  // Fixed ground sampling across texture LODs. Parent and child vertices
  // share exactly the same Mercator grid so zoom never reshapes a ridge.
  const subdivisions=z=>baseZoom?Math.max(4,64/2**(z-baseZoom)):16;
  function stitch(mx,my,neighbor,vertical){
    const divisions=2**neighbor*subdivisions(neighbor);
    const axis=vertical?my:mx,index=Math.floor(axis*divisions);
    const first=index/divisions,last=(index+1)/divisions;
    const a=vertical?localAt(mx,first):localAt(first,my);
    const b=vertical?localAt(mx,last):localAt(last,my);
    const z1=model.sample(...a),z2=model.sample(...b);
    if(z1===null||z2===null)return null;
    const t=(axis-first)*divisions;
    return [T.MathUtils.lerp(a[0],b[0],t),T.MathUtils.lerp(a[1],b[1],t),T.MathUtils.lerp(z1,z2,t)];
  }
  // Retain a denser fixed lattice across the local DEM. Subtiles inherit
  // the root density. Stitch only at the outer boundary of that lattice.
  const denseRoots=new Set();
  function denseEdges(tile){
    if(!denseRoots.size)return null;
    const k=2**(tile.z-baseZoom);
    const dense=(dx,dy)=>denseRoots.has(Math.floor((tile.x+dx)/k)+'/'+Math.floor((tile.y+dy)/k));
    return dense(0,0)?[!dense(-1,0),!dense(1,0),!dense(0,-1),!dense(0,1)]:null;
  }
  function mesh(tile,edges) {
    const rimEdges=denseEdges(tile);
    const size = 2 ** tile.z, n = rimEdges?config.detailSubdivisions/2**(tile.z-baseZoom):subdivisions(tile.z), positions=[], normals=[], uvs=[], overlayUvs=[], indices=[], valid=[];
    const range = overlay?.bounds3857;
    const globe = Math.PI*6378137;
    for (let j=0;j<=n;j++) for (let i=0;i<=n;i++) {
      const u=i/n, v=j/n, mx=(tile.x+u)/size, my=(tile.y+v)/size;
      const vertical=(i===0&&edges[0]<tile.z)?edges[0]:(i===n&&edges[1]<tile.z)?edges[1]:null;
      const horizontal=(j===0&&edges[2]<tile.z)?edges[2]:(j===n&&edges[3]<tile.z)?edges[3]:null;
      const edge=vertical===null?horizontal:horizontal===null?vertical:Math.min(vertical,horizontal);
      let coords=baseZoom||edge===null?null:stitch(mx,my,edge,edge===vertical);
      if(rimEdges){
        if(i===0&&rimEdges[0]||i===n&&rimEdges[1])coords=stitch(mx,my,baseZoom,true);
        else if(j===0&&rimEdges[2]||j===n&&rimEdges[3])coords=stitch(mx,my,baseZoom,false);
      }
      const [easting,northing]=coords??localAt(mx,my);
      const height=coords?.[2]??model.sample(easting,northing);
      const inside = height !== null && easting>=west && easting<=east && northing>=south && northing<=north;
      valid.push(inside);
      positions.push(easting,(height??datum)-datum,-northing); uvs.push(u,1-v);
      if(height===null){normals.push(0,1,0);}else{
        const dx=(model.sample(easting-12,northing)??height)-(model.sample(easting+12,northing)??height);
        const dy=(model.sample(easting,northing+12)??height)-(model.sample(easting,northing-12)??height);
        const length=Math.hypot(dx,24,dy);normals.push(dx/length,24/length,dy/length);
      }
      overlayUvs.push(range ? ((mx*2-1)*globe-range[0])/(range[2]-range[0]) : -1,
        range ? ((1-my*2)*globe-range[1])/(range[3]-range[1]) : -1);
    }
    for(let j=0;j<n;j++) for(let i=0;i<n;i++) {
      const a=j*(n+1)+i,b=a+1,c=a+n+1,d=c+1;
      if(valid[a]&&valid[b]&&valid[c]) indices.push(a,c,b);
      if(valid[b]&&valid[c]&&valid[d]) indices.push(b,c,d);
    }
    if (!indices.length) return null;
    // Skirts cover small gaps where adjacent quadtree tiles use different grids.
    const stride=n+1;
    const rim=[...Array.from({length:n},(_,i)=>i),...Array.from({length:n},(_,i)=>i*stride+n),
      ...Array.from({length:n},(_,i)=>n*stride+n-i),...Array.from({length:n},(_,i)=>(n-i)*stride)];
    const drop=Math.min(14,Math.max(1.5,Math.hypot(positions[n*3]-positions[0],positions[n*3+2]-positions[2])*.009));
    for(let i=0;!baseZoom&&i<rim.length;i++){
      const a=rim[i],b=rim[(i+1)%rim.length];if(!valid[a]||!valid[b])continue;
      const start=positions.length/3;
      for(const index of [a,b])for(const depth of [0,drop]){
        positions.push(positions[index*3],positions[index*3+1]-depth,positions[index*3+2]);
        normals.push(...normals.slice(index*3,index*3+3));
        uvs.push(...uvs.slice(index*2,index*2+2));overlayUvs.push(...overlayUvs.slice(index*2,index*2+2));
      }
      indices.push(start,start+1,start+2,start+1,start+3,start+2);
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
    geometry.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
    geometry.setAttribute('overlayUv',new T.Float32BufferAttribute(overlayUvs,2));
    geometry.setIndex(indices);
    const uniforms = {parentPhoto:{value:null},parentUv:{value:new T.Vector3()},detail:{value:1},
      profileRect:{value:profileRect},cut:{value:0},cutMask:{value:null},cutFrame:{value:new T.Matrix3()},photo:{value:null},overlay:{value:null},
      originalNW:{value:null},originalNE:{value:null},originalSW:{value:null},originalSE:{value:null},originalBounds:{value:originalBounds},originalReady:{value:new T.Vector4()},
      photoUv:{value:new T.Vector3(0,0,1)},
      orthoUv:{value:new T.Vector3(0,0,1)},satellite:{value:0},localImage:{value:0},tiledOrtho:{value:0},relief:{value:0},contours:{value:0},opacity:{value:1},
      datum:{value:datum},zMin:{value:config.reliefMin},zRange:{value:config.reliefRange}};
    const material = new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,side:T.DoubleSide});
    const result = new T.Mesh(geometry,material); result.visible=false; group.add(result);
    return result;
  }

  // An out-of-bounds probe must not create a fake cliff to entrance
  // elevation. Clamp only LOD probes to the nearest DEM pixel centre.
  function probe(x,y){
    if(baseZoom&&!model.outer){
      const {cols,rows,width,height,west,north}=model.local;
      const dx=width/cols*.50001,dy=height/rows*.50001;
      x=T.MathUtils.clamp(x,west+dx,west+width-dx);
      y=T.MathUtils.clamp(y,north-height+dy,north-dy);
    }
    return model.sample(x,y)??datum;
  }
  const rootZoom=baseZoom??12, roots=[], split=new Set();
  const rootSize=2**rootZoom;
  for(let y=Math.floor(bounds[1]*rootSize);y<=Math.floor(bounds[3]*rootSize);y++)
    for(let x=Math.floor(bounds[0]*rootSize);x<=Math.floor(bounds[2]*rootSize);x++) roots.push({x,y,z:rootZoom});
  if(baseZoom&&config.detailSubdivisions){
    const g=model.local;
    for(const {x,y} of roots){
      const [w,n]=localAt(x/rootSize,y/rootSize),[e,s]=localAt((x+1)/rootSize,(y+1)/rootSize);
      if(e>=g.west&&w<=g.west+g.width&&s<=g.north&&n>=g.north-g.height)denseRoots.add(x+'/'+y);
    }
  }
  let frameNumber=0;
  function visible(tile,camera,widthPx,height,clipBand) {
    const n=2**tile.z;
    if((tile.x+1)/n<bounds[0]||tile.x/n>bounds[2]||(tile.y+1)/n<bounds[1]||tile.y/n>bounds[3]) return;
    const a=localAt(tile.x/n,tile.y/n),b=localAt((tile.x+1)/n,(tile.y+1)/n);
    if(clipBand&&(a[0]>profileRect.z+4||b[0]<profileRect.x-4||
      a[1]<profileRect.y-4||b[1]>profileRect.w+4))return;
    const width=Math.abs(a[0]-b[0]);
    scratch.set((a[0]+b[0])/2,baseZoom?config.reliefMin+config.reliefRange/2-datum:0,-(a[1]+b[1])/2);
    const radius=Math.hypot(width*.72,1000);
    if(!frustum.intersectsSphere(new T.Sphere(scratch,radius))) return;
    for(let j=0;j<3;j++)for(let i=0;i<3;i++){
      const [x,y]=localAt((tile.x+i/2)/n,(tile.y+j/2)/n);
      projected[j*3+i].set(x,probe(x,y)-datum,-y,1).applyMatrix4(matrix);
    }
    const xs=projected.filter(p=>p.w>camera.near);
    if(!xs.length)return;
    if(xs.length===projected.length){
      const horizontal=xs.map(p=>p.x/p.w),vertical=xs.map(p=>p.y/p.w);
      if(Math.min(...horizontal)>1.05||Math.max(...horizontal)<-1.05||Math.min(...vertical)>1.05||Math.max(...vertical)<-1.05)return;
    }
    let pixel=0;
    for(let j=0;j<3;j++)for(let i=0;i<3;i++){
      const p=projected[j*3+i];
      for(const q of [i<2?projected[j*3+i+1]:null,j<2?projected[j*3+i+3]:null]){
        if(!q||Math.max(p.w,q.w)<=camera.near)continue;
        const pw=Math.max(camera.near,p.w),qw=Math.max(camera.near,q.w);
        const x=p.x/pw,y=p.y/pw,s=q.x/qw,t=q.y/qw;
        pixel=Math.max(pixel,Math.hypot((x-s)*widthPx,(y-t)*height));
      }
    }
    return pixel;
  }
  function remove(item) { if(item.mesh){group.remove(item.mesh);item.mesh.geometry.dispose();item.mesh.material.dispose();} }
  const tileKey=({z,x,y})=>`${z}/${x}/${y}`;
  function neighbor(tile,dx,dy,selection){
    for(let z=tile.z;z>=rootZoom;z--){
      const div=2**(tile.z-z),x=Math.floor((tile.x+dx)/div),y=Math.floor((tile.y+dy)/div);
      if(selection.has(tileKey({x,y,z})))return z;
    }
    return tile.z;
  }
  return {provider:image.provider, enabled:image.enabled, maxAnisotropy, anisotropy,
    setSectionCenterline(resolve){section?.setCenterline(resolve);},
    update(camera,width,height,state,mode,lines) {
      frameNumber++;
      for(const item of tiles.values()) if(item.mesh) item.mesh.visible=false;
      const selected=[];
      const clipBand=mode==='profile'&&state.cave&&config.profileBuffer>0;
      const draw=state.terrain&&state.opacity>0&&(mode!=='profile'||!!clipBand);
      if(draw&&clipBand&&profileSource!==lines){
        profileSource=lines;
        profileRect.fromArray(profileBounds(lines,config.profileBuffer,config.extent));
      }
      const cutting=section&&draw&&mode==='section';
      section?.update(cutting,lines,state.opacity);

      image.begin();
      orthoCache?.begin();
      if(draw){
        matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse); frustum.setFromProjectionMatrix(matrix);
        const highest=baseZoom?Math.min(imagery.maxTileZoom??baseZoom+4,Math.max(image.provider?.maxZoom??baseZoom,overlay?.maxZoom??0)):Math.max(19,Math.min(22,overlay?.maxZoom??19)), dpr=renderer.getPixelRatio();
        function visit(tile) {
          const pixels=visible(tile,camera,width*dpr,height*dpr,clipBand);
          if(pixels===undefined) return;
          const key=tileKey(tile),threshold=baseZoom?(split.has(key)?(imagery.mergePixels??265):(imagery.splitPixels??340)):256;
          let refine=pixels>threshold&&tile.z<highest&&selected.length<(compact?90:140);
          if(baseZoom){
            if(state.satellite&&!state.relief&&(!insideOriginal(tile)||orthoCache)){
              const current=image.request(tile);
              if(current&&!current.texture&&!current.retry)refine=false;
            }else refine=false;
            if(refine)split.add(key);else split.delete(key);
          }
          if(refine) {
            for(let y=0;y<2;y++)for(let x=0;x<2;x++)visit({x:tile.x*2+x,y:tile.y*2+y,z:tile.z+1});
          } else selected.push(tile);
        }
        roots.forEach(visit);
      }
      const selection=new Set(selected.map(tileKey));
      let rendered=0,shown=0, finest=0;
      for(const tile of selected){
        const edges=baseZoom?[]:[[-1,0],[1,0],[0,-1],[0,1]].map(([dx,dy])=>neighbor(tile,dx,dy,selection));
        const key=`${tileKey(tile)}:${edges.join('/')}`;
        let item=tiles.get(key);
        if(!item){item={mesh:mesh(tile,edges),last:frameNumber};tiles.set(key,item);}
        item.last=frameNumber;
        if(!item.mesh)continue;
        const photoActive=state.satellite&&!state.relief;
        const tex=photoActive&&!insideOriginal(tile)?image.find(tile):null;
        const size=2**tile.z;
        const intersects=mercatorExtent&&tile.x/size<mercatorExtent[2]&&(tile.x+1)/size>mercatorExtent[0]&&tile.y/size<mercatorExtent[1]&&(tile.y+1)/size>mercatorExtent[3];
        const ortho=photoActive&&intersects?orthoCache?.find(tile):null;
        const material=item.mesh.material,u=material.uniforms;
        u.cut.value=clipBand?2:+!!cutting;
        if(cutting){u.cutMask.value=section.mask;u.cutFrame.value.copy(section.matrix);}
        u.detail.value=1;u.parentPhoto.value=null;
        if(baseZoom&&tex&&tex.z>baseZoom&&tex.z===tile.z){
          const fade=Math.min(1,(performance.now()-tex.ready)/180);
          if(fade<1){
            const parent=image.request({x:tile.x>>1,y:tile.y>>1,z:tile.z-1});
            if(parent?.texture){
              u.parentPhoto.value=parent.texture;u.parentUv.value.set((tile.x%2)*.5,(1-tile.y%2)*.5,.5);
              u.detail.value=fade;invalidate();
            }
          }
        }
        u.satellite.value=+!!tex;u.photo.value=tex?.texture??null;
        [u.originalNW,u.originalNE,u.originalSW,u.originalSE].forEach((uniform,i)=>{uniform.value=originalTextures[i];});
        u.originalReady.value.set(...originalTextures.map(texture=>+(photoActive&&!!texture)));
        if(tex){u.photoUv.value.set(tex.x,tex.y,tex.scale);shown++;finest=Math.max(finest,tex.z);}
        u.relief.value=+state.relief;u.opacity.value=state.opacity;
        u.contours.value=+state.contours;
        u.overlay.value=ortho?.texture??localTexture??null;u.localImage.value=+(photoActive&&!!localTexture&&!ortho);
        u.tiledOrtho.value=+!!ortho;if(ortho)u.orthoUv.value.set(ortho.x,ortho.y,ortho.scale);
        material.transparent=state.opacity<1;material.depthWrite=state.opacity>=1;
        item.mesh.visible=true;rendered++;
      }
      image.end();
      orthoCache?.end();
      const idle=[...tiles].filter(([,item])=>item.last!==frameNumber).sort((a,b)=>a[1].last-b[1].last);
      for(const [key,item] of idle.slice(0,Math.max(0,tiles.size-220))){remove(item);tiles.delete(key);}
      return {rendered,shown,selected:selected.length,finest,originalTiles:originalTextures.filter(Boolean).length,unavailable:image.unavailable};
    },
    dispose(){section?.dispose();released=true;image.dispose();orthoCache?.dispose();localTexture?.dispose();originalTextures.forEach(texture=>texture?.dispose());for(const item of tiles.values())remove(item);tiles.clear();scene.remove(group);}
  };
}
