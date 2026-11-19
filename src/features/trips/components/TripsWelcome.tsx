import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, View } from 'react-native';
import { Label, Surface, Text } from '~/shared/components/ui';
import type { LinkBoard } from '~/db/schema';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { boardKind } from '~/features/links/logic/boards';
import { TRIPS_COLOR } from './TripParts';

type IconName = keyof typeof Ionicons.glyphMap;

/** Places people often start with — a tap opens the form with it filled in. */
export const POPULAR_PLACES = ['Ella', 'Kandy', 'Galle', 'Sigiriya', 'Nuwara Eliya', 'Mirissa', 'Trincomalee', 'Jaffna'];

const WHAT_YOU_GET: readonly { icon: IconName; title: string; body: string }[] = [
  { icon: 'calendar-outline', title: 'Day by day', body: 'Nearby places together, at your pace' },
  { icon: 'map-outline', title: 'Map & directions', body: 'Every stop, opened in Google Maps' },
  { icon: 'checkbox-outline', title: 'Checklist', body: 'What to book and pack before you go' },
  { icon: 'wallet-outline', title: 'Rough budget', body: 'Per person, in your own currency' },
];

/**
 * The first thing someone sees in the Trip planner: a route, what a plan
 * gives them, and a start that takes one tap — a place, or a collection of
 * places they already saved.
 */
export function TripsWelcome({
  travelCollections,
  linkCounts,
  onPlace,
  onCollection,
  onCustom,
}: {
  travelCollections: readonly LinkBoard[];
  linkCounts: ReadonlyMap<string, number>;
  onPlace: (place: string) => void;
  onCollection: (collectionId: string) => void;
  onCustom: () => void;
}) {
  const { colors, mode, radius, space } = useTheme();
  const wash = washFor(TRIPS_COLOR, mode);
  const ink = readableOn(TRIPS_COLOR, wash);

  return (
    <View style={{ gap: space.xl }}>
      {/* A route, drawn: home → three stops, joined by a dotted line. */}
      <View style={{ alignItems: 'center', gap: space.lg, paddingTop: space.md }}>
        <View style={{ width: 240, height: 96, justifyContent: 'center' }}>
          <View
            style={{
              position: 'absolute',
              left: 24,
              right: 24,
              top: 47,
              borderTopWidth: 2,
              borderStyle: 'dashed',
              borderColor: colors.hairlineStrong,
            }}
          />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <RouteDot icon="home-outline" bg={colors.surface} ink={colors.inkSecondary} border={colors.hairlineStrong} />
            <RouteDot label="1" bg={colors.accent} ink={colors.inkInverse} />
            <View style={{ width: 56, height: 56, borderRadius: 18, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="airplane" size={26} color={ink} />
            </View>
            <RouteDot label="2" bg={colors.accent} ink={colors.inkInverse} />
            <RouteDot label="3" bg={colors.accent} ink={colors.inkInverse} />
          </View>
        </View>
        <View style={{ gap: space.xs, alignItems: 'center' }}>
          <Text variant="title" style={{ textAlign: 'center' }}>
            Plan your next trip
          </Text>
          <Text variant="body" tone="secondary" style={{ textAlign: 'center', maxWidth: 320 }}>
            Say where, and how you like to travel. AI plans it — around the reels and places you saved, or from scratch.
          </Text>
        </View>
      </View>

      {travelCollections.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <Label>FROM YOUR COLLECTIONS</Label>
          <Surface padded={false} style={{ overflow: 'hidden' }}>
            {travelCollections.slice(0, 4).map((c, i) => {
              const kind = boardKind(c.kind);
              const cw = washFor(c.color ?? kind.color, mode);
              return (
                <Pressable
                  key={c.id}
                  onPress={() => onCollection(c.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Plan a trip with ${c.name}`}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.md,
                    padding: space.md,
                    borderTopWidth: i === 0 ? 0 : 1,
                    borderTopColor: colors.hairline,
                    backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
                  })}
                >
                  <View style={{ width: 36, height: 36, borderRadius: radius.md, backgroundColor: cw, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name={(c.icon ?? kind.icon) as IconName} size={18} color={readableOn(c.color ?? kind.color, cw)} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text variant="bodyStrong" numberOfLines={1}>
                      {c.name}
                    </Text>
                    <Text variant="caption" tone="secondary">
                      {`${linkCounts.get(c.id) ?? 0} saved links`}
                    </Text>
                  </View>
                  <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
                    Plan
                  </Text>
                </Pressable>
              );
            })}
          </Surface>
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Label>WHERE TO?</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {POPULAR_PLACES.map((p) => (
            <Pressable
              key={p}
              onPress={() => onPlace(p)}
              accessibilityRole="button"
              accessibilityLabel={`Plan a trip to ${p}`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: space.md,
                paddingVertical: space.sm,
                borderRadius: radius.pill,
                backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
                borderWidth: 1,
                borderColor: colors.hairlineStrong,
              })}
            >
              <Ionicons name="location-outline" size={14} color={colors.inkSecondary} />
              <Text variant="small" style={{ fontWeight: '600' }}>
                {p}
              </Text>
            </Pressable>
          ))}
          <Pressable
            onPress={onCustom}
            accessibilityRole="button"
            accessibilityLabel="Somewhere else"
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
            <Ionicons name="add" size={14} color={colors.accentInk} />
            <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
              Somewhere else
            </Text>
          </Pressable>
        </View>
      </View>
      <View style={{ gap: space.sm }}>
        <Label>WHAT YOU GET</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
          {WHAT_YOU_GET.map((f) => (
            <View
              key={f.title}
              style={{
                flexBasis: '47%',
                flexGrow: 1,
                gap: space.xs,
                padding: space.md,
                borderRadius: radius.lg,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.hairline,
              }}
            >
              <Ionicons name={f.icon} size={20} color={colors.accentInk} />
              <Text variant="bodyStrong">{f.title}</Text>
              <Text variant="caption" tone="secondary">
                {f.body}
              </Text>
            </View>
          ))}
        </View>
      </View>

    </View>
  );
}

function RouteDot({ label, icon, bg, ink, border }: { label?: string; icon?: IconName; bg: string; ink: string; border?: string }) {
  return (
    <View
      style={{
        width: 30,
        height: 30,
        borderRadius: 15,
        backgroundColor: bg,
        borderWidth: border ? 1.5 : 2,
        borderColor: border ?? '#FFFFFF',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {icon ? <Ionicons name={icon} size={14} color={ink} /> : <Text variant="caption" color={ink} style={{ fontWeight: '800' }}>{label}</Text>}
    </View>
  );
}
