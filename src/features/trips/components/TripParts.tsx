import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Label, Text } from '~/shared/components/ui';
import { linkBoardRepo, savedLinkRepo } from '~/db/repositories/links';
import { tripRepo } from '~/db/repositories/trips';
import type { LinkBoard, SavedLink, Trip } from '~/db/schema';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { boardKind, sortBoards } from '~/features/links/logic/boards';
import { LinkThumb } from '~/features/links/components/LinkParts';
import { parseStoredPlan } from '../logic/tripPlan';
import { formatTripDates, parseCollectionIds, tripLinks, tripTiming } from '../logic/trips';

type IconName = keyof typeof Ionicons.glyphMap;

/** The add-on's colour: indigo, the one hue no other add-on uses. */
export const TRIPS_COLOR = '#4F46E5';

/** Trips, collections and links, re-read whenever the screen regains focus. */
export function useTripsData() {
  const [data, setData] = useState<{ trips: Trip[]; boards: LinkBoard[]; links: SavedLink[] }>({
    trips: [],
    boards: [],
    links: [],
  });
  const reload = useCallback(() => {
    try {
      setData({ trips: tripRepo.all(), boards: linkBoardRepo.all(), links: savedLinkRepo.all() });
    } catch {
      // Tables are created at launch; a failed read shows as empty, not a crash.
      setData({ trips: [], boards: [], links: [] });
    }
  }, []);
  useFocusEffect(reload);
  return { ...data, reload };
}

/**
 * One trip in the list: a picture from its links (or a calm tile), the name,
 * where and when, a countdown, and whether it has a plan yet.
 */
export function TripCard({ trip, links, onPress, onLongPress }: {
  trip: Trip;
  links: readonly SavedLink[];
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const { colors, mode, radius, space, shadow } = useTheme();
  const own = tripLinks(links, parseCollectionIds(trip.collectionIds));
  const cover = own.find((l) => l.imageUrl) ?? own[0];
  const timing = tripTiming(trip.startsOn, trip.endsOn);
  const dates = formatTripDates(trip.startsOn, trip.endsOn);
  const plan = parseStoredPlan(trip.aiPlan);
  const wash = washFor(TRIPS_COLOR, mode);
  const pill =
    timing.phase === 'now'
      ? { bg: colors.completedSoft, ink: colors.completed }
      : timing.phase === 'upcoming'
        ? { bg: colors.accentSoft, ink: colors.accentInk }
        : { bg: colors.surfaceSunken, ink: colors.inkSecondary };

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`${trip.name}${trip.place ? `, ${trip.place}` : ''}, ${dates ?? 'no dates'}, ${timing.label}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: space.md,
        padding: space.md,
        borderRadius: radius.lg,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.hairline,
        opacity: pressed ? 0.85 : 1,
        ...shadow.card,
      })}
    >
      {cover ? (
        <LinkThumb link={cover} width={76} height={76} />
      ) : (
        <View style={{ width: 76, height: 76, borderRadius: radius.md, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="airplane-outline" size={30} color={readableOn(TRIPS_COLOR, wash)} />
        </View>
      )}
      <View style={{ flex: 1, gap: 3, justifyContent: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Text variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>
            {trip.name}
          </Text>
          {trip.pinned ? <Ionicons name="pin" size={13} color={colors.inkMuted} /> : null}
        </View>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {[trip.place, dates].filter(Boolean).join(' · ') || 'Not set'}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: 2 }}>
          <View style={{ paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: pill.bg }}>
            <Text variant="label" color={pill.ink}>
              {timing.label.toUpperCase()}
            </Text>
          </View>
          <Text variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
            {plan ? `Plan ready · ${plan.days.length} ${plan.days.length === 1 ? 'day' : 'days'}` : own.length ? `${own.length} links` : 'No plan yet'}
          </Text>
        </View>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} style={{ alignSelf: 'center' }} />
    </Pressable>
  );
}

/**
 * Choose which collections feed a trip — any number. Each chip says how many
 * links it would bring.
 */
export function CollectionPicker({
  boards,
  links,
  value,
  onChange,
  onNew,
  hideLabel = false,
}: {
  boards: readonly LinkBoard[];
  links: readonly SavedLink[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  onNew?: () => void;
  /** The caller already titles this section. */
  hideLabel?: boolean;
}) {
  const { colors, mode, radius, space } = useTheme();
  const selected = new Set(value);
  const count = (id: string) => links.filter((l) => l.boardId === id).length;
  return (
    <View style={{ gap: space.sm }}>
      {hideLabel ? null : <Label>LINKS FROM YOUR COLLECTIONS</Label>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.sm, paddingRight: space.lg }}>
        {sortBoards(boards).map((b) => {
          const on = selected.has(b.id);
          const kind = boardKind(b.kind);
          const color = b.color ?? kind.color;
          const wash = washFor(color, mode);
          const ink = readableOn(color, wash);
          return (
            <Pressable
              key={b.id}
              onPress={() => onChange(on ? value.filter((x) => x !== b.id) : [...value, b.id])}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${b.name}, ${count(b.id)} links`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: space.md,
                paddingVertical: space.sm,
                borderRadius: radius.pill,
                backgroundColor: on ? wash : colors.surface,
                borderWidth: on ? 2 : 1,
                borderColor: on ? ink : colors.hairlineStrong,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Ionicons name={on ? 'checkmark-circle' : ((b.icon ?? kind.icon) as IconName)} size={15} color={ink} />
              <Text variant="small" color={on ? ink : colors.ink} style={{ fontWeight: on ? '800' : '600' }}>
                {b.name}
              </Text>
              <Text variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                {count(b.id)}
              </Text>
            </Pressable>
          );
        })}
        {onNew ? (
          <Pressable
            onPress={onNew}
            accessibilityRole="button"
            accessibilityLabel="New collection"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: space.md,
              paddingVertical: space.sm,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: colors.hairlineStrong,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Ionicons name="add" size={15} color={colors.accentInk} />
            <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
              New collection
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
      <Text variant="caption" tone="muted">
        {boards.length === 0
          ? 'No collections yet. You can plan without links — the planner suggests places itself.'
          : 'Reels, posts and places in these are planned into the trip. None is fine too.'}
      </Text>
    </View>
  );
}
