import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { Button, GradientButton, Label, Surface, Text } from '~/shared/components/ui';
import { savedLinkRepo } from '~/db/repositories/links';
import { tripRepo } from '~/db/repositories/trips';
import type { SavedLink } from '~/db/schema';
import { formatMoney } from '~/shared/lib/money';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { parseEnabled } from '~/shared/lib/miniApps';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { boardKind, childrenOf, parentOf, sortBoards } from '~/features/links/logic/boards';
import { formatTripDates, parseCollectionIds, tripTiming } from '~/features/trips/logic/trips';
import { boardProgress, platformCounts, sortLinks } from '~/features/links/logic/linkList';
import { MoveSheet } from '~/features/links/components/BoardPicker';
import {
  CollectionRow,
  LinkRow,
  PlatformChip,
  TagFilterRow,
  linkActions,
  openLink,
  useLinksData,
} from '~/features/links/components/LinkParts';
import { fillMissingPreviews } from '~/features/links/services/linkService';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * One collection: its header (a wishlist's total), the trips that plan
 * around it, a filter by platform, then the links still to do and the done.
 *
 * `?id=unsorted` shows the links on no board, so a share that skipped the
 * board picker is never lost.
 */
export default function LinkBoardScreen() {
  const { colors, mode, radius, space } = useTheme();
  const router = useRouter();
  const currency = useAppSelector((s) => s.currency);
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { boards, links, reload } = useLinksData();
  const [platform, setPlatform] = useState<string | null>(null);
  /** Tag chip filter — this page filters; text search is the global Search. */
  const [tag, setTag] = useState<string | null>(null);
  const [moving, setMoving] = useState<SavedLink | null>(null);
  const [thumbs, setThumbs] = useState(0);

  const isUnsorted = id === 'unsorted';
  const board = isUnsorted ? undefined : boards.find((b) => b.id === id);
  const parent = board ? parentOf(board, boards) : null;
  const subs = useMemo(() => (board && !parent ? sortBoards(childrenOf(boards, board.id)) : []), [board, parent, boards]);
  const kind = boardKind(board?.kind);
  const color = board?.color ?? kind.color;
  const wash = washFor(color, mode);
  const ink = readableOn(color, wash);

  const here = useMemo(() => {
    const known = new Set(boards.map((b) => b.id));
    return sortLinks(links.filter((l) => (isUnsorted ? !l.boardId || !known.has(l.boardId) : l.boardId === id)));
  }, [links, boards, id, isUnsorted]);
  const counts = useMemo(() => platformCounts(here), [here]);
  const familyCount = useMemo(() => {
    const ids = new Set(subs.map((b) => b.id));
    return here.length + links.filter((l) => l.boardId && ids.has(l.boardId)).length;
  }, [here, links, subs]);
  const byPlatform = platform ? here.filter((l) => l.platform === platform) : here;
  const filtered = useMemo(
    () => (tag ? byPlatform.filter((l) => (l.tags ?? '').split(' ').includes(tag)) : byPlatform),
    [tag, byPlatform],
  );
  const progress = boardProgress(here);

  useEffect(() => {
    if (here.length > 0) void fillMissingPreviews(here, () => setThumbs((n) => n + 1));
  }, [here]);

  // Filter that no longer matches anything (last TikTok moved away) resets itself.
  useEffect(() => {
    if (platform && !here.some((l) => l.platform === platform)) setPlatform(null);
  }, [here, platform]);

  // Trips that read this collection, and whether the Trip planner is on.
  const tripsOn = useAppSelector((st) => parseEnabled(st.miniApps).has('trips'));
  const { setMiniAppEnabled } = useAppActions();
  const usedIn = useMemo(
    () => (board ? tripRepo.all().filter((t) => parseCollectionIds(t.collectionIds).includes(board.id)) : []),
    // Re-read when the links change (focus reload) — trips change on their own screens.
    [board, links], // eslint-disable-line react-hooks/exhaustive-deps
  );

  function planTrip() {
    if (!board) return;
    const go = () => router.push(`/mini/trips/edit?collection=${board.id}`);
    if (tripsOn) {
      go();
      return;
    }
    Alert.alert(
      'Turn on Trip planner?',
      'Plan a trip around this collection: days, a free map with directions, a checklist and a budget. You can turn it off in Settings, under Add-ons.',
      [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'Turn on',
          onPress: () => {
            setMiniAppEnabled('trips', true);
            go();
          },
        },
      ],
    );
  }

  const title = isUnsorted ? 'Unsorted' : (board?.name ?? 'Collection');

  const actionsFor = (link: SavedLink) =>
    linkActions(link, {
      onEdit: () => router.push(`/mini/links/link?id=${link.id}`),
      onMove: () => setMoving(link),
      onChanged: reload,
    });

  const renderRows = (rows: SavedLink[]) => (
    <Surface padded={false} style={{ overflow: 'hidden' }}>
      {rows.map((link, i) => (
        <LinkRow
          key={link.id}
          link={link}
          first={i === 0}
          doneLabel={kind.doneLabel}
          showPrice={kind.hasPrices}
          currency={currency}
          thumbVersion={thumbs}
          onPress={() => void openLink(link.url)}
          onMore={() => actionsFor(link)}
        />
      ))}
    </Surface>
  );

  return (
    <Screen
      title={title}
      onBack={() => router.back()}
      action={
        board
          ? {
              icon: 'create-outline',
              label: 'Edit collection',
              onPress: () => router.push(`/mini/links/board-edit?id=${board.id}`),
            }
          : undefined
      }
      footer={
        <GradientButton
          label="Save a link"
          icon="add"
          onPress={() => router.push(board ? `/mini/links/link?board=${board.id}` : '/mini/links/link')}
        />
      }
    >
      {board ? (
        <Surface>
          <View style={{ gap: space.md }}>
            {parent ? (
              <Pressable
                onPress={() => router.push(`/mini/links/board?id=${parent.id}`)}
                accessibilityRole="button"
                accessibilityLabel={`Inside ${parent.name}. Open it`}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  alignSelf: 'flex-start',
                  paddingHorizontal: space.sm,
                  paddingVertical: 4,
                  borderRadius: radius.pill,
                  backgroundColor: colors.surfaceSunken,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Ionicons name="folder-open-outline" size={13} color={colors.inkSecondary} />
                <Text variant="caption" tone="secondary" style={{ fontWeight: '700' }}>
                  {`Inside ${parent.name}`}
                </Text>
                <Ionicons name="chevron-forward" size={12} color={colors.inkMuted} />
              </Pressable>
            ) : null}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.md,
              }}
            >
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: radius.md,
                  backgroundColor: wash,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name={(board.icon ?? kind.icon) as IconName} size={22} color={ink} />
              </View>
              {/* The name is already the screen title; this says what kind of collection it is. */}
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" numberOfLines={1}>
                  {kind.label}
                </Text>
                <Text variant="caption" tone="secondary">
                  {subs.length > 0
                    ? `${familyCount} ${familyCount === 1 ? 'link' : 'links'} in all · ${subs.length} ${subs.length === 1 ? 'sub-collection' : 'sub-collections'}`
                    : `${here.length} ${here.length === 1 ? 'link' : 'links'} · ${kind.hint}`}
                </Text>
              </View>
            </View>

            {kind.hasPrices && progress.priced > 0 ? (
              <Text variant="caption" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
                {`Total ${formatMoney(progress.stillToSpendMinor + progress.spentMinor)} across ${progress.priced} priced`}
              </Text>
            ) : null}

            {board.note ? (
              <Text variant="small" tone="secondary">
                {board.note}
              </Text>
            ) : null}
          </View>
        </Surface>
      ) : null}

      {board && !isUnsorted && (board.kind === 'trip' || usedIn.length > 0) ? (
        <TripsCard trips={usedIn} onPlan={planTrip} onOpen={(tripId) => router.push(`/mini/trips/trip?id=${tripId}`)} />
      ) : null}

      {board && !parent ? (
        <View style={{ gap: space.sm }}>
          <Label>{subs.length > 0 ? `INSIDE ${board.name.toUpperCase()} · ${subs.length}` : 'SUB-COLLECTIONS'}</Label>
          <Surface padded={false} style={{ overflow: 'hidden' }}>
            {subs.map((sub, i) => (
              <CollectionRow
                key={sub.id}
                compact
                first={i === 0}
                board={sub}
                links={sortLinks(links.filter((l) => l.boardId === sub.id))}
                thumbVersion={thumbs}
                onPress={() => router.push(`/mini/links/board?id=${sub.id}`)}
              />
            ))}
            <Pressable
              onPress={() => router.push(`/mini/links/board-edit?parent=${board.id}`)}
              accessibilityRole="button"
              accessibilityLabel={`New sub-collection in ${board.name}`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.md,
                padding: space.md,
                borderTopWidth: subs.length > 0 ? 1 : 0,
                borderTopColor: colors.hairline,
                backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
              })}
            >
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderStyle: 'dashed',
                  borderColor: colors.hairlineStrong,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="add" size={20} color={colors.accentInk} />
              </View>
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" color={colors.accentInk}>
                  New sub-collection
                </Text>
                <Text variant="caption" tone="secondary">
                  {subs.length > 0 ? `Sort ${board.name} further` : `Split ${board.name} up — "Food", "Stays"`}
                </Text>
              </View>
            </Pressable>
          </Surface>
        </View>
      ) : null}

      {isUnsorted ? (
        <Text variant="small" tone="secondary" style={{ paddingHorizontal: space.xs }}>
          Links you saved without choosing a collection. Tap ••• on one to move it.
        </Text>
      ) : null}

      {here.length >= 4 ? <TagFilterRow links={here} selected={tag} onSelect={setTag} /> : null}

      {counts.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: space.sm, paddingRight: space.lg }}
        >
          <PlatformChip
            label="All"
            icon="apps-outline"
            count={here.length}
            selected={platform === null}
            onPress={() => setPlatform(null)}
          />
          {counts.map(({ info, count }) => (
            <PlatformChip
              key={info.id}
              label={info.label}
              icon={info.icon}
              count={count}
              selected={platform === info.id}
              onPress={() => setPlatform(platform === info.id ? null : info.id)}
            />
          ))}
        </ScrollView>
      ) : null}

      {tag !== null && filtered.length === 0 ? (
        <Surface>
          <View
            style={{
              alignItems: 'center',
              gap: space.sm,
              paddingVertical: space.md,
            }}
          >
            <Ionicons name="pricetag-outline" size={28} color={colors.inkMuted} />
            <Text variant="heading">Nothing with that tag here</Text>
            <Text variant="small" tone="secondary" style={{ textAlign: 'center' }}>
              Clear the tag or the platform filter to see everything.
            </Text>
          </View>
        </Surface>
      ) : here.length === 0 && subs.length > 0 ? null : here.length === 0 ? (
        <Surface>
          <View
            style={{
              alignItems: 'center',
              gap: space.sm,
              paddingVertical: space.md,
            }}
          >
            <Ionicons name={(board?.icon ?? kind.icon) as IconName} size={28} color={colors.inkMuted} />
            <Text variant="heading">Nothing saved here yet</Text>
            <Text variant="small" tone="secondary" style={{ textAlign: 'center' }}>
              {board?.kind === 'trip'
                ? 'Share reels, places and stays for this trip from Instagram, TikTok or Maps — tap Share, then Dayly.'
                : 'Share a link from any app — tap Share, then Dayly — or tap Save a link to paste one.'}
            </Text>
          </View>
        </Surface>
      ) : (
        <>
          {filtered.length > 0 ? (
            <View style={{ gap: space.sm }}>
              <Label>{`LINKS · ${filtered.length}`}</Label>
              {renderRows(filtered)}
            </View>
          ) : null}
        </>
      )}

      <MoveSheet
        visible={moving !== null}
        boards={boards}
        current={moving?.boardId ?? null}
        title={moving?.title ?? ''}
        onClose={() => setMoving(null)}
        onPick={(target) => {
          if (moving) savedLinkRepo.update(moving.id, { boardId: target });
          setMoving(null);
          reload();
        }}
      />
    </Screen>
  );
}

