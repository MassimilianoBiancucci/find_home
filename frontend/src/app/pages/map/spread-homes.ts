import { GeoCollection } from '../../models';

/** Metres between two neighbours on the ring: apart from about zoom 15, still on their building. */
const GAP_M = 22;
const M_PER_DEG_LAT = 111_320;

/**
 * Homes at exactly the same coordinates (several flats of one building, or ads that give only the street) drawn in a
 * small ring around their spot, else the one with the best score hides the others at every zoom. The order on the ring
 * follows the id, so a new score or status moves nothing. A moved home keeps its true position in its properties
 * (`lat`, `lon`); a home alone on its spot stays there.
 */
export function spreadHomes<T extends GeoCollection | { type: 'FeatureCollection'; features: any[] }>(fc: T): T {
  const spots = new Map<string, number[]>();
  const features: any[] = fc.features;
  features.forEach((f, i) => {
    const [lon, lat] = f.geometry?.coordinates ?? [];
    if (lon == null || lat == null) return;
    const key = `${(+lon).toFixed(5)},${(+lat).toFixed(5)}`;
    spots.set(key, [...(spots.get(key) ?? []), i]);
  });
  const out = [...features];
  for (const at of spots.values()) {
    if (at.length < 2) continue;
    const id = (i: number) => String(features[i].properties?.short_id ?? '');
    at.sort((a, b) => id(a).localeCompare(id(b)));
    const [lon0, lat0] = features[at[0]].geometry.coordinates.map(Number);
    const r = GAP_M / 2 / Math.sin(Math.PI / at.length);
    at.forEach((i, n) => {
      const a = (2 * Math.PI * n) / at.length;                     // the first one east, then counter-clockwise
      const f = features[i], [lon, lat] = f.geometry.coordinates;
      out[i] = { ...f, properties: { ...f.properties, lon: +lon, lat: +lat }, geometry: { ...f.geometry, coordinates: [
        lon0 + (r * Math.cos(a)) / (M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180)), lat0 + (r * Math.sin(a)) / M_PER_DEG_LAT] } };
    });
  }
  return { ...fc, features: out };
}
