import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { addDays, type CycleModel, type Goal } from '../logic/cycle';
import { dayKind, headline, kindMark, KIND_WORD, type DayKind } from '../logic/guide';
import { KindDot } from './CycleParts';
import { kindLook, MARK_ICON, useCyclePalette } from './cycleVisual';

const SIZE = 248;
const STROKE = 22;
const MID = SIZE / 2;
const R = MID - STROKE / 2 - 7;

const point = (angle: number) => [MID + R * Math.sin(angle), MID - R * Math.cos(angle)] as const;

/**
 * This cycle as a ring that starts at the top and runs clockwise, one band a
 * day. The dot is today; the middle says the one thing that matters now.
 */
export function CycleRing({ model, goal, today }: { model: CycleModel; goal: Goal; today: string }) {
  const { colors, space } = useTheme();
  const palette = useCyclePalette();
  const current = model.current;
  if (!current) return null;

  const cycleDay = model.today.cycleDay ?? 1;
  // A very late period would otherwise draw hundreds of slivers.
  const length = Math.min(90, Math.max(current.length, cycleDay));
  const todayIndex = Math.min(cycleDay, length) - 1;
  const step = (2 * Math.PI) / length;
  const kinds = Array.from({ length }, (_, i) => dayKind(model, goal, model.info(addDays(current.start, i))));
  const shown: DayKind[] = [...new Set(kinds)].filter(
    // Ovulation is the last best day, in the same colour.
    (k) => k !== 'low' && k !== 'unknown' && !(k === 'ovulation' && kinds.includes('best')),
  );
  const [beadX, beadY] = point((todayIndex + 0.5) * step);
  const head = headline(model, goal, today);
  // One icon a band, clear of today's bead.
  const bandMarks = () =>
    runs.flatMap(({ kind, from, to }) => {
      const mark = kindMark(kind, goal);
      const [x, y] = point(((from + to) / 2) * step);
      if (!mark || Math.hypot(x - beadX, y - beadY) < 28 || (to - from) * step * R < 24) return [];
      return [{ key: from, x, y, icon: MARK_ICON[mark], ink: kindLook(kind, colors, palette).ink }];
    });
  const band = (kind: DayKind) => kindLook(kind, colors, palette).fill ?? palette.track;

  // Neighbouring days of one meaning are one smooth, round-ended band. Best and
  // ovulation share a colour, so they join.
  const runs: { color: string; kind: DayKind; from: number; to: number }[] = [];
  kinds.forEach((kind, i) => {
    if (kind === 'low' || kind === 'unknown') return;
    const color = band(kind);
    const prev = runs[runs.length - 1];
    if (prev && prev.color === color && prev.to === i) prev.to = i + 1;
    else runs.push({ color, kind, from: i, to: i + 1 });
  });

  return (
    <View style={{ alignItems: 'center', gap: space.md }}>
      <View
        accessible
        accessibilityLabel={`${head.eyebrow}. ${head.title}`}
        style={{ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' }}
      >
        <Svg width={SIZE} height={SIZE} style={{ position: 'absolute' }}>
          <Circle cx={MID} cy={MID} r={R - STROKE / 2 - 5} fill={colors.surface} />
          <Circle cx={MID} cy={MID} r={R} stroke={palette.track} strokeWidth={STROKE} fill="none" />
          {runs.map(({ color, from, to }) => {
            // Round ends reach half a stroke past the path, so it is pulled in by that.
            const inset = STROKE / 2 / R + 0.015;
            let a = from * step + inset;
            let b = to * step - inset;
            if (b <= a) {
              a = ((from + to) / 2) * step;
              b = a + 0.001;
            }
            const [x1, y1] = point(a);
            const [x2, y2] = point(b);
            return (
              <Path
                key={from}
                d={`M ${x1} ${y1} A ${R} ${R} 0 ${b - a > Math.PI ? 1 : 0} 1 ${x2} ${y2}`}
                stroke={color}
                strokeWidth={STROKE}
                strokeLinecap="round"
                fill="none"
              />
            );
          })}
          <Circle cx={beadX} cy={beadY} r={15} fill={colors.surface} stroke={palette.primary} strokeWidth={2.5} />
        </Svg>
        {bandMarks().map(({ key, x, y, icon, ink }) => (
          <View key={key} pointerEvents="none" style={{ position: 'absolute', left: x - 7, top: y - 7 }}>
            <Ionicons name={icon} size={14} color={ink} />
          </View>
        ))}
        <View pointerEvents="none" style={{ position: 'absolute', left: beadX - 8, top: beadY - 8 }}>
          <View style={{ width: 12, height: 12, margin: 2, borderRadius: 6, backgroundColor: palette.primary }} />
        </View>
        <View style={{ width: 150, alignItems: 'center', gap: space.xs }}>
          <Text variant="small" tone="secondary" style={{ textAlign: 'center' }}>
            {head.eyebrow}
          </Text>
          <Text variant="title" color={palette.accent} style={{ textAlign: 'center' }} numberOfLines={3} adjustsFontSizeToFit>
            {head.title}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.md, rowGap: space.xs }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
          <Ionicons name="radio-button-on" size={18} color={palette.primary} />
          <Text variant="caption">Today</Text>
        </View>
        {shown.map((kind) => (
          <View key={kind} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <KindDot kind={kind} goal={goal} size={20} />
            <Text variant="caption">{KIND_WORD[kind]}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
