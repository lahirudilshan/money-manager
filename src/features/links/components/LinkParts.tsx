import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Alert, Image, Linking, Pressable, ScrollView, Share, View } from 'react-native';
import { TagChip } from '~/shared/components/Tags';
import { Text } from '~/shared/components/ui';
import { linkBoardRepo, savedLinkRepo } from '~/db/repositories/links';
import type { LinkBoard, SavedLink } from '~/db/schema';
import { formatMoney } from '~/shared/lib/money';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { BOARD_KINDS, boardKind } from '../logic/boards';
import { topLinkTags } from '../logic/linkTags';
import { directionsUrl, displayHost, platformInfo } from '../logic/linkUrl';
import { deleteThumb, thumbUri } from '../services/linkService';

type IconName = keyof typeof Ionicons.glyphMap;

/** Boards and links, re-read whenever the screen regains focus. */
export function useLinksData() {
  const [data, setData] = useState<{ boards: LinkBoard[]; links: SavedLink[] }>({ boards: [], links: [] });
  const reload = useCallback(() => {
    try {
      setData({ boards: linkBoardRepo.all(), links: savedLinkRepo.all() });
    } catch {
      // Tables are created at launch; a failed read shows as empty, not a crash.
      setData({ boards: [], links: [] });
    }
  }, []);
  useFocusEffect(reload);
  return { ...data, reload };
}

/**
 * A link's picture: the cached one, else the page's own (may have expired),
 * else a tinted tile with the platform's logo.
 */
export function LinkThumb({
  link,
  width,
  height,
  version = 0,
}: {
  link: Pick<SavedLink, 'id' | 'imageUrl' | 'platform'>;
  width: number;
  height: number;
  /** Bump to re-check the cache after a background fetch. */
  version?: number;
}) {
  const { colors, mode, radius } = useTheme();
  const [failed, setFailed] = useState(false);
  const cached = React.useMemo(() => thumbUri(link.id), [link.id, version]);
  const uri = cached ?? (failed ? null : link.imageUrl);
  const info = platformInfo(link.platform);
  const wash = washFor(info.color, mode);

  if (uri) {
    return (
      <View
        style={{
          width,
          height,
          borderRadius: radius.md,
          overflow: 'hidden',
          backgroundColor: colors.surfaceSunken,
        }}
      >
        <Image
          source={{ uri }}
          style={{ width, height }}
          resizeMode="cover"
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
        <View style={{ position: 'absolute', left: 4, bottom: 4 }}>
          <PlatformDot platform={link.platform} size={Math.max(18, Math.min(24, width / 3.2))} />
        </View>
      </View>
    );
  }
  return (
    <View
      style={{
        width,
        height,
        borderRadius: radius.md,
        backgroundColor: wash,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons
        name={info.icon as IconName}
        size={Math.min(width, height) * 0.42}
        color={readableOn(info.color, wash)}
      />
    </View>
  );
}

/** A small round platform mark, drawn over a picture. */
export function PlatformDot({ platform, size = 20 }: { platform: string; size?: number }) {
  const info = platformInfo(platform);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: info.color,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1.5,
        borderColor: '#FFFFFF',
      }}
    >
      <Ionicons name={info.icon as IconName} size={size * 0.55} color="#FFFFFF" />
    </View>
  );
}

/** "Instagram · @visitsrilanka" — where a link is from, in one line. */
export function sourceLine(link: Pick<SavedLink, 'platform' | 'author' | 'siteName' | 'url'>): string {
  const info = platformInfo(link.platform);
  const origin = link.platform === 'web' ? (link.siteName ?? displayHost(link.url)) : info.label;
  return [origin, link.author].filter(Boolean).join(' · ');
}