/**
 * The hand-off to the Trip planner: the trips that already read this
 * collection, and a way to plan one with it.
 */
function TripsCard({
  trips,
  onPlan,
  onOpen,
}: {
  trips: {
    id: string;
    name: string;
    startsOn: string | null;
    endsOn: string | null;
  }[];
  onPlan: () => void;
  onOpen: (tripId: string) => void;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <Surface>
      <View style={{ gap: space.md }}>
        <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: radius.md,
              backgroundColor: colors.accentSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="airplane-outline" size={20} color={colors.accentInk} />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">{trips.length ? 'In your trips' : 'Going there?'}</Text>
            <Text variant="caption" tone="secondary">
              {trips.length
                ? 'These trips plan around the links here.'
                : 'Plan a trip with these links: days, a free map with directions, a checklist and a budget.'}
            </Text>
          </View>
        </View>
        {trips.map((t) => {
          const timing = tripTiming(t.startsOn, t.endsOn);
          return (
            <Pressable
              key={t.id}
              onPress={() => onOpen(t.id)}
              accessibilityRole="button"
              accessibilityLabel={`Open trip ${t.name}`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.sm,
                padding: space.sm,
                borderRadius: radius.md,
                backgroundColor: pressed ? colors.surfaceSunken : colors.surfaceSunken,
              })}
            >
              <Text variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>
                {t.name}
              </Text>
              <Text variant="caption" tone="secondary">
                {formatTripDates(t.startsOn, t.endsOn) ?? timing.label}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
            </Pressable>
          );
        })}
        <Button
          label={trips.length ? 'Plan another trip with these' : 'Plan a trip with these'}
          icon="airplane-outline"
          variant="secondary"
          size="sm"
          onPress={onPlan}
        />
      </View>
    </Surface>
  );
}
