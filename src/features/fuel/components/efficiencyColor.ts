import type { EfficiencyBand } from '~/features/fuel/logic/fuel';
import { readableOn } from '~/shared/theme';

type Palette = { completed: string; pending: string; danger: string; surface: string };

/** Green above the average, amber around it, red below: the same wherever a tank is shown. */
export function bandColor(band: EfficiencyBand, colors: Palette): string {
  return band === 'above' ? colors.completed : band === 'below' ? colors.danger : colors.pending;
}

/** The same, dark or light enough to read as text on a card. */
export function bandInk(band: EfficiencyBand, colors: Palette): string {
  return readableOn(bandColor(band, colors), colors.surface);
}

export const BAND_LABEL: Record<EfficiencyBand, string> = {
  above: 'Better',
  around: 'Average',
  below: 'Worse',
};
