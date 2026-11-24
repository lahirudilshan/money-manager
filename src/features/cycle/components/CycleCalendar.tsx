import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Surface, Text } from '~/shared/components/ui';
import { MONTH_NAMES } from '~/shared/lib/dates';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { dayNumber, fromIso, toIso, type CycleModel, type Goal } from '../logic/cycle';
import { dayMark, dayMeaning, dayWord, fertileDuringPeriod, kindWord, legendKinds, shownKind } from '../logic/guide';
import { KindDot, SoftButton } from './CycleParts';
import { kindLook, MARK_ICON, useCyclePalette } from './cycleVisual';

type IconName = keyof typeof Ionicons.glyphMap;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LONG_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PAST_MONTHS = 24;
const AHEAD_MONTHS = 6;

/** "Saturday 14 November". */
export function dayTitle(day: string): string {
  const d = fromIso(day);
  return `${LONG_WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`;
}

function NavButton({ icon, label, onPress, disabled }: { icon: IconName; label: string; onPress: () => void; disabled: boolean }) {
  const palette = useCyclePalette();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: palette.blush,
        opacity: disabled ? 0.3 : pressed ? 0.7 : 1,
      })}
    >
      <Ionicons name={icon} size={18} color={palette.onBlush} />
    </Pressable>
  );
}

