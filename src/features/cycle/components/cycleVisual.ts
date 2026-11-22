import type { Ionicons } from '@expo/vector-icons';
import type { ThemeColors } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import type { DayKind, DayMark } from '../logic/guide';
import { CYCLE_PALETTE, type CyclePalette } from './cyclePalette';

type IconName = keyof typeof Ionicons.glyphMap;

/** This theme's palette. */
export function useCyclePalette(): CyclePalette {
  return CYCLE_PALETTE[useTheme().mode];
}

export const MARK_ICON: Record<DayMark, IconName> = {
  drop: 'water',
  dropOutline: 'water-outline',
  lock: 'lock-closed',
  // Closed as well: an open lock would say the day is safe.
  lockOutline: 'lock-closed-outline',
  heart: 'heart',
  heartOutline: 'heart-outline',
  flower: 'flower',
  flowerOutline: 'flower-outline',
  leaf: 'leaf-outline',
  clock: 'time',
};

export interface KindLook {
  /** null = no fill. */
  fill: string | null;
  ink: string;
  border: string | null;
}

/*
 * One look per meaning, the same in the calendar, the ring and the keys. The
 * stronger the meaning, the deeper the fill. The one dashed edge is the period
 * that has not happened yet. The icon says the same without colour (kindMark).
 */
export function kindLook(kind: DayKind, colors: ThemeColors, palette: CyclePalette): KindLook {
  const look = (fill: string | null, ink: string, border: string | null = null): KindLook => ({ fill, ink, border });
  switch (kind) {
    case 'period':
      return look(palette.period, palette.onPeriod);
    case 'expected':
      return look(palette.periodSoft, palette.onPeriodSoft, palette.periodEdge);
    case 'best':
      return look(palette.best, palette.onBest);
    case 'ovulation':
      return look(palette.best, palette.onBest);
    case 'fertile':
      return look(palette.fertile, palette.onFertile);
    case 'maybe':
      return look(palette.maybe, palette.onMaybe);
    case 'care':
      return look(palette.care, palette.onCare);
    case 'protect':
      return look(palette.protect, palette.onProtect);
    case 'late':
      return look(palette.late, palette.onLate);
    case 'unknown':
      return look(null, colors.inkSecondary);
    case 'low':
      return look(null, colors.ink);
  }
}
