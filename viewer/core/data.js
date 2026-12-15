export async function read(url, type = 'json', options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`${response.status} · ${new URL(url).pathname.split('/').at(-1)}`);
  return response[type]();
}

const radians = Math.PI / 180;
export function geographicFrame({ longitude, latitude, radius }) {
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

export function adaptSurvey(data) {
  const stations = data.stations.map(([id, surface, gap, lat, lon], i) => ({id, surface, gap, lat, lon, point: data[2][i]}));
  return {stations, grid: data.z, lines: data[1], main: data[6]};
}

export function format(value, digits = 0) {
  return value.toLocaleString('tr-TR', {minimumFractionDigits: digits, maximumFractionDigits: digits});
}
