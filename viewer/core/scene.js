import * as T from 'three';
import {indexVolume,branchInk} from './branches.js?v=3fd54c7';

const rad=Math.PI/180;
const world=(p,datum)=>new T.Vector3(p[0],p[2]-datum,-p[1]);
const angle=(a,b)=>((b-a+540)%360)-180;
const clamp=T.MathUtils.clamp;

export function buildScene(viewport, config, survey, invalidate) {
  const renderer=new T.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));
  renderer.domElement.setAttribute('aria-hidden','true');viewport.append(renderer.domElement);
  const scene=new T.Scene();scene.background=new T.Color(0xf9fafb);
  const ambient=new T.HemisphereLight(0xd9ebff,0xa17d64,2);scene.add(ambient);
  const sun=new T.DirectionalLight(0xffe8ca,2.5);sun.position.set(-2,5,3);scene.add(sun);
  const perspective=new T.PerspectiveCamera(47,1,.4,26000),orthographic=new T.OrthographicCamera(-1,1,1,-1,.4,26000);
  const datum=config.survey.entranceElevation, nav=config.navigation??{};
  let part=null, owners, originalIndex, isolated=null;
  const cave=new T.Group();scene.add(cave);
  const points=survey.stations.map(s=>world(s.point,datum));
  const marker=new T.Mesh(new T.SphereGeometry(1.6,12,8),new T.MeshBasicMaterial({color:0xffd68e,depthTest:false}));
  marker.visible=false;marker.renderOrder=9;scene.add(marker);
  const lineMaterial=new T.LineBasicMaterial({color:0x143f5b});
  const lineGeometry=new T.BufferGeometry();const segments=[];
  for(let i=1;i<survey.lines.length;i++) if(survey.lines[i-1]&&survey.lines[i])segments.push(world(survey.lines[i-1],datum),world(survey.lines[i],datum));
  lineGeometry.setFromPoints(segments);
  const centerline=new T.LineSegments(lineGeometry,lineMaterial);cave.add(centerline);
  const mainPath=survey.main.filter(Boolean).map(p=>world(p,datum));
  const mainline=new T.Line(new T.BufferGeometry().setFromPoints(mainPath),
    new T.LineDashedMaterial({color:0xc37427,dashSize:3,gapSize:1.7}));mainline.computeLineDistances();cave.add(mainline);
  const dots=new T.Points(new T.BufferGeometry().setFromPoints(points),new T.PointsMaterial({color:0x143f5b,size:5,sizeAttenuation:false}));cave.add(dots);
  const extra=[];
  if(survey.walls){
    const ends=[],legs=[];
    for(let i=1;i<survey.walls.length;i++)if(survey.walls[i]&&survey.walls[i-1]){
      const end=world(survey.walls[i],datum);
      legs.push(world(survey.walls[i-1],datum),end);ends.push(end);
    }
    extra.push(['walls',new T.LineSegments(new T.BufferGeometry().setFromPoints(legs),new T.LineBasicMaterial({color:0x886354}))],
      ['ends',new T.Points(new T.BufferGeometry().setFromPoints(ends),new T.PointsMaterial({size:3,sizeAttenuation:false,color:0x72422b}))]);
    for(const [,object] of extra)cave.add(object);
  }
  const ink=survey.parts?branchInk(viewport,survey.parts,mainPath):null;
  const branchLines=survey.parts?.concat(survey.sections).map(item=>{
    const vertices=item.edges.flatMap(([a,b])=>[points[a],points[b]]);
    const geometry=new T.BufferGeometry().setFromPoints(vertices);
    const line=new T.LineSegments(geometry,new T.LineBasicMaterial({color:item.color}));
    cave.add(line);return {item,line};
  });
  function focus(branch){
    part=branch;
    dots.geometry.setIndex(part?[...part.indices]:null);
  }
  function isolate(branch){
    if(isolated===branch)return;
    isolated=branch;
    const g=volume.geometry;
    if(!originalIndex){
      originalIndex=g.index.array.slice();
      owners=indexVolume(g.attributes.position.array,originalIndex,survey.edges,points);
    }
    const indices=branch?owners(branch):originalIndex;
    g.index.array.set(indices);g.index.needsUpdate=true;g.setDrawRange(0,indices.length);
  }
  const inlet=survey.stations.find(s=>s.id===config.survey.entranceId), dip=survey.stations.find(s=>s.id===config.survey.bottomId);
  function pin(color){
    const group=new T.Group();group.visible=false;scene.add(group);
    const shape=new T.SphereGeometry(1,14,10);
    group.add(new T.Mesh(shape,new T.MeshBasicMaterial({color})));
    const border=new T.Mesh(shape,new T.MeshBasicMaterial({color:0xffffff,side:T.BackSide}));border.scale.setScalar(1.3);group.add(border);
    return group;
  }
  const dipPin=pin(0x137768),trailPin=pin(0x00849d);
  const dipGap=new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3()]),new T.LineDashedMaterial({color:0x137768,dashSize:2,gapSize:1.6}));
  dipGap.frustumCulled=false;scene.add(dipGap);

  let volume,ghost, width=1,height=1,view,mode='area',motion=0,disposed=false;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function preset(name,animated=true,overrides){
    mode=name;const p={...config.views[name],...overrides};
    const margin=nav.orthographic?(name==='profile'?192:name==='area'?20:86):98;
    const w=viewport.clientWidth;
    const span=Math.max((p.width??230)*(nav.orthographic?w/Math.max(100,w-78):1),(p.height??0)*w/Math.max(100,viewport.clientHeight-margin));
    move({target:world([p.target[0],p.target[1],p.target[2]+datum],datum),distance:p.distance??340,span,
      azimuth:p.azimuth,elevation:p.elevation??0},animated);
  }
  function stop(){cancelAnimationFrame(motion);motion=0;}
  function move(next,animated,tracking){
    stop();if(!view||!animated||reduced.matches){view=next;invalidate();return;}
    const from={...view,target:view.target.clone()}, started=performance.now();
    const duration=tracking?Math.min(nav.trailMaxMs,nav.trailMinMs+tracking.metres*nav.trailMsPerMetre):410;
    const tick=now=>{
      const progress=clamp((now-started)/duration,0,1),t=1-(1-progress)**3;
      view={target:from.target.clone().lerp(next.target,t),distance:T.MathUtils.lerp(from.distance,next.distance,t),
        span:T.MathUtils.lerp(from.span,next.span,t),azimuth:from.azimuth+angle(from.azimuth,next.azimuth)*t,
        elevation:T.MathUtils.lerp(from.elevation,next.elevation,t)};
      if(tracking){
        const p=world(tracking.at(progress*progress*(3-2*progress)),datum);
        if(tracking.right){
          const delta=p.sub(from.target).dot(tracking.right)-tracking.startOffset*(1-t);
          view.target.copy(from.target).addScaledVector(tracking.right,delta);
        }else view.target.copy(p).addScaledVector(tracking.offset,1-t);
      }
      invalidate();motion=progress<1?requestAnimationFrame(tick):0;
    };motion=requestAnimationFrame(tick);
  }
  function follow(p,animate,tracking){
    const distance=Math.min(mode==='area'?245:view.distance,view.distance);
    if(nav.orthographic&&mode==='profile'){
      const point=world(p,datum),cam=camera();
      const right=new T.Vector3().setFromMatrixColumn(cam.matrixWorld,0);
      const offset=point.sub(view.target).dot(right);
      if(tracking&&!reduced.matches){
        tracking.right=right;
        tracking.startOffset=world(tracking.at(0),datum).sub(view.target).dot(right);
      }
      move({...view,target:view.target.clone().addScaledVector(right,offset)},animate,tracking);return;
    }
    // Endpoint jumps follow the measured route. A straight camera chord
    // between distant stations can pass entirely outside the galleries.
    if(tracking&&!reduced.matches){
      tracking.offset=view.target.clone().sub(world(tracking.at(0),datum));
    }
    move({...view,target:world(p,datum),distance,span:nav.orthographic&&mode!=='profile'?Math.min(view.span,nav.followSpan??320):view.span},animate,tracking);
  }
  function select(point){marker.visible=!!point;if(point)marker.position.copy(world(point,datum));}
  function project(position,camera){
    const projected=position.clone().project(camera);
    return {x:(projected.x+1)*width/2,y:(1-projected.y)*height/2,inside:projected.z>=-1&&projected.z<=1&&Math.abs(projected.x)<=1&&Math.abs(projected.y)<=1};
  }
  function camera(sample){
    const profile=mode==='profile', ortho=profile||nav.orthographic, cam=ortho?orthographic:perspective;
    const a=(view.azimuth+(profile?180:0))*rad,e=profile?0:view.elevation*rad;
    cam.position.set(Math.sin(a)*Math.cos(e),Math.sin(e),-Math.cos(a)*Math.cos(e)).multiplyScalar(ortho?(nav.orthographic?9000:4500):view.distance).add(view.target);
    if(!ortho&&sample){const floor=sample(cam.position.x,-cam.position.z);if(floor!==null)cam.position.y=Math.max(cam.position.y,floor-datum+7);}
    cam.lookAt(view.target);cam.updateMatrixWorld();
    if(ortho){cam.left=-view.span/2;cam.right=view.span/2;cam.top=view.span*height/width/2;cam.bottom=-cam.top;}
    else cam.aspect=width/height;
    cam.updateProjectionMatrix();return cam;
  }
  function nearest(x,y,cam){
    let distance=18,index=-1,depth=Infinity;
    points.forEach((p,i)=>{
      if(part&&!part.indices.has(i))return;
      const q=project(p,cam),d=Math.hypot(q.x-x,q.y-y);
      const z=p.distanceToSquared(cam.position);
      if(q.inside&&d<18&&(d<distance-.2||Math.abs(d-distance)<=.2&&z<depth)){distance=d;depth=z;index=i;}
    });
    return index;
  }
  function loadMesh(positions,indices){
    if(disposed)return;
    viewport.dataset.meshVertices=positions.length/3;
    const transformed=new Float32Array(positions.length);
    for(let i=0;i<positions.length;i+=3){transformed[i]=positions[i];transformed[i+1]=positions[i+2]-datum;transformed[i+2]=-positions[i+1];}
    const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(transformed,3));g.setIndex(new T.BufferAttribute(indices,1));g.computeVertexNormals();
    volume=new T.Mesh(g,new T.MeshStandardMaterial({color:0xd47c35,roughness:.87,side:T.DoubleSide}));cave.add(volume);
    if(config.terrain.section){
      // Both faces are opaque, even in the X-ray pass. Avoid a second
      // full draw of the entire survey on each pointer event.
      volume.material.forceSinglePass=true;
      // Render only the buried faces faintly in X-ray. Draw the exposed
      // faces last against the same wall depth, sharing the original mesh.
      ghost=new T.Mesh(g,new T.MeshBasicMaterial({color:0xd47c35,transparent:true,opacity:.18,
        depthFunc:T.GreaterDepth,depthWrite:false}));
      ghost.renderOrder=9;ghost.visible=false;cave.add(ghost);
    }
    invalidate();
  }
  function zoom(f,x=width/2,y=height/2){
    stop();
    if(nav.orthographic){
      const span=clamp(view.span*f,width/nav.maxScale,width/nav.minScale);
      const delta=(view.span-span)/width,cam=camera();
      view.target.addScaledVector(new T.Vector3().setFromMatrixColumn(cam.matrixWorld,0),(x-width/2)*delta)
        .addScaledVector(new T.Vector3().setFromMatrixColumn(cam.matrixWorld,1),(height/2-y)*delta);
      view.span=span;
    }else{
      view.distance=clamp(view.distance*f,12,14000);view.span=clamp(view.span*f,12,12000);
    }
    invalidate();
  }
  // Move only along the viewing ray so the orbit pivot follows the visible surface.
  function pivot(model){
    if(!nav.orthographic||mode!=='area')return;
    const cam=camera(),dir=cam.getWorldDirection(new T.Vector3());
    if(Math.abs(dir.y)<.08)return;
    const p=view.target.clone();
    for(let i=0;i<12;i++){
      const h=model.sample(p.x,-p.z);if(h===null)return;
      const d=h-datum-p.y;
      if(Math.abs(d)<.5){view.target.copy(p);return;}
      p.addScaledVector(dir,.7*d/dir.y);
    }
  }
  function orbit(dx,dy){
    stop();
    view.azimuth=(view.azimuth+(nav.orthographic?1:-1)*dx*(nav.orbitX??.35)+360)%360;
    view.elevation=clamp(view.elevation+dy*(nav.orbitY??.25),nav.orthographic?0:4,nav.orthographic?89.99:89.8);
    invalidate();
  }
  function pan(dx,dy){
    const cam=camera();stop();const span=cam.isOrthographicCamera?view.span:2*view.distance*Math.tan(perspective.fov*rad/2)*width/height;
    const horizontal=new T.Vector3().setFromMatrixColumn(cam.matrixWorld,0);
    const vertical=new T.Vector3().setFromMatrixColumn(cam.matrixWorld,1);
    if(!cam.isOrthographicCamera){vertical.y=0;vertical.normalize();}
    dx*=nav.pan??1;dy*=nav.pan??1;
    view.target.addScaledVector(horizontal,-dx*span/width).addScaledVector(vertical,dy*span/width);invalidate();
  }
  let sized=false;
  function resize(){
    const previous=width/height;
    width=viewport.clientWidth;height=viewport.clientHeight;
    if(nav.orthographic&&view&&previous>0&&height>0&&sized){
      view.span*=Math.max(1,width/height)/Math.max(1,previous);
    }
    sized=true;renderer.setSize(width,height,false);invalidate();
  }
  const observer=new ResizeObserver(resize);observer.observe(viewport);preset('area',false);resize();
  return {scene, renderer, focus, pivot, world:p=>world(p,datum), project, camera, preset, move, follow, select, nearest, loadMesh, zoom, orbit, pan, stop,
    get view(){return view;},get mode(){return mode;},get width(){return width;},get height(){return height;},
    render(cam,state,position,elevation){
      centerline.visible=state.centerline;mainline.visible=state.mainline;dots.visible=state.stations;
      const section=mode==='section'&&state.terrain&&state.opacity>0;
      const isolatedPart=mode==='profile'||mode==='section'?part:null;
      if(volume){
        volume.visible=state.model;
        if(volume.visible)isolate(isolatedPart);
        if(ghost)ghost.visible=section&&state.xray&&volume.visible;
      }
      if(branchLines){
        centerline.visible=false;
        mainline.visible=state.mainline&&!isolatedPart&&!(state.centerline&&(state.xray||mode==='profile'));
        for(const {line,item} of branchLines){
          line.visible=state.centerline&&!state.xray&&mode!=='profile'&&(part===item||(!item.minor&&!item.fromEntrance&&!isolatedPart));
          line.material.color.set(part&&item!==part?'#8798a7':item.color);
          overlay(line,part===item?12:11,state.xray||mode==='profile');
        }
      }
      for(const [key,object] of extra){object.visible=state[key]&&!isolatedPart;overlay(object,10,state.xray||mode==='profile');}
      const xray=state.xray&&mode!=='profile';
      function overlay(object,order,on){
        if(!object)return;
        const material=object.material;
        object.renderOrder=order;material.depthTest=!on;material.depthWrite=!on;material.transparent=on;
      }
      overlay(volume,10,xray||!!config.terrain.profileBuffer&&mode==='profile'&&state.xray);
      if(section&&volume){volume.material.depthTest=true;volume.material.depthWrite=true;}
      overlay(centerline,11,xray);overlay(mainline,12,xray);overlay(dots,13,xray||!!branchLines&&mode==='profile');
      const span=cam.isOrthographicCamera?(cam.top-cam.bottom):2*Math.tan(T.MathUtils.degToRad(cam.fov/2));
      const sharesEntrance=state.entrance&&position&&inlet&&Math.hypot(...position.map((value,i)=>value-inlet.point[i]))<.75;
      for(const [object,p,show,size,order] of [[dipPin,dip?.point,state.bottom&&(!isolatedPart||isolatedPart.indices.has(survey.stations.indexOf(dip))),4,21],[trailPin,position,!sharesEntrance,6,23]]){
        object.visible=Boolean(show&&p);
        if(!object.visible)continue;
        object.position.copy(world(p,datum));
        const scale=cam.isOrthographicCamera?span:span*cam.position.distanceTo(object.position);
        object.scale.setScalar(size*scale/height);
        const pinned=object!==trailPin||xray||!!branchLines&&mode==='profile';
        overlay(object.children[1],order,pinned);overlay(object.children[0],order+1,pinned);
      }
      dipGap.visible=Boolean(dip&&state.bottomGap&&mode!=='profile'&&(!isolatedPart||isolatedPart.indices.has(survey.stations.indexOf(dip))));
      if(dipGap.visible){
        const surface=elevation.sample(...dip.point.slice(0,2));
        dipGap.visible=surface!==null;
        if(dipGap.visible){
          const p=world(dip.point,datum),q=world([dip.point[0],dip.point[1],surface],datum);
          const attribute=dipGap.geometry.getAttribute('position');attribute.setXYZ(0,p.x,p.y,p.z);attribute.setXYZ(1,q.x,q.y,q.z);attribute.needsUpdate=true;
          dipGap.computeLineDistances();overlay(dipGap,20,true);
        }
      }
      renderer.render(scene,cam);
      ink?.(cam,points,part,mode==='profile'||mode==='section'&&state.xray,state,width,height,trailPin);
    },
    dispose(){disposed=true;stop();observer.disconnect();scene.traverse(object=>{object.geometry?.dispose();object.material?.map?.dispose();object.material?.dispose();});renderer.dispose();}
  };
}
