// How navigation-database values read in the interface, the way pilots write them.

function dm(value: number, positive: string, negative: string): string {
  const hemisphere = value < 0 ? negative : positive;
  let deg = Math.floor(Math.abs(value));
  let minutes = Math.round((Math.abs(value) - deg) * 600) / 10;
  if (minutes >= 60) {
    deg += 1;
    minutes = 0;
  }
  return `${deg}°${minutes.toFixed(1).padStart(4, '0')}′ ${hemisphere}`;
}

/** "40°38.4′ N 73°46.7′ W" */
export function formatPosition(lat: number, lon: number): string {
  return `${dm(lat, 'N', 'S')} ${dm(lon, 'E', 'W')}`;
}

/** "13° W", "1.5° E", "0°" */
export function formatVariation(degrees: number): string {
  if (degrees === 0) return '0°';
  return `${Math.abs(degrees)}° ${degrees > 0 ? 'E' : 'W'}`;
}
