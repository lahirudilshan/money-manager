import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { IntakeContainer } from '~/shared/components/IntakeContainer';
import { ShareChoice, useAddOnOn, useWithAddOns } from '~/shared/components/ShareChoice';
import { BottomSheet, Label, Surface, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { linkBoardRepo, savedLinkRepo } from '~/db/repositories/links';
import { tripRepo } from '~/db/repositories/trips';
import type { Trip } from '~/db/schema';
import { useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { boardKind } from '~/features/links/logic/boards';
import type { LinkPreview } from '~/features/links/logic/linkPreview';
import { fallbackTitle, firstUrl, mapsPlaceName, platformOf, textAroundUrl } from '~/features/links/logic/linkUrl';
import { setPendingShare, textFromShareUrl } from '~/features/links/logic/pendingShare';
import { LinkThumb, sourceLine } from '~/features/links/components/LinkParts';
import { cacheThumb, lookUp } from '~/features/links/services/linkService';
import { formatTripDates, groupTrips, parseCollectionIds, serialiseCollectionIds } from '~/features/trips/logic/trips';
import { linkTagsText } from '~/features/links/logic/linkTags';

/**
 * Where the share sheet's "Dayly" sends a link:
 *
 *   dayly://save-link?text=<whatever the app shared>
 *
 * It does not guess where the link belongs — it shows what was shared and
 * asks: keep it in a collection, add it to a trip already planned, or plan a
 * new trip around it. Each choice opens the screen that finishes the job,
 * with the link already in it. Add-ons that are off still show, and switch on
 * when chosen.
 */
export default function SaveLinkIntake() {
  const close = useModalClose();
  const ready = useAppSelector((s) => s.ready);
  const { text } = useLocalSearchParams<{ text?: string | string[] }>();
  const fromParam = Array.isArray(text) ? text.join(',') : text ?? '';
  // The raw URL is exact; the router's param can lose a newline (see pendingShare.ts).
  const fromUrl = textFromShareUrl(Linking.useLinkingURL());
  const shared = fromUrl && fromUrl.length >= fromParam.length ? fromUrl : fromParam;
  setPendingShare(shared);

  if (!ready) return <IntakeContainer loading />;
  return (
    <IntakeContainer>
      <LinkChooser shared={shared} onClose={close} />
    </IntakeContainer>
  );
}

/** A place a link is clearly about — a Maps place, a stay — or null. */
function placeOf(url: string, preview: LinkPreview | null, hint: string | null): string | null {
  const platform = preview?.platform ?? platformOf(url);
  if (platform === 'maps') {
    return mapsPlaceName(preview?.finalUrl ?? url) ?? hint ?? (preview?.title && preview.title !== fallbackTitle(url) ? preview.title : null);
  }
  if (platform === 'stay') return hint;
  return null;
}

function LinkChooser({ shared, onClose }: { shared: string; onClose: () => void }) {
  const { colors, space } = useTheme();
  const router = useRouter();
  const withAddOns = useWithAddOns();
  const linksOn = useAddOnOn('links');
  const tripsOn = useAddOnOn('trips');
  const url = firstUrl(shared);
  const hint = textAroundUrl(shared);
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [looking, setLooking] = useState(Boolean(url));

  useEffect(() => {
    if (!url) return;
    let alive = true;
    void lookUp(url).then((p) => {
      if (!alive) return;
      setPreview(p);
      setLooking(false);
    });
    return () => {
      alive = false;
    };
  }, [url]);

  const trips = useMemo(() => {
    try {
      const g = groupTrips(tripRepo.all());
      return [...g.now, ...g.upcoming, ...g.someday].slice(0, 3);
    } catch {
      return [];
    }
  }, []);
  const place = url ? placeOf(url, preview, hint) : null;
  const title = (preview?.title && preview.title !== fallbackTitle(url ?? '') ? preview.title : null) ?? hint ?? (url ? fallbackTitle(url) : '');

  /** The collection a trip reads links from — made, and attached, if it has none. */
  function collectionFor(trip: Trip): string {
    const boards = linkBoardRepo.all();
    const existing = parseCollectionIds(trip.collectionIds).find((id) => boards.some((b) => b.id === id));
    if (existing) return existing;
    const made = linkBoardRepo.create({ name: `${trip.name} ideas`, kind: 'trip', color: boardKind('trip').color });
    tripRepo.update(trip.id, { collectionIds: serialiseCollectionIds([...parseCollectionIds(trip.collectionIds), made.id]) });
    return made.id;
  }

  const toCollection = () =>
    withAddOns(['links'], () => router.replace({ pathname: '/mini/links/link', params: { shared: '1' } }));

  const toTrip = (trip: Trip) =>
    withAddOns(['links', 'trips'], () => {
      const board = collectionFor(trip);
      router.replace({ pathname: '/mini/links/link', params: { shared: '1', board, trip: trip.id } });
    });

  const newTrip = () =>
    withAddOns(['links', 'trips'], () => {
      if (!url) return;
      // Save the link straight into a new collection for the trip, then plan.
      const name = place ? `${place} ideas` : 'Trip ideas';
      const board = linkBoardRepo.create({ name, kind: 'trip', color: boardKind('trip').color });
      const saved = savedLinkRepo.create({
        boardId: board.id,
        url: preview?.finalUrl ?? url,
        title,
        platform: preview?.platform ?? platformOf(url),
        description: preview?.description ?? null,
        imageUrl: preview?.imageUrl ?? null,
        siteName: preview?.siteName ?? null,
        author: preview?.author ?? null,
        previewAt: preview ? new Date() : null,
        tags: linkTagsText({
          title,
          description: preview?.description ?? shared,
          url: preview?.finalUrl ?? url,
          siteName: preview?.siteName,
          boardKind: 'trip',
          boardName: name,
        }),
      });
      if (preview?.imageUrl) void cacheThumb(saved.id, preview.imageUrl);
      router.replace({ pathname: '/mini/trips/edit', params: { collection: board.id, ...(place ? { place } : {}) } });
    });

  return (
    <BottomSheet visible asRoute scroll onClose={onClose} title="Shared to Dayly" eyebrow="What do you want to do?" icon="share-outline">
      {url ? (
        <Surface>
          <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
            <LinkThumb
              link={{ id: '__shared__', imageUrl: preview?.imageUrl ?? null, platform: preview?.platform ?? platformOf(url) }}
              width={64}
              height={64}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong" numberOfLines={2}>
                {title}
              </Text>
              <Text variant="caption" tone="secondary" numberOfLines={1}>
                {sourceLine({ platform: preview?.platform ?? platformOf(url), author: preview?.author ?? null, siteName: preview?.siteName ?? null, url })}
              </Text>
              {looking ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <ActivityIndicator size="small" color={colors.inkMuted} />
                  <Text variant="caption" tone="muted">
                    Getting the preview…
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </Surface>
      ) : (
        <Surface>
          <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.md }}>
            <Ionicons name="link-outline" size={28} color={colors.inkMuted} />
            <Text variant="heading">No link in this</Text>
            <Text variant="small" tone="secondary" style={{ textAlign: 'center' }}>
              Dayly keeps links shared from other apps. Try sharing the post or page itself.
            </Text>
          </View>
        </Surface>
      )}

      {url ? (
        <>
          <View style={{ gap: space.sm }}>
            <Label>KEEP IT</Label>
            <ShareChoice
              icon="albums-outline"
              color="#0284C7"
              title="Save to a collection"
              subtitle="Ideas, wishlist, recipes — find it again from Search"
              off={!linksOn}
              onPress={toCollection}
            />
          </View>

          <View style={{ gap: space.sm }}>
            <Label>USE IT FOR A TRIP</Label>
            {place ? (
              <ShareChoice
                icon="sparkles-outline"
                color="#4F46E5"
                title={`Plan a trip to ${place}`}
                subtitle="AI plans the days, a map and a checklist around it"
                ai
                off={!tripsOn}
                onPress={newTrip}
              />
            ) : null}
            {trips.map((t) => (
              <ShareChoice
                key={t.id}
                icon="airplane-outline"
                color="#4F46E5"
                title={`Add to ${t.name}`}
                subtitle={[t.place, formatTripDates(t.startsOn, t.endsOn), 'update its plan after'].filter(Boolean).join(' · ')}
                off={!tripsOn}
                onPress={() => toTrip(t)}
              />
            ))}
            {!place ? (
              <ShareChoice
                icon="add-circle-outline"
                color="#4F46E5"
                title="Start a new trip with it"
                subtitle="Say where and when; AI plans around this link"
                ai
                off={!tripsOn}
                onPress={newTrip}
              />
            ) : null}
          </View>
        </>
      ) : null}
    </BottomSheet>
  );
}
