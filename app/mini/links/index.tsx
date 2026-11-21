import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { GradientButton, Label, Surface, Text } from '~/shared/components/ui';
import { linkBoardRepo, savedLinkRepo } from '~/db/repositories/links';
import type { LinkBoard, SavedLink } from '~/db/schema';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { migrateTripBoards } from '~/features/trips/services/planner';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { boardKind, boardPath, childrenOf, parentOf, sortBoards } from '~/features/links/logic/boards';
import { sortLinks } from '~/features/links/logic/linkList';
import { SearchBar } from '~/features/search/components/SearchBar';
import { MoveSheet } from '~/features/links/components/BoardPicker';
import { CollectionsWelcome } from '~/features/links/components/CollectionsWelcome';
import {
  CollectionRow,
  KindStarterRow,
  LinkRow,
  LinkThumb,
  PlatformDot,
  TagFilterRow,
  linkActions,
  openLink,
  sourceLine,
  useLinksData,
} from '~/features/links/components/LinkParts';
import { deleteThumb, fillMissingPreviews } from '~/features/links/services/linkService';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * Saved links: every board, an Unsorted tray for links shared in without a
 * board, and search across all of them.
 *
 * The usual way in is NOT this screen — it is the share sheet: share a reel
 * from Instagram, pick Dayly, and the save sheet opens with the link in it.
 * So the empty state teaches that, not the "+" button.
 */
