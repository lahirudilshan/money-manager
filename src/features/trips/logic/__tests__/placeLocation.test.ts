import { describe, expect, it } from 'vitest';
import { formatDrive, isShortMapsLink, parseCoordinates } from '../placeLocation';

describe('parseCoordinates — what Google Maps hands out', () => {
  it.each([
    ['6.0329, 80.2168', { lat: 6.0329, lng: 80.2168 }],
    ['6.0329 80.2168', { lat: 6.0329, lng: 80.2168 }],
    ['https://www.google.com/maps/place/Secret+Beach/@5.9441,80.4565,17z/data=x', { lat: 5.9441, lng: 80.4565 }],
    // The pin itself beats where the screen was centred.
    ['https://www.google.com/maps/place/X/@5.90,80.40,15z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d5.9441!4d80.4565', { lat: 5.9441, lng: 80.4565 }],
    ['https://maps.google.com/?q=7.2906,80.6337', { lat: 7.2906, lng: 80.6337 }],
    ['https://www.google.com/maps/search/?api=1&query=7.2906%2C80.6337', { lat: 7.2906, lng: 80.6337 }],
  ])('%s', (input, expected) => {
    expect(parseCoordinates(input)).toEqual(expected);
  });

  it('is null for a search, nonsense or an impossible point', () => {
    expect(parseCoordinates('Mirissa Beach')).toBeNull();
    expect(parseCoordinates('0, 0')).toBeNull();
    expect(parseCoordinates('95, 80')).toBeNull();
    expect(parseCoordinates('')).toBeNull();
  });

  it('knows a short link needs opening first', () => {
    expect(isShortMapsLink('https://maps.app.goo.gl/AbC123')).toBe(true);
    expect(isShortMapsLink('https://www.google.com/maps/@6,80,15z')).toBe(false);
  });
});

describe('formatDrive', () => {
  it('reads like a road sign', () => {
    expect(formatDrive(4_250, 600)).toBe('4.3 km · 10 min');
    expect(formatDrive(42_400, 4_200)).toBe('42 km · 1 h 10 min');
    expect(formatDrive(120_000, 7_200)).toBe('120 km · 2 h');
  });
});
