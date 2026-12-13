import { describe, expect, it } from 'vitest';
import { googleMapsUrl } from './google-maps';

describe('Google Maps links', () => {
  it('searches a named place around its spot, and pins a place without a name', () => {
    expect(googleMapsUrl(59.3123456, 18.0712, 'ICA Nära Årsta')).toBe('https://www.google.com/maps/search/ICA%20N%C3%A4ra%20%C3%85rsta/@59.312346,18.071200,18z');
    expect(googleMapsUrl(59.3, 18.07, null)).toBe('https://www.google.com/maps/search/?api=1&query=59.300000%2C18.070000');
    expect(googleMapsUrl(59.3, 18.07, '  ')).toContain('api=1&query=');
  });
});
