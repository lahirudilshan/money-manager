/**
 * The companies that sell road fuel in Sri Lanka.
 *
 * A short fixed list rather than only a free-text box: the station is useful
 * when it is written the same way every time — "Ceypetco", "CEYPETCO" and
 * "ceypetco " are three different strings to any grouping or filter.
 *
 * Shell is RM Parks' brand here; United Petroleum left the market. "Other" is
 * in the picker for anything else and stores what was typed.
 */

export interface FuelStation {
  id: string;
  /** What the user sees and what is stored. */
  name: string;
}

export const FUEL_STATIONS: FuelStation[] = [
  { id: 'ceypetco', name: 'Ceypetco' },
  { id: 'ioc', name: 'Lanka IOC' },
  { id: 'sinopec', name: 'Sinopec' },
  { id: 'shell', name: 'Shell' },
  { id: 'laugfs', name: 'LAUGFS' },
];

export function isListedStation(name: string): boolean {
  return FUEL_STATIONS.some((s) => s.name === name);
}