/** One saved link as a list row: picture, title, source, note, tags — and a tick only where a page asks for one (trips). */
export function LinkRow({
  link,
  first,
  doneLabel,
  showPrice,
  currency,
  thumbVersion,
  boardName,
  onPress,
  onMore,
  onToggleDone,
}: {
  link: SavedLink;
  first: boolean;
  /** Only with `onToggleDone` (a trip's places); Collections have no ticks. */
  doneLabel?: string;
  showPrice?: boolean;
  currency: string;
  thumbVersion?: number;
  /** Shown in search results, which mix boards. */
  boardName?: string;
  onPress: () => void;
  onMore: () => void;
  onToggleDone?: () => void;
}) {
  const { colors, space } = useTheme();
  /** Shown as done only where ticking exists; a Collection never greys a link out. */
  const ticked = Boolean(onToggleDone) && link.done;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onMore}
      accessibilityRole="link"
      accessibilityLabel={`${link.title}, ${sourceLine(link)}${ticked ? `, ${doneLabel}` : ''}`}
      accessibilityHint="Opens the link"
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: space.md,
        padding: space.md,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.hairline,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <View style={{ opacity: ticked ? 0.55 : 1 }}>
        <LinkThumb link={link} width={64} height={64} version={thumbVersion} />
      </View>
      <View style={{ flex: 1, gap: 2, justifyContent: 'center' }}>
        <Text
          variant="bodyStrong"
          numberOfLines={2}
          style={
            ticked
              ? {
                  textDecorationLine: 'line-through',
                  color: colors.inkSecondary,
                }
              : undefined
          }
        >
          {link.title}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {[boardName, sourceLine(link)].filter(Boolean).join(' · ')}
        </Text>
        {link.note ? (
          <Text variant="caption" tone="muted" numberOfLines={2}>
            {link.note}
          </Text>
        ) : null}
        {link.tags ? (
          <Text variant="caption" color={colors.accentInk} numberOfLines={1} style={{ fontWeight: '600' }}>
            {link.tags
              .split(' ')
              .filter(Boolean)
              .slice(0, 4)
              .map((t) => `#${t}`)
              .join('  ')}
          </Text>
        ) : null}
        {showPrice && link.priceMinor != null ? (
          <Text variant="figure" style={{ fontVariant: ['tabular-nums'] }}>
            {formatMoney(link.priceMinor, {
              currency: link.currency ?? currency,
            })}
          </Text>
        ) : null}
      </View>
      <View
        style={{
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: space.sm,
        }}
      >
        <Pressable
          onPress={onMore}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`More for ${link.title}`}
        >
          <Ionicons name="ellipsis-horizontal" size={18} color={colors.inkMuted} />
        </Pressable>
        {onToggleDone ? (
          <Pressable
            onPress={onToggleDone}
            hitSlop={10}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: link.done }}
            accessibilityLabel={doneLabel}
          >
            <Ionicons
              name={link.done ? 'checkmark-circle' : 'ellipse-outline'}
              size={24}
              color={link.done ? colors.completed : colors.hairlineStrong}
            />
          </Pressable>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * A collection as one compact row in the home list: a small picture mosaic,
 * its FULL name (wraps, never cut off — people name collections "Food spots
 * to try in Kandy before December"), then kind and counts. ••• opens edit /
 * pin / delete; so does a long press.
 */
export function CollectionRow({
  board,
  links,
  first,
  thumbVersion,
  onPress,
  onMore,
  subNames = [],
  compact = false,
}: {
  board: Pick<LinkBoard, 'id' | 'name' | 'kind' | 'color' | 'icon' | 'pinned'>;
  /** Every link shown under it — its own and its sub-collections'. */
  links: readonly SavedLink[];
  /** Names of its sub-collections, listed under the count. */
  subNames?: readonly string[];
  /** A sub-collection inside its parent's page: smaller cover, no kind line. */
  compact?: boolean;
  first: boolean;
  thumbVersion?: number;
  onPress: () => void;
  onMore?: () => void;
}) {
  const { colors, mode, radius, space } = useTheme();
  const kind = boardKind(board.kind);
  const color = board.color ?? kind.color;
  const wash = washFor(color, mode);
  const ink = readableOn(color, wash);
  const covers = links.slice(0, 3);
  const icon = (board.icon ?? kind.icon) as IconName;
  const size = compact ? 44 : 56;

  const count = links.length === 0 ? 'Nothing saved yet' : `${links.length} ${links.length === 1 ? 'link' : 'links'}`;
  const meta = subNames.length > 0 ? `${count} · ${subNames.length} inside` : count;

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onMore}
      accessibilityRole="button"
      accessibilityLabel={`${board.name}, ${kind.label}, ${meta}${board.pinned ? ', pinned' : ''}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
        paddingLeft: space.md,
        paddingRight: space.sm,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.hairline,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <View
        style={{
          width: size,
          height: size,
          borderRadius: radius.md,
          overflow: 'hidden',
          backgroundColor: wash,
          flexDirection: 'row',
          gap: 1.5,
        }}
      >
        {covers.length === 0 ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={icon} size={24} color={ink} />
          </View>
        ) : (
          <>
            <View style={{ flex: 3 }}>
              <Cover link={covers[0]} version={thumbVersion} small />
            </View>
            {covers.length > 1 ? (
              <View style={{ flex: 2, gap: 1.5 }}>
                <Cover link={covers[1]} version={thumbVersion} small />
                {covers[2] ? <Cover link={covers[2]} version={thumbVersion} small /> : null}
              </View>
            ) : null}
          </>
        )}
      </View>

      <View style={{ flex: 1, gap: 4 }}>
        {/* Kind first, small and in the collection's colour; then the name, the user's own words, large. */}
        {compact ? null : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Ionicons name={icon} size={11} color={readableOn(color, colors.surface)} />
          <Text variant="label" color={readableOn(color, colors.surface)} numberOfLines={1} style={{ flexShrink: 1 }}>
            {kind.label}
          </Text>
          {board.pinned ? <Ionicons name="pin" size={11} color={colors.inkMuted} accessibilityLabel="Pinned" /> : null}
        </View>
        )}
        <Text variant={compact ? 'bodyStrong' : 'heading'} style={compact ? undefined : { lineHeight: 22 }}>
          {board.name}
        </Text>
        <Text variant="caption" tone="secondary">
          {meta}
        </Text>
        {subNames.length > 0 ? <SubNameLine names={subNames} wash={wash} ink={ink} /> : null}
      </View>

      {onMore ? (
        <Pressable
          onPress={onMore}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`More for ${board.name}`}
          style={({ pressed }) => ({
            width: 32,
            height: 32,
            borderRadius: 16,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
          })}
        >
          <Ionicons name="ellipsis-horizontal" size={18} color={colors.inkMuted} />
        </Pressable>
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
    </Pressable>
  );
}

/**
 * "New collection" as small chips that wrap (no sideways scroll), one per kind, so a collection starts with
 * the right icon, colour and done-word. Ends with a plain "Other".
 */
export function KindStarterRow({ onPick }: { onPick: (kind: string) => void }) {
  const { colors, mode, radius, space } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      {BOARD_KINDS.map((k) => {
        const wash = washFor(k.color, mode);
        return (
          <Pressable
            key={k.id}
            onPress={() => onPick(k.id)}
            accessibilityRole="button"
            accessibilityLabel={`New ${k.label} collection`}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingLeft: 5,
              paddingRight: space.md,
              paddingVertical: 5,
              borderRadius: radius.pill,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.hairlineStrong,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <View
              style={{
                width: 24,
                height: 24,
                borderRadius: 12,
                backgroundColor: wash,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name={k.icon as IconName} size={13} color={readableOn(k.color, wash)} />
            </View>
            <Text variant="caption" style={{ fontWeight: '700' }}>
              {k.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The page's own filter: its most used tags as chips. Filters only — text
 * search is the one global Search (SearchBar with a scope).
 */
export function TagFilterRow({
  links,
  selected,
  onSelect,
  limit = 10,
}: {
  links: readonly SavedLink[];
  selected: string | null;
  onSelect: (tag: string | null) => void;
  limit?: number;
}) {
  const { space } = useTheme();
  // With many links, a tag used once is noise as a filter.
  const tags = React.useMemo(() => topLinkTags(links, limit, links.length > 12 ? 2 : 1), [links, limit]);
  if (tags.length < 2 && !selected) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: space.xs + 2, paddingRight: space.lg }}
    >
      {tags.map((tag) => (
        <TagChip
          key={tag}
          tag={tag}
          selected={selected === tag}
          onPress={() => onSelect(selected === tag ? null : tag)}
        />
      ))}
    </ScrollView>
  );
}

function Cover({ link, version, small = false }: { link: SavedLink; version?: number; small?: boolean }) {
  const { colors, mode } = useTheme();
  const cached = React.useMemo(() => thumbUri(link.id), [link.id, version]);
  const [failed, setFailed] = useState(false);
  const uri = cached ?? (failed ? null : link.imageUrl);
  const info = platformInfo(link.platform);
  const wash = washFor(info.color, mode);
  if (!uri) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: wash,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name={info.icon as IconName} size={small ? 12 : 20} color={readableOn(info.color, wash)} />
      </View>
    );
  }
  return (
    <Image
      source={{ uri }}
      style={{ flex: 1, backgroundColor: colors.surfaceSunken }}
      resizeMode="cover"
      onError={() => setFailed(true)}
    />
  );
}

/** Open a link: Instagram/TikTok/Maps links open in their own apps when installed. */
export async function openLink(url: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('Could not open this link', url);
  }
}

/**
 * Everything you can do to one link, as the native action list. Deleting asks
 * first; the rest happen at once.
 */
export function linkActions(
  link: SavedLink,
  {
    doneLabel,
    onEdit,
    onMove,
    onChanged,
  }: {
    /** Only where ticking makes sense (a trip's places). Collections just keep links. */
    doneLabel?: string;
    onEdit: () => void;
    onMove: () => void;
    onChanged: () => void;
  },
) {
  const directions = link.platform === 'maps' ? directionsUrl(link.url, link.title) : null;
  Alert.alert(link.title, sourceLine(link), [
    { text: 'Open', onPress: () => void openLink(link.url) },
    ...(directions ? [{ text: 'Open in Maps', onPress: () => void openLink(directions) }] : []),
    ...(doneLabel
      ? [
          {
            text: link.done ? `Not ${doneLabel.toLowerCase()} yet` : `Mark ${doneLabel.toLowerCase()}`,
            onPress: () => {
              savedLinkRepo.update(link.id, { done: !link.done });
              onChanged();
            },
          },
        ]
      : []),
    { text: 'Edit', onPress: onEdit },
    { text: 'Move to another collection', onPress: onMove },
    {
      text: link.pinned ? 'Unpin' : 'Pin to top',
      onPress: () => {
        savedLinkRepo.update(link.id, { pinned: !link.pinned });
        onChanged();
      },
    },
    {
      text: 'Copy link',
      onPress: () => void Clipboard.setStringAsync(link.url),
    },
    {
      text: 'Share',
      onPress: () => void Share.share({ message: link.url, url: link.url }),
    },
    {
      text: 'Delete',
      style: 'destructive',
      onPress: () =>
        Alert.alert('Delete this link?', link.title, [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => {
              savedLinkRepo.remove(link.id);
              deleteThumb(link.id);
              onChanged();
            },
          },
        ]),
    },
    { text: 'Cancel', style: 'cancel' },
  ]);
}

/** A filter chip with a platform logo and a count. */
export function PlatformChip({
  label,
  icon,
  count,
  selected,
  onPress,
}: {
  label: string;
  icon: string;
  count?: number;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={count != null ? `${label}, ${count}` : label}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: space.md,
        paddingVertical: 7,
        borderRadius: radius.pill,
        backgroundColor: selected ? colors.ink : colors.surface,
        borderWidth: 1,
        borderColor: selected ? colors.ink : colors.hairlineStrong,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Ionicons name={icon as IconName} size={14} color={selected ? colors.inkInverse : colors.inkSecondary} />
      <Text variant="caption" color={selected ? colors.inkInverse : colors.ink} style={{ fontWeight: '700' }}>
        {label}
      </Text>
      {count != null ? (
        <Text
          variant="caption"
          color={selected ? colors.inkInverse : colors.inkMuted}
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {count}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * A collection's sub-collection names on ONE line that scrolls sideways, so
 * every name is reachable and the card's height stays fixed however many
 * there are.
 */
function SubNameLine({ names, wash, ink }: { names: readonly string[]; wash: string; ink: string }) {
  const { radius } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginTop: 2, flexGrow: 0 }}
      contentContainerStyle={{ gap: 4 }}
    >
      {names.map((name) => (
        <View
          key={name}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 3,
            paddingHorizontal: 7,
            paddingVertical: 2,
            borderRadius: radius.pill,
            backgroundColor: wash,
          }}
        >
          <Ionicons name="folder-outline" size={10} color={ink} />
          <Text variant="caption" color={ink} style={{ fontWeight: '700' }} numberOfLines={1}>
            {name}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}