export default function LinksHome() {
  const { colors, radius, space } = useTheme();
  const router = useRouter();
  const currency = useAppSelector((s) => s.currency);
  const { boards, links, reload } = useLinksData();
  /** The tag chip picked: the page then lists that tag's links. A filter, not a search. */
  const [tag, setTag] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState(0);
  const [moving, setMoving] = useState<SavedLink | null>(null);

  const byBoard = useMemo(() => {
    const map = new Map<string | null, SavedLink[]>();
    for (const link of sortLinks(links)) {
      const key = link.boardId && boards.some((b) => b.id === link.boardId) ? link.boardId : null;
      map.set(key, [...(map.get(key) ?? []), link]);
    }
    return map;
  }, [links, boards]);
  const unsorted = byBoard.get(null) ?? [];
  /** Home lists the top level; sub-collections show inside their parent. */
  const ordered = useMemo(() => sortBoards(boards.filter((b) => !parentOf(b, boards))), [boards]);
  const subsOf = useMemo(() => {
    const map = new Map<string, LinkBoard[]>();
    for (const b of ordered) map.set(b.id, sortBoards(childrenOf(boards, b.id)));
    return map;
  }, [boards, ordered]);
  const familyLinks = (id: string) =>
    sortLinks([...(byBoard.get(id) ?? []), ...(subsOf.get(id) ?? []).flatMap((c) => byBoard.get(c.id) ?? [])]);
  const boardName = useMemo(() => new Map(boards.map((b) => [b.id, boardPath(b, boards)])), [boards]);
  /** The last few saved — usually what someone opens Collections to find. */
  const recent = useMemo(
    () => [...links].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 10),
    [links],
  );

  const tagged = useMemo(
    () => (tag ? sortLinks(links.filter((l) => (l.tags ?? '').split(' ').includes(tag))) : []),
    [links, tag],
  );
  // A tag that no longer has links (last one edited away) clears itself.
  useEffect(() => {
    if (tag && tagged.length === 0) setTag(null);
  }, [tag, tagged.length]);

  // Trip plans made on a collection before the Trip planner was its own
  // add-on move into it once — and the planner switches on, since this person
  // was already using it.
  const { setMiniAppEnabled } = useAppActions();
  useEffect(() => {
    if (migrateTripBoards() > 0) setMiniAppEnabled('trips', true);
  }, [setMiniAppEnabled]);

  // Covers for the grid: fetch any picture this phone does not have yet.
  useEffect(() => {
    if (links.length === 0) return;
    void fillMissingPreviews(links, () => setThumbs((n) => n + 1));
  }, [links]);

  function boardActions(board: LinkBoard) {
    const count = byBoard.get(board.id)?.length ?? 0;
    const subs = subsOf.get(board.id)?.length ?? 0;
    const subNote = subs > 0 ? ` Its ${subs} ${subs === 1 ? 'sub-collection moves' : 'sub-collections move'} to the top level.` : '';
    Alert.alert(board.name, boardKind(board.kind).label, [
      {
        text: 'Open',
        onPress: () => router.push(`/mini/links/board?id=${board.id}`),
      },
      ...(parentOf(board, boards)
        ? []
        : [
            {
              text: 'New sub-collection',
              onPress: () => router.push(`/mini/links/board-edit?parent=${board.id}`),
            },
          ]),
      {
        text: 'Edit collection',
        onPress: () => router.push(`/mini/links/board-edit?id=${board.id}`),
      },
      {
        text: board.pinned ? 'Unpin' : 'Pin to top',
        onPress: () => {
          linkBoardRepo.update(board.id, { pinned: !board.pinned });
          reload();
        },
      },
      {
        text: 'Delete collection',
        style: 'destructive',
        onPress: () =>
          Alert.alert(
            `Delete "${board.name}"?`,
            (count > 0 ? `It has ${count} ${count === 1 ? 'link' : 'links'}.` : 'The collection is empty.') + subNote,
            [
              { text: 'Cancel', style: 'cancel' },
              ...(count > 0
                ? [
                    {
                      text: 'Keep links in Unsorted',
                      onPress: () => {
                        linkBoardRepo.remove(board.id, 'unsort');
                        reload();
                      },
                    },
                  ]
                : []),
              {
                text: count > 0 ? 'Delete with links' : 'Delete',
                style: 'destructive' as const,
                onPress: () => {
                  linkBoardRepo.remove(board.id, 'delete').forEach(deleteThumb);
                  reload();
                },
              },
            ],
          ),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  const isEmpty = boards.length === 0 && links.length === 0;

  return (
    <Screen
      title="Collections"
      onBack={() => router.back()}
      action={{
        icon: 'albums-outline',
        label: 'New collection',
        onPress: () => router.push('/mini/links/board-edit'),
      }}
      footer={<GradientButton label="Save a link" icon="add" onPress={() => router.push('/mini/links/link')} />}
    >
      {!isEmpty ? (
        <View style={{ gap: space.sm }}>
          <SearchBar
            scopes={['links']}
            placeholder={`Search ${links.length} saved ${links.length === 1 ? 'link' : 'links'}`}
          />
          <TagFilterRow links={links} selected={tag} onSelect={setTag} />
        </View>
      ) : null}

      {tag ? (
        tagged.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <Label>{`#${tag.toUpperCase()} · ${tagged.length}`}</Label>
            <Surface padded={false} style={{ overflow: 'hidden' }}>
              {tagged.map((link, i) => {
                const board = boards.find((b) => b.id === link.boardId);
                const kind = boardKind(board?.kind);
                return (
                  <LinkRow
                    key={link.id}
                    link={link}
                    first={i === 0}
                    doneLabel={kind.doneLabel}
                    currency={currency}
                    thumbVersion={thumbs}
                    boardName={board ? boardName.get(board.id) : 'Unsorted'}
                    onPress={() => void openLink(link.url)}
                    onMore={() =>
                      linkActions(link, {
                        onEdit: () => router.push(`/mini/links/link?id=${link.id}`),
                        onMove: () => setMoving(link),
                        onChanged: reload,
                      })
                    }
                  />
                );
              })}
            </Surface>
          </View>
        ) : null
      ) : isEmpty ? (
        <CollectionsWelcome
          onStarter={(starter) => {
            const kind = boardKind(starter.kind);
            const made = linkBoardRepo.create({
              name: starter.name,
              kind: starter.kind,
              color: kind.color,
            });
            reload();
            router.push(`/mini/links/board?id=${made.id}`);
          }}
          onCustom={() => router.push('/mini/links/board-edit')}
        />
      ) : (
        <>
          {recent.length >= 3 ? (
            <View style={{ gap: space.sm }}>
              <Label>RECENTLY SAVED</Label>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{
                  gap: space.md,
                  paddingRight: space.lg,
                }}
              >
                {recent.map((link) => (
                  <Pressable
                    key={link.id}
                    onPress={() => void openLink(link.url)}
                    onLongPress={() =>
                      linkActions(link, {
                        onEdit: () => router.push(`/mini/links/link?id=${link.id}`),
                        onMove: () => setMoving(link),
                        onChanged: reload,
                      })
                    }
                    accessibilityRole="link"
                    accessibilityLabel={`${link.title}, ${sourceLine(link)}`}
                    style={({ pressed }) => ({
                      width: 132,
                      gap: 6,
                      opacity: pressed ? 0.8 : 1,
                    })}
                  >
                    <LinkThumb link={link} width={132} height={96} version={thumbs} />
                    <Text variant="small" numberOfLines={2} style={{ fontWeight: '700' }}>
                      {link.title}
                    </Text>
                    <Text variant="caption" tone="muted" numberOfLines={1}>
                      {(link.boardId && boardName.get(link.boardId)) || 'Unsorted'}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}

          {unsorted.length > 0 ? (
            <Surface onPress={() => router.push('/mini/links/board?id=unsorted')}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                }}
              >
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: radius.md,
                    backgroundColor: colors.pendingSoft,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons name="file-tray-full-outline" size={20} color={colors.pending} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">Unsorted</Text>
                  <Text variant="caption" tone="secondary">
                    {`${unsorted.length} ${unsorted.length === 1 ? 'link' : 'links'} not in a collection yet`}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
              </View>
            </Surface>
          ) : null}

          <View style={{ gap: space.sm }}>
            <Label>{`COLLECTIONS · ${ordered.length}`}</Label>
            <Surface padded={false} style={{ overflow: 'hidden' }}>
              {ordered.map((board, i) => (
                <CollectionRow
                  key={board.id}
                  first={i === 0}
                  board={board}
                  links={familyLinks(board.id)}
                  subNames={(subsOf.get(board.id) ?? []).map((c) => c.name)}
                  thumbVersion={thumbs}
                  onPress={() => router.push(`/mini/links/board?id=${board.id}`)}
                  onMore={() => boardActions(board)}
                />
              ))}
            </Surface>
          </View>

          <View style={{ gap: space.sm }}>
            <Label>NEW COLLECTION</Label>
            <KindStarterRow onPick={(kind) => router.push(`/mini/links/board-edit?kind=${kind}`)} />
          </View>

          <ShareTip compact />
        </>
      )}

      <MoveSheet
        visible={moving !== null}
        boards={boards}
        current={moving?.boardId ?? null}
        title={moving?.title ?? ''}
        onClose={() => setMoving(null)}
        onPick={(id) => {
          if (moving) savedLinkRepo.update(moving.id, { boardId: id });
          setMoving(null);
          reload();
        }}
      />
    </Screen>
  );
}

/**
 * How to save from other apps — the main way links arrive — as three small
 * steps, so it reads as a how-to rather than one more card of text.
 */
function ShareTip({ compact = false }: { compact?: boolean }) {
  const { colors, radius, space } = useTheme();
  const steps: { icon: IconName; text: string }[] = [
    { icon: 'apps-outline', text: 'Open a post' },
    { icon: 'share-outline', text: 'Tap Share' },
    { icon: 'albums-outline', text: 'Pick Dayly' },
  ];
  return (
    <View
      style={{
        marginTop: space.lg,
        gap: space.md,
        padding: space.lg,
        borderRadius: radius.lg,
        backgroundColor: colors.surfaceSunken,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: space.md,
        }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">Save from any app</Text>
          <Text variant="caption" tone="secondary">
            {compact
              ? 'Links land here, ready to sort.'
              : 'If Dayly is not in the share row, tap More and switch it on.'}
          </Text>
        </View>
        {/* The apps people share from most. */}
        <View style={{ flexDirection: 'row' }}>
          {(['instagram', 'tiktok', 'facebook', 'maps', 'web'] as const).map((p, i) => (
            <View key={p} style={{ marginLeft: i === 0 ? 0 : -6 }}>
              <PlatformDot platform={p} size={24} />
            </View>
          ))}
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        {steps.map((step, i) => (
          <React.Fragment key={step.text}>
            {i > 0 ? <Ionicons name="chevron-forward" size={14} color={colors.inkMuted} /> : null}
            <View
              style={{
                flex: 1,
                alignItems: 'center',
                gap: 6,
                paddingVertical: space.sm + 2,
                paddingHorizontal: space.xs,
                borderRadius: radius.md,
                backgroundColor: colors.surface,
              }}
            >
              <View
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  backgroundColor: colors.accentSoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name={step.icon} size={16} color={colors.accentInk} />
              </View>
              <Text variant="caption" style={{ fontWeight: '700', textAlign: 'center' }} numberOfLines={1}>
                {`${i + 1}. ${step.text}`}
              </Text>
            </View>
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}
