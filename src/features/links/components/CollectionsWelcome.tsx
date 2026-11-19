import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, View } from 'react-native';
import { Label, Surface, Text } from '~/shared/components/ui';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { boardKind, type BoardKind } from '../logic/boards';
import { platformInfo, type Platform } from '../logic/linkUrl';

type IconName = keyof typeof Ionicons.glyphMap;

/** One-tap starter collections: a name and the kind that fits it. */
export const STARTERS: readonly { name: string; kind: BoardKind }[] = [
  { name: 'Travel ideas', kind: 'trip' },
  { name: 'Wishlist', kind: 'wishlist' },
  { name: 'Recipes to try', kind: 'food' },
  { name: 'Watch later', kind: 'watch' },
];

/**
 * The first thing someone sees in Collections: what a collection looks like,
 * how links get in (the share sheet, not this screen), and a one-tap start.
 */
export function CollectionsWelcome({
  onStarter,
  onCustom,
}: {
  onStarter: (starter: (typeof STARTERS)[number]) => void;
  onCustom: () => void;
}) {
  const { colors, mode, radius, space } = useTheme();

  return (
    <View style={{ gap: space.xl }}>
      {/* A collection, drawn: three saved links fanned like cards. */}
      <View style={{ alignItems: 'center', gap: space.lg, paddingTop: space.md }}>
        <View style={{ width: 220, height: 132 }}>
          <MiniCard platform="maps" title="Nine Arches" style={{ left: 0, top: 26, transform: [{ rotate: '-8deg' }] }} />
          <MiniCard platform="tiktok" title="Best kottu" style={{ left: 66, top: 4, transform: [{ rotate: '3deg' }] }} />
          <MiniCard platform="instagram" title="Sunrise" style={{ left: 126, top: 30, transform: [{ rotate: '10deg' }] }} />
        </View>
        <View style={{ gap: space.xs, alignItems: 'center' }}>
          <Text variant="title" style={{ textAlign: 'center' }}>
            Save what you find
          </Text>
          <Text variant="body" tone="secondary" style={{ textAlign: 'center', maxWidth: 320 }}>
            Reels, posts, places and pages from any app — kept in collections, with their pictures, and easy to find again.
          </Text>
        </View>
      </View>

      <View style={{ gap: space.sm }}>
        <Label>HOW IT WORKS</Label>
        <Surface>
          <View style={{ gap: space.md }}>
            <Step n={1} icon="share-outline" title="Share it to Dayly" body="In Instagram, TikTok, Maps or Safari, tap Share, then Dayly." />
            <Step n={2} icon="albums-outline" title="Pick a collection" body="The picture, title and creator fill in by themselves." />
            <Step
              n={3}
              icon="search-outline"
              title="Find it when it matters"
              body="Search everything from the home screen, or plan a trip with a collection."
            />
          </View>
        </Surface>
      </View>

      <View style={{ gap: space.sm }}>
        <Label>START WITH A COLLECTION</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
          {STARTERS.map((s) => {
            const kind = boardKind(s.kind);
            const wash = washFor(kind.color, mode);
            const ink = readableOn(kind.color, wash);
            return (
              <Pressable
                key={s.name}
                onPress={() => onStarter(s)}
                accessibilityRole="button"
                accessibilityLabel={`Create ${s.name}`}
                style={({ pressed }) => ({
                  flexBasis: '47%',
                  flexGrow: 1,
                  gap: space.sm,
                  padding: space.md,
                  borderRadius: radius.lg,
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: colors.hairline,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <View style={{ width: 36, height: 36, borderRadius: radius.md, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name={kind.icon as IconName} size={18} color={ink} />
                </View>
                <Text variant="bodyStrong">{s.name}</Text>
                <Text variant="caption" tone="secondary" numberOfLines={2}>
                  {kind.hint}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable onPress={onCustom} accessibilityRole="button" style={{ alignSelf: 'center', padding: space.sm }}>
          <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
            Or make your own
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function MiniCard({ platform, title, style }: { platform: Platform; title: string; style: object }) {
  const { colors, mode, radius, shadow } = useTheme();
  const info = platformInfo(platform);
  const wash = washFor(info.color, mode);
  return (
    <View
      style={[
        {
          position: 'absolute',
          width: 92,
          borderRadius: radius.md,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.hairline,
          overflow: 'hidden',
          ...shadow.card,
        },
        style,
      ]}
    >
      <View style={{ height: 64, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={info.icon as IconName} size={26} color={readableOn(info.color, wash)} />
      </View>
      <View style={{ padding: 6 }}>
        <Text variant="caption" numberOfLines={1} style={{ fontWeight: '700' }}>
          {title}
        </Text>
      </View>
    </View>
  );
}

function Step({ n, icon, title, body }: { n: number; icon: IconName; title: string; body: string }) {
  const { colors, radius, space } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'flex-start' }}>
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: radius.pill,
          backgroundColor: colors.accentSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
        accessibilityLabel={`Step ${n}`}
      >
        <Ionicons name={icon} size={16} color={colors.accentInk} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="caption" tone="secondary">
          {body}
        </Text>
      </View>
    </View>
  );
}
