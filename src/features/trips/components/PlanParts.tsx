import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { FlatList, Image, Modal, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheet, Button, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { PLACE_KINDS, dayColor, type PlanPlace, type TripPoint } from '../logic/tripPlan';
import { placePhotos, type PlacePhoto } from '../services/placeMedia';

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

/** The numbered dot — same colour and number as the pin on the map. */
export function StopBadge({ point, size = 30 }: { point: TripPoint; size?: number }) {
  const color = dayColor(point.day);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: point.idea ? 'transparent' : color,
        borderWidth: point.idea ? 2 : 0,
        borderStyle: point.idea ? 'dashed' : 'solid',
        borderColor: color,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text variant="caption" color={point.idea ? color : '#FFFFFF'} style={{ fontWeight: '800' }}>
        {point.order ?? '+'}
      </Text>
    </View>
  );
}

/** "Eat · 2 hours" — what it is and how long, in two words. */
export function stopMeta(point: TripPoint): string {
  const kind = PLACE_KINDS[point.place.kind] ?? PLACE_KINDS.other;
  return [kind.label, point.place.time].filter(Boolean).join(' · ');
}

/** Photos of a place, fetched once per session; empty while loading or offline. */
export function usePlacePhotos(place: Pick<PlanPlace, 'name' | 'area' | 'lat' | 'lng'> | null | undefined): PlacePhoto[] {
  const [photos, setPhotos] = useState<PlacePhoto[]>([]);
  const key = place ? `${place.name}|${place.area}|${place.lat}|${place.lng}` : '';
  useEffect(() => {
    setPhotos([]);
    if (!place) return;
    let live = true;
    void placePhotos(place).then((found) => live && setPhotos(found));
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return photos;
}

/**
 * Photos full screen: swipe between them, pinch-free, with who took each.
 * Tapping anywhere outside the picture, or ✕, closes it.
 */
export function PhotoViewer({
  photos,
  start,
  title,
  onClose,
}: {
  photos: readonly PlacePhoto[] | null;
  start: number;
  title: string;
  onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(start);
  useEffect(() => setIndex(start), [start, photos]);
  if (!photos || photos.length === 0) return null;
  const current = photos[Math.min(index, photos.length - 1)];
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <FlatList
          data={photos as PlacePhoto[]}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={Math.min(start, photos.length - 1)}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          keyExtractor={(p) => p.full}
          onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
          renderItem={({ item }) => (
            <Pressable onPress={onClose} accessibilityLabel="Close photos" style={{ width, height, justifyContent: 'center' }}>
              <Image source={{ uri: item.full }} style={{ width, height: height * 0.8 }} resizeMode="contain" />
            </Pressable>
          )}
        />
        <View
          pointerEvents="box-none"
          style={{ position: 'absolute', top: insets.top + 8, left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}
        >
          <Text variant="bodyStrong" color="#FFFFFF" numberOfLines={1} style={{ flex: 1 }}>
            {title}
          </Text>
          <Text variant="caption" color="#FFFFFFB3">
            {`${Math.min(index, photos.length - 1) + 1} / ${photos.length}`}
          </Text>
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close photos">
            <Ionicons name="close" size={28} color="#FFFFFF" />
          </Pressable>
        </View>
        <Text
          variant="caption"
          color="#FFFFFF99"
          numberOfLines={2}
          style={{ position: 'absolute', bottom: insets.bottom + 16, left: 16, right: 16, textAlign: 'center' }}
        >
          {current.credit}
        </Text>
      </View>
    </Modal>
  );
}

/** A horizontal strip of a place's photos; tapping one opens the viewer. */
export function PhotoStrip({ photos, onOpen }: { photos: readonly PlacePhoto[]; onOpen: (index: number) => void }) {
  const { colors, radius, space } = useTheme();
  if (photos.length === 0) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
      {photos.map((p, i) => (
        <Pressable key={p.full} onPress={() => onOpen(i)} accessibilityRole="imagebutton" accessibilityLabel={`Photo ${i + 1} of ${photos.length}`}>
          <Image
            source={{ uri: p.thumb }}
            style={{ width: i === 0 ? 200 : 132, height: 132, borderRadius: radius.md, backgroundColor: colors.surfaceSunken }}
          />
        </Pressable>
      ))}
    </ScrollView>
  );
}

/**
 * One place in a day, as a timeline row: the numbered dot, a thin line down
 * to the next stop, the name and one short line.
 */
export function StopRow({
  point,
  last,
  onPress,
  onPhotos,
}: {
  point: TripPoint;
  last: boolean;
  onPress: () => void;
  /** Tapping the thumbnail opens the place's photos. */
  onPhotos?: (photos: PlacePhoto[]) => void;
}) {
  const { colors, radius, space } = useTheme();
  const photos = usePlacePhotos(point.place);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${point.order ? `Stop ${point.order}, ` : 'Idea, '}${point.place.name}. Open options`}
      style={({ pressed }) => ({ flexDirection: 'row', gap: space.md, opacity: pressed ? 0.6 : 1 })}
    >
      <View style={{ alignItems: 'center', width: 30 }}>
        <StopBadge point={point} />
        {!last ? <View style={{ flex: 1, width: 2, minHeight: 10, backgroundColor: colors.hairline, marginVertical: 3 }} /> : null}
      </View>
      <View style={{ flex: 1, paddingBottom: last ? 0 : space.md, paddingTop: 4 }}>
        <Text variant="bodyStrong" numberOfLines={2}>
          {point.place.name}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {stopMeta(point)}
        </Text>
        {point.place.why ? (
          <Text variant="caption" tone="muted" numberOfLines={2}>
            {point.place.why}
          </Text>
        ) : null}
      </View>
      {photos.length > 0 ? (
        <Pressable
          onPress={() => onPhotos?.(photos)}
          accessibilityRole="imagebutton"
          accessibilityLabel={`Photos of ${point.place.name}`}
          hitSlop={4}
          style={{ marginTop: 4 }}
        >
          <Image
            source={{ uri: photos[0].thumb }}
            style={{ width: 64, height: 64, borderRadius: radius.md, backgroundColor: colors.surfaceSunken }}
          />
          {photos.length > 1 ? (
            <View
              style={{
                position: 'absolute',
                right: 4,
                bottom: 4,
                paddingHorizontal: 5,
                borderRadius: 8,
                backgroundColor: '#000000A0',
              }}
            >
              <Text variant="caption" color="#FFFFFF" style={{ fontSize: 10, fontWeight: '700' }}>
                {photos.length}
              </Text>
            </View>
          ) : null}
        </Pressable>
      ) : (
        <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} style={{ marginTop: 7 }} />
      )}
    </Pressable>
  );
}

/**
 * The one thing most people want: go. A single big button opens every stop
 * in Google Maps, in order. Over Google's 10-stop limit it becomes parts.
 */
export function GoCard({
  routes,
  fromLabel,
  onOpen,
  onChangeFrom,
}: {
  routes: { label: string; url: string; count: number }[];
  fromLabel: string;
  onOpen: (url: string) => void;
  onChangeFrom: () => void;
}) {
  const { colors, space } = useTheme();
  if (routes.length === 0) return null;
  const total = routes.reduce((n, r) => n + r.count, 0);
  return (
    <View style={{ gap: space.sm }}>
      {routes.length === 1 ? (
        <Button label={`Directions · ${total} ${total === 1 ? 'stop' : 'stops'}`} icon="navigate" onPress={() => onOpen(routes[0].url)} />
      ) : (
        routes.map((r, i) => (
          <Button
            key={r.url}
            label={`Part ${i + 1} · ${r.count} stops`}
            icon="navigate"
            variant={i === 0 ? 'primary' : 'secondary'}
            onPress={() => onOpen(r.url)}
          />
        ))
      )}
      <Pressable
        onPress={onChangeFrom}
        accessibilityRole="button"
        accessibilityLabel={`Starting from ${fromLabel}. Change`}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: 2 }}
      >
        <Ionicons name={fromLabel === 'My location' ? 'locate-outline' : 'home-outline'} size={13} color={colors.inkSecondary} />
        <Text variant="caption" tone="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
          {`From ${fromLabel}${routes.length > 1 ? ' · Google Maps takes 10 stops at a time' : ''} · `}
          <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700' }}>
            Change
          </Text>
        </Text>
      </Pressable>
    </View>
  );
}

/** Tap a stop: what it is, and the two ways to get there. */
export function PlaceSheet({
  point,
  fromLabel,
  hasLink,
  onClose,
  onDirections,
  onFixLocation,
  onLink,
  onPhotos,
}: {
  point: TripPoint | null;
  fromLabel: string;
  hasLink: boolean;
  onClose: () => void;
  onDirections: () => void;
  /** Move the pin: a pasted Google Maps link, coordinates or a search. */
  onFixLocation: () => void;
  onLink: () => void;
  onPhotos: (photos: PlacePhoto[], index: number) => void;
}) {
  const { space } = useTheme();
  const photos = usePlacePhotos(point?.place);
  const kind = point ? (PLACE_KINDS[point.place.kind] ?? PLACE_KINDS.other) : PLACE_KINDS.other;
  return (
    <BottomSheet bare
      visible={point !== null}
      onClose={onClose}
      title={point?.place.name ?? ''}
      wrapTitle
      eyebrow={point ? (point.idea ? 'IDEA NEARBY' : `STOP ${point.order}${point.day !== null ? ` · DAY ${point.day + 1}` : ''}`) : undefined}
      icon={kind.icon as IconName}
      iconColor={point ? dayColor(point.day) : undefined}
    >
      {point ? (
        <View style={{ gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.lg }}>
          <PhotoStrip photos={photos} onOpen={(i) => onPhotos(photos, i)} />
          <View style={{ gap: space.xs }}>
            <Fact icon="pricetag-outline" text={[stopMeta(point), point.place.area].filter(Boolean).join(' · ')} />
            {point.place.why ? <Fact icon="information-circle-outline" text={point.place.why} /> : null}
          </View>
          <Button label={`Directions from ${fromLabel === 'My location' ? 'here' : 'home'}`} icon="navigate" onPress={onDirections} />
          <Button
            label={point.place.lat === null ? 'Set the location' : 'Fix the location'}
            icon="location-outline"
            variant="secondary"
            onPress={onFixLocation}
          />
          {hasLink ? <Button label="Open the saved post" icon="link-outline" variant="ghost" onPress={onLink} /> : null}
        </View>
      ) : null}
    </BottomSheet>
  );
}
