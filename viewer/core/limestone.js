import * as T from 'three';

// Illustrative, not a geological survey. Evaluate bedding and fractures in
// metres on the section face, independently of camera zoom and DEM UVs.
export function limestoneMaterial(){
  return new T.ShaderMaterial({
    side:T.DoubleSide,
    uniforms:{opacity:{value:1},axis:{value:new T.Vector2()}},
    vertexShader:`
      uniform vec2 axis;
      varying vec2 rock;
      varying float depth;
      void main(){
        rock=vec2(dot(position.xz,axis),position.y);
        depth=1.-color.r;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    vertexColors:true,
    fragmentShader:`
      varying vec2 rock;
      varying float depth;
      uniform float opacity;
      float hash(vec2 p){
        vec3 t=fract(p.xyx*vec3(.1031,.103,.0973));
        t+=dot(t,t.yzx+33.33);
        return fract((t.x+t.y)*t.z);
      }
      float noise(vec2 p){
        vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
          mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
      }
      float grain(vec2 p){
        const mat2 spin=mat2(1.63,1.29,-1.29,1.63);
        float g=.51*noise(p);
        p=spin*p;g+=.26*noise(p);
        p=spin*p;g+=.14*noise(p);
        p=spin*p;return g+.09*noise(p);
      }
      // Irregular block boundaries. The gap between the two nearest
      // cell centres vanishes on a fracture.
      float joints(vec2 p){
        vec2 i=floor(p),f=fract(p);
        float a=9.,b=9.;
        for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
          vec2 o=vec2(x,y);
          vec2 v=o+.12+.76*vec2(hash(i+o),hash(i+o+73.))-f;
          float d=dot(v,v);
          b=min(b,max(a,d));a=min(a,d);
        }
        float gap=sqrt(b)-sqrt(a);
        float aa=max(.008,fwidth(gap));
        return (1.-smoothstep(.002,.015+aa,gap))*.026/(.026+aa);
      }
      void main(){
        vec2 p=rock;
        float broad=grain(p/162.);
        float mottling=grain(p/23.+broad*2.);
        float fine=grain(p/3.6);
        float footprint=max(length(dFdx(p)),length(dFdy(p)));
        float micro=(fine-.5)*(1.-smoothstep(.4,4.,footprint));
        float offset=12.*broad+2.6*mottling+.55*micro;
        float h=p.y-.075*p.x+offset;
        float bed=h/29.+.37*noise(vec2(p.x/170.,h/34.));
        float band=noise(vec2(p.x/135.,floor(bed)*7.));
        float boundary=abs(fract(bed)-.5);
        float aa=max(.004,fwidth(bed));
        float seam=smoothstep(.48-aa,.50,boundary)*.052/(.052+aa);
        vec2 blocks=vec2((p.x+.28*h+offset)/64.,h/33.);
        float crack=joints(blocks+vec2(mottling*.23,micro*.08));
        float calcite=joints(blocks*2.8+vec2(2.7*micro,.3*broad))*(1.-smoothstep(1.,7.,footprint));
        float lamina=noise(vec2(p.x/18.,h/2.5))-.5;
        float value=.48*(broad-.5)+.34*(mottling-.5)+.14*(band-.5)+.33*micro;
        value+=.10*lamina*(1.-smoothstep(1.,6.,footprint))-.34*crack-.20*seam+.28*calcite;
        vec3 base=mix(vec3(.73,.71,.66),vec3(.47,.47,.46),depth);
        vec3 stone=base+value+vec3(.055,.014,-.05)*(band-.5);
        gl_FragColor=vec4(pow(clamp(stone,.08,.97),vec3(2.2)),opacity);
        #include <colorspace_fragment>
      }`
  });
}