/** The month both calendars share: header, weekdays, and one row a week. */
function Month({
  today,
  startAt,
  ahead,
  renderDay,
}: {
  today: string;
  startAt: string;
  ahead: number;
  renderDay: (day: string) => React.ReactNode;
}) {
  const { space } = useTheme();
  const base = fromIso(today);
  const [offset, setOffset] = useState(() => {
    const d = fromIso(startAt);
    const months = (d.getFullYear() - base.getFullYear()) * 12 + d.getMonth() - base.getMonth();
    return Math.max(-PAST_MONTHS, Math.min(ahead, months));
  });
  const first = new Date(base.getFullYear(), base.getMonth() + offset, 1);
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: first.getDay() }, () => null),
    ...Array.from({ length: count }, (_, i) => toIso(new Date(first.getFullYear(), first.getMonth(), i + 1))),
  ];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));

  return (
    <View style={{ gap: space.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
        <NavButton icon="chevron-back" label="Previous month" disabled={offset <= -PAST_MONTHS} onPress={() => setOffset((o) => o - 1)} />
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text variant="heading">{`${MONTH_NAMES[first.getMonth()]} ${first.getFullYear()}`}</Text>
          {offset !== 0 ? (
            <Pressable onPress={() => setOffset(0)} accessibilityRole="button" accessibilityLabel="Back to this month" hitSlop={10}>
              <Text variant="caption" tone="secondary" style={{ textDecorationLine: 'underline' }}>
                Back to this month
              </Text>
            </Pressable>
          ) : null}
        </View>
        <NavButton icon="chevron-forward" label="Next month" disabled={offset >= ahead} onPress={() => setOffset((o) => o + 1)} />
      </View>
      <View style={{ flexDirection: 'row' }}>
        {WEEKDAYS.map((d) => (
          <Text key={d} variant="caption" tone="secondary" style={{ flex: 1, textAlign: 'center' }}>
            {d}
          </Text>
        ))}
      </View>
      {weeks.map((week, i) => (
        <View key={i} style={{ flexDirection: 'row' }}>
          {week.map((day, j) => (
            <View key={day ?? `blank-${j}`} style={{ flex: 1, height: 54, alignItems: 'center', justifyContent: 'center' }}>
              {day ? renderDay(day) : null}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * The calendar: every day coloured by what it means, the key under it, and
 * the tapped day explained in a sentence.
 */
export function CycleCalendar({
  model,
  goal,
  today,
  loggedDays,
  onOpenDay,
}: {
  model: CycleModel;
  goal: Goal;
  today: string;
  /** Days with notes, shown as a small dot. */
  loggedDays: ReadonlySet<string>;
  onOpenDay: (day: string) => void;
}) {
  const { colors, radius, space } = useTheme();
  const palette = useCyclePalette();
  const [selected, setSelected] = useState(today);
  const info = model.info(selected);
  const kind = shownKind(model, goal, info);
  const future = dayNumber(selected) > dayNumber(today);

  return (
    <Surface style={{ gap: space.md }}>
      <Month
        today={today}
        startAt={today}
        ahead={AHEAD_MONTHS}
        renderDay={(day) => {
          const d = model.info(day);
          const k = shownKind(model, goal, d);
          const look = kindLook(k, colors, palette);
          const egg = k === 'ovulation';
          const also = fertileDuringPeriod(model, goal, d);
          // A little larger than the other days, and nothing else on it.
          const dot = egg ? 42 : 40;
          const mark = dayMark(model, goal, d);
          const alsoColor = goal === 'avoid' ? palette.onProtect : palette.onMaybe;
          const isToday = day === today;
          const on = day === selected;
          return (
            <Pressable
              onPress={() => setSelected(day)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${dayTitle(day)}${isToday ? ', today' : ''}, ${dayWord(model, goal, d)}${also && !egg ? ', may also be fertile' : ''}`}
              style={{ width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' }}
            >
              <View
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 23,
                  borderWidth: 2,
                  borderColor: on ? palette.accent : isToday ? colors.inkSecondary : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <View
                  style={{
                    width: dot,
                    height: dot,
                    borderRadius: dot / 2,
                    backgroundColor: look.fill ?? 'transparent',
                    borderWidth: look.border ? 1.5 : 0,
                    borderStyle: look.border ? 'dashed' : 'solid',
                    borderColor: look.border ?? 'transparent',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {mark ? <Ionicons name={MARK_ICON[mark]} size={egg ? 16 : 13} color={look.ink} /> : null}
                  <Text variant={mark ? 'caption' : 'small'} color={look.ink} style={{ fontWeight: isToday ? '800' : '700', fontVariant: ['tabular-nums'] }}>
                    {Number(day.slice(8))}
                  </Text>
                </View>
                {also && !egg ? (
                  // Bleeding and fertile at once: the drop inside, this on the corner.
                  <View
                    style={{
                      position: 'absolute',
                      top: -3,
                      right: -3,
                      width: 18,
                      height: 18,
                      borderRadius: 9,
                      backgroundColor: colors.surface,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Ionicons name={goal === 'avoid' ? MARK_ICON.shield : goal === 'conceive' ? MARK_ICON.heart : MARK_ICON.leaf} size={12} color={alsoColor} />
                  </View>
                ) : null}
                {loggedDays.has(day) ? (
                  <View style={{ position: 'absolute', bottom: -5, width: 5, height: 5, borderRadius: 3, backgroundColor: colors.inkSecondary }} />
                ) : null}
              </View>
            </Pressable>
          );
        }}
      />

      <View style={{ gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: palette.hero }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <KindDot kind={kind} goal={goal} mark={dayMark(model, goal, info)} size={36} />
          <View style={{ flex: 1 }}>
            <Text variant="caption" tone="secondary">
              {`${selected === today ? 'Today, ' : ''}${dayTitle(selected)}${info.cycleDay ? ` · day ${info.cycleDay}` : ''}`}
            </Text>
            <Text variant="bodyStrong">{dayWord(model, goal, info)}</Text>
          </View>
        </View>
        <Text variant="small" tone="secondary">
          {dayMeaning(model, goal, info)}
        </Text>
        <SoftButton
          label={future ? 'More about this day' : 'Add period or notes'}
          icon={future ? 'information-circle-outline' : 'create-outline'}
          onPress={() => onOpenDay(selected)}
        />
      </View>

      <View style={{ gap: space.sm, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.hairline }}>
        <Text variant="bodyStrong">What the icons mean</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: space.sm }}>
          {legendKinds(model, goal).map((k) => (
            <View key={k} style={{ width: '50%', flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingRight: space.xs }}>
              <KindDot kind={k} goal={goal} size={28} />
              <Text variant="caption" style={{ flex: 1 }}>
                {kindWord(k, goal)}
              </Text>
            </View>
          ))}
        </View>
        <Text variant="caption" tone="secondary">
          The circled day is today. A dot under a day means notes. Days ahead are estimates.
        </Text>
      </View>
    </Surface>
  );
}

/**
 * Tap days to choose them, for setup and logging. Past and today only: a
 * period that has not started cannot be logged.
 */
export function DayPicker({
  today,
  selected,
  range,
  onPick,
}: {
  today: string;
  selected: ReadonlySet<string>;
  /** Shaded between the chosen ends of a period. */
  range?: { from: string; to: string };
  onPick: (day: string) => void;
}) {
  const { colors } = useTheme();
  const palette = useCyclePalette();
  const t = dayNumber(today);
  const [startAt] = useState(() => [...selected].sort().pop() ?? today);
  return (
    <Surface>
      <Month
        today={today}
        startAt={startAt}
        ahead={0}
        renderDay={(day) => {
          const on = selected.has(day);
          const n = dayNumber(day);
          const future = n > t;
          const between = range && n >= dayNumber(range.from) && n <= dayNumber(range.to);
          const fill = on ? palette.period : between ? palette.periodSoft : 'transparent';
          const ink = on ? palette.onPeriod : between ? palette.onPeriodSoft : colors.ink;
          return (
            <Pressable
              onPress={() => onPick(day)}
              disabled={future}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled: future }}
              accessibilityLabel={`${dayTitle(day)}${day === today ? ', today' : ''}`}
              style={({ pressed }) => ({
                width: 42,
                height: 42,
                borderRadius: 21,
                backgroundColor: fill,
                borderWidth: day === today && !on ? 1.5 : 0,
                borderColor: palette.accent,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: future ? 0.25 : pressed ? 0.6 : 1,
              })}
            >
              <Text variant="small" color={ink} style={{ fontWeight: on ? '800' : '600', fontVariant: ['tabular-nums'] }}>
                {Number(day.slice(8))}
              </Text>
            </Pressable>
          );
        }}
      />
    </Surface>
  );
}
