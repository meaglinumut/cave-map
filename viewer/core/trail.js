export function createTrail(survey, config) {
  const mapped = survey.main.filter(Boolean).map(point => {
    const match = survey.stations.find(station => Math.hypot(...point.map((value, i) => value - station.point[i])) < .001);
    if (!match) throw new Error('Ana ölçüm hattında doğrulanamayan istasyon.');
    return match;
  });
  const start = mapped.findIndex(station => station.id === config.entranceId);
  const finish = mapped.findIndex((station, i) => i > start && station.id === config.bottomId);
  if (start < 0 || finish < 0) throw new Error('Ana hattın giriş veya dip istasyonu bulunamadı.');
  return measure(mapped.slice(start, finish + 1));
}

// Shortest 3D route through measured legs only. A branch may contain
// loops, reverse shots or disconnected subgroups.
export function connectedTrail(survey, edges, [from,to]){
  const nodes=survey.stations, start=nodes.findIndex(p=>p.id===from), end=nodes.findIndex(p=>p.id===to);
  const graph=nodes.map(()=>[]);
  for(const [a,b] of edges){
    const length=Math.hypot(...nodes[a].point.map((v,i)=>v-nodes[b].point[i]));
    graph[a].push([b,length]);graph[b].push([a,length]);
  }
  const distance=nodes.map(()=>Infinity), prev=[], pending=new Set([start]);
  if(start<0||end<0||start===end)throw Error('Geçersiz hat uçları');
  distance[start]=0;
  while(pending.size){
    let i;
    for(const k of pending)if(i===undefined||distance[k]<distance[i])i=k;
    if(i===end)break;
    pending.delete(i);
    for(const [j,length] of graph[i]){
      const next=distance[i]+length;
      if(next>=distance[j])continue;
      distance[j]=next;prev[j]=i;pending.add(j);
    }
  }
  if(!Number.isFinite(distance[end]))throw Error('Ölçüm bağlantısı bulunamadı: '+from+' – '+to);
  const path=[];
  for(let i=end;i!==undefined;i=prev[i])path.push(nodes[i]);
  return measure(path.reverse());
}

function measure(stations){
  const distances = [0];
  stations.slice(1).forEach(({point}, i) => distances.push(distances[i] + Math.hypot(...point.map((value,j) => value - stations[i].point[j]))));
  const length = distances.at(-1);
  return {stations, length, at(distance) {
    const clamped = Math.max(0, Math.min(length, distance));
    const i = Math.max(0, distances.findIndex(d => d >= clamped) - 1);
    const a = stations[i], b = stations[i + 1];
    const fraction = (clamped - distances[i]) / (distances[i + 1] - distances[i] || 1);
    return {station: fraction < .5 ? a : b, distance: clamped, point: a.point.map((value,j) => value + fraction * (b.point[j] - value))};
  }};
}
