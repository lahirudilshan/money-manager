import type { Ionicons } from '@expo/vector-icons';
import type { VehicleKind } from '~/db/schema';

/** Icon per vehicle kind, so switcher chips and rows read at a glance. */
export const KIND_ICON: Record<VehicleKind, keyof typeof Ionicons.glyphMap> = {
  car: 'car-sport-outline',
  bike: 'bicycle-outline',
  van: 'bus-outline',
  three_wheeler: 'car-outline',
  other: 'ellipsis-horizontal-outline',
};

/** The stored accent for a new vehicle of this kind (category palette: blue / emerald). */
export const kindColor = (kind: VehicleKind): string => (kind === 'bike' ? '#0F6FDE' : '#0E9F6E');

/** "Toyota Aqua" from make + model — a name for the user who left Name empty. */
export function nameFrom(make: string, model: string): string {
  return [make.trim(), model.trim()].filter(Boolean).join(' ');
}
