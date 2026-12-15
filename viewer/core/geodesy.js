// Local azimuthal equidistant coordinates, WGS84. Vincenty's direct
// solution uses azimuth from north and surface distance in metres.
export function ellipsoidFrame(longitude, latitude) {
  const rad=Math.PI/180, a=6378137, f=1/298.257223563, b=a*(1-f);
  const phi=latitude*rad, U=Math.atan((1-f)*Math.tan(phi)), sin=Math.sin(U), cos=Math.cos(U);
  const w=Math.sqrt(1-f*(2-f)*Math.sin(phi)**2);
  const east=rad*a*Math.cos(phi)/w, north=rad*a*(1-f)**2/w**3;
  function toGeo(x,y){
    const distance=Math.hypot(x,y);
    if(!distance)return [longitude,latitude];
    const ca=y/distance, sa=x/distance, alpha=cos*sa, c2=1-alpha**2;
    const u=c2*(a*a-b*b)/(b*b), A=1+u/16384*(4096+u*(-768+u*(320-175*u)));
    const B=u/1024*(256+u*(-128+u*(74-47*u)));
    const start=Math.atan2(Math.tan(U),ca), arc=distance/(b*A);
    let sigma=arc;
    for(let i=0;i<4;i++){
      const m=Math.cos(2*start+sigma), s=Math.sin(sigma), c=Math.cos(sigma);
      sigma=arc+B*s*(m+B/4*(c*(2*m*m-1)-B/6*m*(4*s*s-3)*(4*m*m-3)));
    }
    const m=Math.cos(2*start+sigma), s=Math.sin(sigma), c=Math.cos(sigma);
    const lat=Math.atan2(sin*c+cos*s*ca,(1-f)*Math.hypot(alpha,sin*s-cos*c*ca));
    const C=f/16*c2*(4+f*(4-3*c2));
    const delta=Math.atan2(s*sa,cos*c-sin*s*ca)-(1-C)*f*alpha*(sigma+C*s*(m+C*c*(2*m*m-1)));
    return [longitude+delta/rad,lat/rad];
  }
  // Invert locally. The DEM covers only a few kilometres around the origin.
  function toLocal(lon,lat){
    let x=(lon-longitude)*east,y=(lat-latitude)*north;
    for(let i=0;i<3;i++){
      const [l,p]=toGeo(x,y);
      x+=(lon-l)*east;y+=(lat-p)*north;
    }
    return [x,y];
  }
  return {toLocal,toGeo};
}
