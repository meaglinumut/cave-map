import * as T from 'three';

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
  const datum=config.survey.entranceElevation;
  const cave=new T.Group();scene.add(cave);
  const points=survey.stations.map(s=>world(s.point,datum));
  const marker=new T.Mesh(new T.SphereGeometry(1.6,12,8),new T.MeshBasicMaterial({color:0xffd68e,depthTest:false}));
  marker.visible=false;marker.renderOrder=9;scene.add(marker);
  const lineMaterial=new T.LineBasicMaterial({color:0x143f5b});
  const lineGeometry=new T.BufferGeometry();const segments=[];
  for(let i=1;i<survey.lines.length;i++) if(survey.lines[i-1]&&survey.lines[i])segments.push(world(survey.lines[i-1],datum),world(survey.lines[i],datum));
  lineGeometry.setFromPoints(segments);
  const centerline=new T.LineSegments(lineGeometry,lineMaterial);cave.add(centerline);
  const mainline=new T.Line(new T.BufferGeometry().setFromPoints(survey.main.filter(Boolean).map(p=>world(p,datum))),
    new T.LineDashedMaterial({color:0xc37427,dashSize:3,gapSize:1.7}));mainline.computeLineDistances();cave.add(mainline);
  const dots=new T.Points(new T.BufferGeometry().setFromPoints(points),new T.PointsMaterial({color:0x143f5b,size:5,sizeAttenuation:false}));cave.add(dots);
  const inlet=survey.stations.find(s=>s.id===config.survey.entranceId), dip=survey.stations.find(s=>s.id===config.survey.bottomId);
  function pin(color){
    const group=new T.Group();group.visible=false;scene.add(group);
    const shape=new T.SphereGeometry(1,14,10);
    group.add(new T.Mesh(shape,new T.MeshBasicMaterial({color})));
    const border=new T.Mesh(shape,new T.MeshBasicMaterial({color:0xffffff,side:T.BackSide}));border.scale.setScalar(1.3);group.add(border);
    return group;
  }
  const inletPin=pin(0xbf371e),dipPin=pin(0x137768),trailPin=pin(0x00849d);
  const dipGap=new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3()]),new T.LineDashedMaterial({color:0x137768,dashSize:2,gapSize:1.6}));
  dipGap.frustumCulled=false;scene.add(dipGap);

  let volume, width=1,height=1,view,mode='area',motion=0,disposed=false;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function preset(name,animated=true,overrides){
    mode=name;const p={...config.views[name],...overrides};
    const span=Math.max(p.width??230,(p.height??0)*viewport.clientWidth/Math.max(100,viewport.clientHeight-98));
    move({target:world([p.target[0],p.target[1],p.target[2]+datum],datum),distance:p.distance??340,span,
      azimuth:p.azimuth,elevation:p.elevation??0},animated);
  }
  function stop(){cancelAnimationFrame(motion);motion=0;}
  function move(next,animated){
    stop();if(!view||!animated||reduced.matches){view=next;invalidate();return;}
    const from={...view,target:view.target.clone()}, started=performance.now();
    const tick=now=>{
      const progress=Math.min(1,(now-started)/410),t=1-(1-progress)**3;
      view={target:from.target.clone().lerp(next.target,t),distance:T.MathUtils.lerp(from.distance,next.distance,t),
        span:T.MathUtils.lerp(from.span,next.span,t),azimuth:from.azimuth+angle(from.azimuth,next.azimuth)*t,
        elevation:T.MathUtils.lerp(from.elevation,next.elevation,t)};
      invalidate();motion=progress<1?requestAnimationFrame(tick):0;
    };motion=requestAnimationFrame(tick);
  }
  function follow(p,animate){
    const distance=Math.min(mode==='area'?245:view.distance,view.distance);
    move({...view,target:world(p,datum),distance},animate);
  }
  function select(point){marker.visible=!!point;if(point)marker.position.copy(world(point,datum));}
  function project(position,camera){
    const projected=position.clone().project(camera);
    return {x:(projected.x+1)*width/2,y:(1-projected.y)*height/2,inside:projected.z>=-1&&projected.z<=1&&Math.abs(projected.x)<=1&&Math.abs(projected.y)<=1};
  }
  function camera(sample){
    const profile=mode==='profile', cam=profile?orthographic:perspective;
    const a=(view.azimuth+(profile?180:0))*rad,e=profile?0:view.elevation*rad;
    cam.position.set(Math.sin(a)*Math.cos(e),Math.sin(e),-Math.cos(a)*Math.cos(e)).multiplyScalar(profile?4500:view.distance).add(view.target);
    if(!profile&&sample){const floor=sample(cam.position.x,-cam.position.z);if(floor!==null)cam.position.y=Math.max(cam.position.y,floor-datum+7);}
    cam.lookAt(view.target);cam.updateMatrixWorld();
    if(profile){cam.left=-view.span/2;cam.right=view.span/2;cam.top=view.span*height/width/2;cam.bottom=-cam.top;}
    else cam.aspect=width/height;
    cam.updateProjectionMatrix();return cam;
  }
  function nearest(x,y,cam){
    let distance=18,index=-1,depth=Infinity;
    points.forEach((p,i)=>{
      const q=project(p,cam),d=Math.hypot(q.x-x,q.y-y);
      const z=p.distanceToSquared(cam.position);
      if(q.inside&&d<18&&(d<distance-.2||Math.abs(d-distance)<=.2&&z<depth)){distance=d;depth=z;index=i;}
    });
    return index;
  }
  function loadMesh(bytes, count){
    if(disposed)return;
    if(bytes.byteLength<=count*12||(bytes.byteLength-count*12)%12!==0)throw new Error('Hacim modeli biçimi geçersiz');
    const positions=new Float32Array(bytes,0,count*3);
    const transformed=new Float32Array(positions.length);
    for(let i=0;i<positions.length;i+=3){transformed[i]=positions[i];transformed[i+1]=positions[i+2]-datum;transformed[i+2]=-positions[i+1];}
    const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(transformed,3));g.setIndex(new T.BufferAttribute(new Uint32Array(bytes,count*12),1));g.computeVertexNormals();
    volume=new T.Mesh(g,new T.MeshStandardMaterial({color:0xd47c35,roughness:.87,side:T.DoubleSide}));cave.add(volume);invalidate();
  }
  function zoom(f){stop();view.distance=clamp(view.distance*f,12,14000);view.span=clamp(view.span*f,12,12000);invalidate();}
  function orbit(dx,dy){stop();view.azimuth=(view.azimuth-dx*.35+360)%360;view.elevation=clamp(view.elevation+dy*.25,4,89.8);invalidate();}
  function pan(dx,dy){
    const cam=camera();stop();const span=mode==='profile'?view.span:2*view.distance*Math.tan(perspective.fov*rad/2)*width/height;
    const horizontal=new T.Vector3().setFromMatrixColumn(cam.matrixWorld,0);
    const vertical=new T.Vector3().setFromMatrixColumn(cam.matrixWorld,1);
    if(mode!=='profile'){vertical.y=0;vertical.normalize();}
    view.target.addScaledVector(horizontal,-dx*span/width).addScaledVector(vertical,dy*span/width);invalidate();
  }
  function resize(){width=viewport.clientWidth;height=viewport.clientHeight;renderer.setSize(width,height,false);invalidate();}
  const observer=new ResizeObserver(resize);observer.observe(viewport);preset('area',false);resize();
  return {scene, renderer, world:p=>world(p,datum), project, camera, preset, move, follow, select, nearest, loadMesh, zoom, orbit, pan, stop,
    get view(){return view;},get mode(){return mode;},get width(){return width;},get height(){return height;},
    render(cam,state,position,elevation){
      centerline.visible=state.centerline;mainline.visible=state.mainline;dots.visible=state.stations;
      if(volume)volume.visible=state.model;
      const xray=state.xray&&mode!=='profile';
      function overlay(object,order,on){
        if(!object)return;
        const material=object.material;
        object.renderOrder=order;material.depthTest=!on;material.depthWrite=!on;material.transparent=on;
      }
      overlay(volume,10,xray);overlay(centerline,11,xray);overlay(mainline,12,xray);overlay(dots,13,xray);
      const span=cam.isOrthographicCamera?(cam.top-cam.bottom):2*Math.tan(T.MathUtils.degToRad(cam.fov/2));
      const sharesEntrance=position&&inlet&&Math.hypot(...position.map((value,i)=>value-inlet.point[i]))<.75;
      for(const [object,p,show,size,order] of [[inletPin,inlet?.point,state.entrance,4,sharesEntrance?25:22],[dipPin,dip?.point,state.bottom,4,21],[trailPin,position,true,6,23]]){
        object.visible=Boolean(show&&p);
        if(!object.visible)continue;
        object.position.copy(world(p,datum));
        const scale=cam.isOrthographicCamera?span:span*cam.position.distanceTo(object.position);
        object.scale.setScalar(size*scale/height);
        const pinned=object!==trailPin||xray;
        overlay(object.children[1],order,pinned);overlay(object.children[0],order+1,pinned);
      }
      dipGap.visible=Boolean(dip&&state.bottomGap&&mode!=='profile');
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
    },
    dispose(){disposed=true;stop();observer.disconnect();scene.traverse(object=>{object.geometry?.dispose();object.material?.map?.dispose();object.material?.dispose();});renderer.dispose();}
  };
}
