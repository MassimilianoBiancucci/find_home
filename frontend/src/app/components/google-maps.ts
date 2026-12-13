/**
 * A Google Maps link for a place: with a name, a search for that name around the spot (Google shows the business
 * with its hours and reviews when it knows it); without one, a pin on the coordinates.
 */
export function googleMapsUrl(lat: number, lon: number, name?: string | null): string {
  const at = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return name?.trim()
    ? `https://www.google.com/maps/search/${encodeURIComponent(name.trim())}/@${at},18z`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(at)}`;
}

/** Open a place in Google Maps in a new tab. */
export function openInGoogleMaps(lat: number, lon: number, name?: string | null): void {
  window.open(googleMapsUrl(lat, lon, name), '_blank', 'noopener');
}
