import { describe, expect, it } from 'vitest';
import { palette as app } from '~/shared/theme';
import { CYCLE_PALETTE } from '../cyclePalette';

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe.each(['light', 'dark'] as const)('cycle palette, %s', (mode) => {
  const p = CYCLE_PALETTE[mode];
  const colors = app[mode];
  it.each([
    ['button', p.onPrimary, p.primary],
    ['pink on a card', p.accent, colors.surface],
    ['pink on the canvas', p.accent, colors.canvas],
    ['pink on the hero', p.accent, p.hero],
    ['blush', p.onBlush, p.blush],
    ['hero text', colors.ink, p.hero],
    ['hero note', colors.inkSecondary, p.hero],
    ['period', p.onPeriod, p.period],
    ['expected', p.onPeriodSoft, p.periodSoft],
    ['best', p.onBest, p.best],
    ['egg release', p.onEgg, p.egg],
    ['fertile', p.onFertile, p.fertile],
    ['maybe', p.onMaybe, p.maybe],
    ['care', p.onCare, p.care],
    ['protect', p.onProtect, p.protect],
    ['late', p.onLate, p.late],
  ])('%s reads', (_name, ink, ground) => {
    expect(contrast(ink, ground)).toBeGreaterThanOrEqual(4.5);
  });
});
