import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, View } from 'react-native';
import { Button, Label, Surface, Text } from '~/shared/components/ui';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { openLink } from '~/features/links/components/LinkParts';
import { PLACE_KINDS, type PlanPlace } from '../logic/tripPlan';

type IconName = keyof typeof Ionicons.glyphMap;

export function Fact({ icon, text }: { icon: IconName; text: string }) {
  const { colors, space } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
      <Ionicons name={icon} size={16} color={colors.inkSecondary} style={{ marginTop: 1 }} />
      <Text variant="small" tone="secondary" style={{ flex: 1 }}>
        {text}
      </Text>
    </View>
  );
}

export function PlaceLine({
  place,
  order,
  suggested = false,
  onPress,
}: {
  place: PlanPlace;
  order?: number;
  suggested?: boolean;
  onPress: () => void;
}) {
  const { colors, mode, space } = useTheme();
  const kind = PLACE_KINDS[place.kind] ?? PLACE_KINDS.other;
  const wash = washFor(kind.color, mode);
  const ink = readableOn(kind.color, wash);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${place.name}${place.area ? `, ${place.area}` : ''}. Opens map options`}
      style={({ pressed }) => ({ flexDirection: 'row', gap: space.md, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}
    >
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 11,
          backgroundColor: suggested ? 'transparent' : wash,
          borderWidth: suggested ? 1.5 : 0,
          borderColor: ink,
          borderStyle: suggested ? 'dashed' : 'solid',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {order ? (
          <Text variant="caption" color={ink} style={{ fontWeight: '800' }}>
            {order}
          </Text>
        ) : (
          <Ionicons name={kind.icon as IconName} size={16} color={ink} />
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {place.name}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={2}>
          {[place.area, place.time, place.why].filter(Boolean).join(' · ') || kind.label}
        </Text>
      </View>
      <Ionicons name={place.lat !== null ? 'navigate-outline' : 'search-outline'} size={16} color={colors.inkMuted} />
    </Pressable>
  );
}

/**
 * Directions, the free way: Google Maps' own directions link. Starting "here"
 * leaves the origin out, so Google Maps uses the phone's live location;
 * "Home" sends the saved address as the start.
 */
export function DirectionsCard({
  routes,
  startFrom,
  home,
  onStart,
  onEditHome,
}: {
  routes: { label: string; url: string; count: number }[];
  startFrom: 'here' | 'home';
  home: string;
  onStart: (next: 'here' | 'home') => void;
  onEditHome: () => void;
}) {
  const { colors, radius, space } = useTheme();
  if (routes.length === 0) return null;
  const option = (key: 'here' | 'home', icon: IconName, label: string) => {
    const on = startFrom === key;
    return (
      <Pressable
        onPress={() => onStart(key)}
        accessibilityRole="radio"
        accessibilityState={{ selected: on }}
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingVertical: space.sm,
          borderRadius: radius.sm,
          backgroundColor: on ? colors.surface : 'transparent',
        }}
      >
        <Ionicons name={icon} size={15} color={on ? colors.ink : colors.inkMuted} />
        <Text variant="small" color={on ? colors.ink : colors.inkSecondary} style={{ fontWeight: on ? '700' : '500' }}>
          {label}
        </Text>
      </Pressable>
    );
  };
  return (
    <Surface>
      <View style={{ gap: space.md }}>
        <View style={{ gap: space.xs }}>
          <Label>DIRECTIONS · START FROM</Label>
          <View style={{ flexDirection: 'row', padding: 3, gap: 3, borderRadius: radius.md, backgroundColor: colors.surfaceSunken }}>
            {option('here', 'locate-outline', 'My location')}
            {option('home', 'home-outline', 'Home')}
          </View>
          {startFrom === 'home' && home ? (
            <Pressable onPress={onEditHome} accessibilityRole="button" accessibilityLabel={`Home is ${home}. Change`}>
              <Text variant="caption" tone="secondary">
                {`${home} · `}
                <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700' }}>
                  Change
                </Text>
              </Text>
            </Pressable>
          ) : (
            <Text variant="caption" tone="muted">
              Google Maps routes from where you are when you open it.
            </Text>
          )}
        </View>
        {routes.map((r) => (
          <Button
            key={r.url}
            label={`${r.label} in Google Maps`}
            icon="navigate-outline"
            variant="secondary"
            onPress={() => void openLink(r.url)}
          />
        ))}
        {routes.length > 1 ? (
          <Text variant="caption" tone="muted">
            Google Maps takes up to 10 stops in one route, so the trip is split. Each part starts where the last ended.
          </Text>
        ) : null}
      </View>
    </Surface>
  );
}
