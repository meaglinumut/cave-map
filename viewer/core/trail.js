export function createTrail(survey, config) {
  const mapped = survey.main.filter(Boolean).map(point => {
    const match = survey.stations.find(station => Math.hypot(...point.map((value, i) => value - station.point[i])) < .001);
    if (!match) throw new Error('Ana ölçüm hattında doğrulanamayan istasyon.');
    return match;
  });
  const start = mapped.findIndex(station => station.id === config.entranceId);
  const finish = mapped.findIndex((station, i) => i > start && station.id === config.bottomId);
  if (start < 0 || finish < 0) throw new Error('Ana hattın giriş veya dip istasyonu bulunamadı.');
  const stations = mapped.slice(start, finish + 1);
  const distances = [0];
  stations.slice(1).forEach(({point}, i) => distances.push(distances[i] + Math.hypot(...point.map((value,j) => value - stations[i].point[j]))));
  const length = distances.at(-1);
  return {stations, length, at(distance) {
    const clamped = Math.max(0, Math.min(length, distance));
    const i = Math.max(0, distances.findIndex(d => d >= clamped) - 1);
    const a = stations[i], b = stations[i + 1];
    const fraction = (clamped - distances[i]) / (distances[i + 1] - distances[i]);
    return {station: fraction < .5 ? a : b, distance: clamped, point: a.point.map((value,j) => value + fraction * (b.point[j] - value))};
  }};
}
