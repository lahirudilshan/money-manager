import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAiBlocked } from '~/features/ai/components/useAiBlocked';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { Button, GradientButton, Label, Segmented, Surface, Text } from '~/shared/components/ui';
import { settingsRepo } from '~/db/repositories/settings';
import { savedLinkRepo } from '~/db/repositories/links';
import { tripRepo } from '~/db/repositories/trips';
import { formatMoney } from '~/shared/lib/money';
import { useAppSelector } from '~/store/useAppStore';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { boardKind } from '~/features/links/logic/boards';
import { LinkRow, openLink } from '~/features/links/components/LinkParts';
import {
  PACES,
  allStopsRoutes,
  dayColor,
  googleMapsRouteUrl,
  linksSincePlan,
  parseStoredPlan,
  tripPoints,
  type RouteStart,
  type TripPlan,
  type TripPoint,
} from '~/features/trips/logic/tripPlan';
import {
  formatTripDates,
  parseChecklistDone,
  parseCollectionIds,
  toggleChecklist,
  tripLinks,
  tripTiming,
} from '~/features/trips/logic/trips';
import { Fact, GoCard, PhotoViewer, PlaceSheet, StopRow } from '~/features/trips/components/PlanParts';
import { driveRoute, expandShortLink, type DriveRoute, type PlacePhoto } from '~/features/trips/services/placeMedia';
import { formatDrive, isShortMapsLink, parseCoordinates } from '~/features/trips/logic/placeLocation';
import { PlanMap, type MapPin } from '~/features/trips/components/PlanMap';
import { TRIPS_COLOR, useTripsData } from '~/features/trips/components/TripParts';
import { geocode, makePlan, refinePins, setPlaceLocation } from '~/features/trips/services/planner';

type IconName = keyof typeof Ionicons.glyphMap;
type Tab = 'plan' | 'checklist' | 'links';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The user's home, as typed — directions can start there instead of here. */
const HOME_KEY = 'links.homeAddress';
const START_KEY = 'links.routeStart';

/**
 * One trip: where and when, then its plan — a free map, directions in Google
 * Maps from here or from home, the days, the places, a checklist of things to
 * book and pack, and the saved links it was made from.
 */
export default function TripScreen() {
  const { colors, mode, radius, space } = useTheme();
  const router = useRouter();
  const currency = useAppSelector((s) => s.currency);
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { trips, boards, links, reload } = useTripsData();
  const trip = trips.find((t) => t.id === id);

  const collectionIds = useMemo(() => parseCollectionIds(trip?.collectionIds), [trip?.collectionIds]);
  const own = useMemo(() => tripLinks(links, collectionIds), [links, collectionIds]);
  const stored = useMemo(() => parseStoredPlan(trip?.aiPlan), [trip?.aiPlan]);
  const [plan, setPlan] = useState<TripPlan | null>(null);
  const [tab, setTab] = useState<Tab>('plan');
  const [busy, setBusy] = useState(false);
  // Before the not-found return below: a hook must run on every render.
  const blocked = useAiBlocked();
  const [selected, setSelected] = useState<TripPoint | null>(null);
  const [viewer, setViewer] = useState<{ photos: PlacePhoto[]; index: number; title: string } | null>(null);
  /** Each day's road route between its stops — km, drive time and the path. */
  const [drives, setDrives] = useState<Record<number, DriveRoute>>({});
  const [home, setHome] = useState(() => settingsRepo.get(HOME_KEY) ?? '');
  const [startFrom, setStartFrom] = useState<'here' | 'home'>(() =>
    settingsRepo.get(START_KEY) === 'home' && settingsRepo.get(HOME_KEY) ? 'home' : 'here',
  );
  const start: RouteStart = startFrom === 'home' && home ? { kind: 'address', address: home } : { kind: 'here' };
  const shown = plan ?? stored;
  useEffect(() => setPlan(null), [stored]);

  // Pin anything the model could not, once per plan, in the background.
  useEffect(() => {
    if (!trip?.id || !stored) return;
    void refinePins(trip.id, (next) => setPlan({ ...next }));
  }, [trip?.id, trip?.aiPlanAt?.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  const points = useMemo(() => (shown ? tripPoints(shown) : []), [shown]);
  // Map pins keep a pointer back to their point: not every place has a pin.
  const pinned = useMemo(() => points.filter((p) => p.place.lat !== null && p.place.lng !== null), [points]);
  const pins: MapPin[] = useMemo(
    () =>
      pinned.map((p) => ({
        lat: p.place.lat!,
        lng: p.place.lng!,
        name: p.place.name,
        label: p.order?.toString() ?? '+',
        color: dayColor(p.day),
        idea: p.idea,
        day: p.day,
      })),
    [pinned],
  );

  // The real roads between each day's stops, looked up once per set of pins.
  const dayStops = useMemo(() => {
    const byDay: Record<number, { lat: number; lng: number }[]> = {};
    for (const p of pinned) {
      if (p.idea || p.day === null) continue;
      (byDay[p.day] ??= []).push({ lat: p.place.lat!, lng: p.place.lng! });
    }
    return byDay;
  }, [pinned]);
  useEffect(() => {
    let live = true;
    setDrives({});
    for (const [day, stops] of Object.entries(dayStops)) {
      void driveRoute(stops).then((route) => {
        if (live && route) setDrives((prev) => ({ ...prev, [Number(day)]: route }));
      });
    }
    return () => {
      live = false;
    };
  }, [dayStops]);
  const paths = useMemo(() => {
    const out: Record<number, [number, number][]> = {};
    for (const [day, route] of Object.entries(drives)) out[Number(day)] = route.path;
    return out;
  }, [drives]);
  const totalDrive = Object.values(drives).reduce(
    (sum, r) => ({ meters: sum.meters + r.meters, seconds: sum.seconds + r.seconds }),
    { meters: 0, seconds: 0 },
  );

  if (!trip) {
    return (
      <Screen title="Trip" onBack={() => router.back()}>
        <Text tone="secondary">This trip is gone.</Text>
      </Screen>
    );
  }

  const timing = tripTiming(trip.startsOn, trip.endsOn);
  const dates = formatTripDates(trip.startsOn, trip.endsOn);
  const fresh = linksSincePlan(trip.aiPlanBasis, own.map((l) => l.id));
  const done = parseChecklistDone(trip.checklistDone);
  const usedBoards = collectionIds.map((cid) => boards.find((b) => b.id === cid)).filter((b) => b !== undefined);

  /**
   * Put a place where it really is. Pasting from Google Maps is the exact way
   * (share → copy link, or long-press the pin for its coordinates); typing an
   * address searches OpenStreetMap near the trip.
   */
  function fixLocation(name: string) {
    const tripId = trip!.id;
    const near = trip!.place;
    Alert.prompt(
      `Where is ${name}?`,
      'Paste a Google Maps link or coordinates (long-press the pin in Google Maps), or type an address.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save',
          onPress: (value?: string) => {
            void (async () => {
              let text = (value ?? '').trim();
              if (!text) return;
              if (isShortMapsLink(text)) text = (await expandShortLink(text)) ?? text;
              const at =
                parseCoordinates(text) ??
                (/^https?:/i.test(text) ? null : await geocode([text, near].filter(Boolean).join(', ')));
              if (!at) {
                Alert.alert('Could not find that', 'Try the Google Maps link, or the coordinates from a long-press on the pin.');
                return;
              }
              const next = setPlaceLocation(tripId, name, at);
              if (next) setPlan({ ...next });
              reload();
            })();
          },
        },
      ],
      'plain-text',
    );
  }

  function askHome(then?: () => void) {
    Alert.prompt(
      'Your home',
      'Directions can start here instead of where you are. An address, a town, or a place Google Maps knows.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save',
          onPress: (value?: string) => {
            const text = (value ?? '').trim();
            if (!text) return;
            settingsRepo.set(HOME_KEY, text);
            setHome(text);
            then?.();
          },
        },
      ],
      'plain-text',
      home,
    );
  }

  function chooseStart(next: 'here' | 'home') {
    const apply = () => {
      setStartFrom(next);
      settingsRepo.set(START_KEY, next);
    };
    if (next === 'home' && !home) askHome(apply);
    else apply();
  }

  async function runPlanner() {
    if (!trip) return;
    setBusy(true);
    const result = await makePlan(trip, own, currency);
    setBusy(false);
    if (!result.ok) Alert.alert('Could not make the plan', result.error);
    reload();
  }

  function planWithConsent() {
    if (!trip) return;
    if (stored) {
      void runPlanner();
      return;
    }
    Alert.alert(
      'Plan with AI?',
      `Google Gemini gets this trip's place, dates and preferences${own.length ? `, and the titles, captions, addresses and your notes of its ${own.length} links` : ''}. Nothing else from Dayly is sent.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Make the plan', onPress: () => void runPlanner() },
      ],
    );
  }

  const fromLabel = startFrom === 'home' && home ? 'Home' : 'My location';

  function changeFrom() {
    Alert.alert('Start directions from', home ? `Home is ${home}` : 'Google Maps uses where you are when you open it.', [
      { text: 'My location', onPress: () => chooseStart('here') },
      { text: home ? 'Home' : 'Home… (set it)', onPress: () => chooseStart('home') },
      ...(home ? [{ text: 'Change home address', onPress: () => askHome(() => chooseStart('home')) }] : []),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  }

  const who =
    trip.party === 'family'
      ? `Family of ${trip.travellers}`
      : trip.party === 'friends'
        ? `${trip.travellers} friends`
        : trip.party === 'couple'
          ? 'Couple'
          : trip.travellers > 1
            ? `${trip.travellers} people`
            : 'Just me';
  const subline = [dates ?? 'No dates yet', who, PACES.find((p) => p.id === trip.pace)?.label].filter(Boolean).join(' · ');
  const pill =
    timing.phase === 'now'
      ? { bg: colors.completedSoft, ink: colors.completed }
      : timing.phase === 'upcoming'
        ? { bg: colors.accentSoft, ink: colors.accentInk }
        : { bg: colors.surfaceSunken, ink: colors.inkSecondary };
  const wash = washFor(TRIPS_COLOR, mode);

  const routes = shown ? allStopsRoutes(shown, start) : [];
  const picked = selected;
  const pickedLink = picked?.place.linkId ? own.find((l) => l.id === picked.place.linkId) : undefined;

  const footer = blocked ? undefined : (
    <GradientButton
      label={busy ? 'Planning…' : !shown ? 'Make the plan' : fresh > 0 ? `Update with ${fresh} new ${fresh === 1 ? 'post' : 'posts'}` : 'Make a new plan'}
      icon="sparkles-outline"
      disabled={busy || (!trip.place && own.length === 0)}
      onPress={planWithConsent}
    />
  );

  return (
    <Screen
      title={trip.name}
      onBack={() => router.back()}
      action={{ icon: 'create-outline', label: 'Edit trip', onPress: () => router.push(`/mini/trips/edit?id=${trip.id}`) }}
      footer={footer}
    >
      {/* Where, when, how. */}
      <Surface>
        <View style={{ gap: space.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <View style={{ width: 44, height: 44, borderRadius: radius.md, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="airplane-outline" size={22} color={readableOn(TRIPS_COLOR, wash)} />
            </View>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {trip.place ?? 'Somewhere'}
              </Text>
              <Text variant="caption" tone="secondary" numberOfLines={2}>
                {subline}
              </Text>
            </View>
            {timing.phase !== 'unplanned' ? (
              <View style={{ paddingHorizontal: space.sm, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: pill.bg }}>
                <Text variant="label" color={pill.ink}>
                  {timing.label.toUpperCase()}
                </Text>
              </View>
            ) : null}
          </View>
          {trip.note ? (
            <Text variant="small" tone="secondary">
              {trip.note}
            </Text>
          ) : null}
        </View>
      </Surface>

      {!shown ? (
        <Surface>
          <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.md }}>
            {busy ? <ActivityIndicator color={colors.accent} /> : <Ionicons name="sparkles-outline" size={28} color={colors.accentInk} />}
            <Text variant="heading" style={{ textAlign: 'center' }}>
              {busy ? 'Planning your trip…' : 'Ready to plan'}
            </Text>
            <Text variant="small" tone="secondary" style={{ textAlign: 'center' }}>
              {busy
                ? 'About half a minute. You can leave this screen.'
                : blocked ??
                  (!trip.place && own.length === 0
                    ? 'Add where you are going first.'
                    : own.length
                      ? `AI turns your ${own.length} saved posts into a day-by-day plan with a map.`
                      : 'AI picks the places and plans each day, with a map and a to-do list.')}
            </Text>
          </View>
        </Surface>
      ) : (
        <>
          {pins.length > 0 ? (
            <PlanMap
              pins={pins}
              paths={paths}
              height={300}
              onSelect={(i) => setSelected(pinned[i] ?? null)}
              onOpenAll={() => {
                const r = routes[0];
                if (r) void openLink(r.url);
              }}
            />
          ) : null}

          {totalDrive.meters > 0 ? (
            <Fact icon="car-outline" text={`Driving between stops: ${formatDrive(totalDrive.meters, totalDrive.seconds)}`} />
          ) : null}

          <GoCard routes={routes} fromLabel={fromLabel} onOpen={(url) => void openLink(url)} onChangeFrom={changeFrom} />

          <Surface>
            <View style={{ gap: space.sm }}>
              <Text variant="body" numberOfLines={3}>
                {shown.summary}
              </Text>
              {shown.bestTime ? <Fact icon="sunny-outline" text={`Best time: ${shown.bestTime}`} /> : null}
              {shown.budget ? (
                <Fact
                  icon="wallet-outline"
                  text={`Cost: about ${formatMoney(Math.round(shown.budget.low * 100), { currency: shown.budget.currency, compact: true })} – ${formatMoney(Math.round(shown.budget.high * 100), { currency: shown.budget.currency, compact: true })} each`}
                />
              ) : null}
              <Text variant="caption" tone="muted">
                {`Planned by AI${trip.aiPlanAt ? ` on ${trip.aiPlanAt.getDate()} ${MONTHS[trip.aiPlanAt.getMonth()]}` : ''}. Check opening times.`}
              </Text>
            </View>
          </Surface>

          <Segmented
            options={[
              { key: 'plan', label: 'Plan', icon: 'map-outline' },
              { key: 'checklist', label: shown.checklist.length ? `To do ${shown.checklist.filter((c) => done.has(c)).length}/${shown.checklist.length}` : 'To do', icon: 'checkbox-outline' },
              { key: 'links', label: own.length ? `Saved ${own.length}` : 'Saved', icon: 'bookmark-outline' },
            ]}
            selectedKey={tab}
            onSelect={(k) => setTab(k as Tab)}
          />

          {tab === 'plan' ? (
            <>
              {shown.days.map((day, d) => {
                const stops = points.filter((p) => p.day === d);
                if (stops.length === 0) return null;
                const route = googleMapsRouteUrl(stops.map((p) => p.place), start);
                return (
                  <Surface key={`${d}-${day.title}`}>
                    <View style={{ gap: space.md }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                        <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: dayColor(d) }} />
                        <Text variant="heading" style={{ flex: 1 }} numberOfLines={2}>
                          {day.title}
                        </Text>
                        {route ? (
                          <Button label="Go" icon="navigate" variant="secondary" size="sm" onPress={() => void openLink(route)} />
                        ) : null}
                      </View>
                      {drives[d] ? (
                        <Fact icon="car-outline" text={formatDrive(drives[d].meters, drives[d].seconds)} />
                      ) : null}
                      {day.note ? (
                        <Text variant="small" tone="secondary">
                          {day.note}
                        </Text>
                      ) : null}
                      <View>
                        {stops.map((p, i) => (
                          <StopRow key={p.place.name} point={p} last={i === stops.length - 1} onPress={() => setSelected(p)} onPhotos={(photos) => setViewer({ photos, index: 0, title: p.place.name })} />
                        ))}
                      </View>
                    </View>
                  </Surface>
                );
              })}
              {[
                { title: shown.days.length ? 'Not in a day yet' : 'Places', list: points.filter((p) => !p.idea && p.day === null) },
                { title: 'More ideas nearby', list: points.filter((p) => p.idea) },
              ].map((group) =>
                group.list.length ? (
                  <View key={group.title} style={{ gap: space.sm }}>
                    <Label>{group.title.toUpperCase()}</Label>
                    <Surface>
                      <View>
                        {group.list.map((p, i) => (
                          <StopRow key={p.place.name} point={p} last={i === group.list.length - 1} onPress={() => setSelected(p)} onPhotos={(photos) => setViewer({ photos, index: 0, title: p.place.name })} />
                        ))}
                      </View>
                    </Surface>
                  </View>
                ) : null,
              )}
            </>
          ) : tab === 'checklist' ? (
            <>
              {shown.checklist.length > 0 ? (
                <View style={{ gap: space.sm }}>
                  <Label>BEFORE YOU GO</Label>
                  <Surface padded={false} style={{ overflow: 'hidden' }}>
                    {shown.checklist.map((item, i) => {
                      const ticked = done.has(item);
                      return (
                        <Pressable
                          key={item}
                          onPress={() => {
                            tripRepo.update(trip.id, { checklistDone: toggleChecklist(trip.checklistDone, item) });
                            reload();
                          }}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: ticked }}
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
                          <Ionicons
                            name={ticked ? 'checkmark-circle' : 'ellipse-outline'}
                            size={22}
                            color={ticked ? colors.completed : colors.hairlineStrong}
                          />
                          <Text
                            variant="body"
                            style={{ flex: 1, ...(ticked ? { textDecorationLine: 'line-through', color: colors.inkSecondary } : {}) }}
                          >
                            {item}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </Surface>
                </View>
              ) : null}
              {shown.tips.length > 0 ? (
                <View style={{ gap: space.sm }}>
                  <Label>TIPS</Label>
                  <Surface>
                    <View style={{ gap: space.md }}>
                      {shown.tips.map((t) => (
                        <Fact key={t} icon="bulb-outline" text={t} />
                      ))}
                    </View>
                  </Surface>
                </View>
              ) : null}
              {shown.checklist.length + shown.tips.length === 0 ? (
                <Text variant="small" tone="secondary">
                  Make the plan again to get a checklist.
                </Text>
              ) : null}
            </>
          ) : null}
        </>
      )}

      {/* The links feed the plan; they are always reachable, plan or not. */}
      {(!shown || tab === 'links') ? (
        <View style={{ gap: space.sm }}>
          <Label>SAVED POSTS FOR THIS TRIP</Label>
          {usedBoards.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {usedBoards.map((b) => (
                <Pressable
                  key={b.id}
                  onPress={() => router.push(`/mini/links/board?id=${b.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`Open collection ${b.name}`}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: space.sm,
                    paddingVertical: 4,
                    borderRadius: radius.pill,
                    backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
                    borderWidth: 1,
                    borderColor: colors.hairlineStrong,
                  })}
                >
                  <Ionicons name={(b.icon ?? boardKind(b.kind).icon) as IconName} size={13} color={colors.inkSecondary} />
                  <Text variant="caption" style={{ fontWeight: '700' }}>
                    {b.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {own.length ? (
            <Surface padded={false} style={{ overflow: 'hidden' }}>
              {own.slice(0, 30).map((link, i) => (
                <LinkRow
                  key={link.id}
                  link={link}
                  first={i === 0}
                  doneLabel="Been there"
                  currency={currency}
                  onPress={() => void openLink(link.url)}
                  onMore={() => void openLink(link.url)}
                  onToggleDone={() => {
                    savedLinkRepo.update(link.id, { done: !link.done });
                    reload();
                  }}
                />
              ))}
            </Surface>
          ) : (
            <Surface onPress={() => router.push(`/mini/trips/edit?id=${trip.id}`)}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                <Ionicons name="albums-outline" size={20} color={colors.accentInk} />
                <Text variant="small" tone="secondary" style={{ flex: 1 }}>
                  Nothing saved yet. Add a collection of reels or posts and the plan will use them.
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
              </View>
            </Surface>
          )}
        </View>
      ) : null}

      <PhotoViewer
        photos={viewer?.photos ?? null}
        start={viewer?.index ?? 0}
        title={viewer?.title ?? ''}
        onClose={() => setViewer(null)}
      />

      <PlaceSheet
        point={picked}
        fromLabel={fromLabel}
        hasLink={pickedLink !== undefined}
        onClose={() => setSelected(null)}
        onDirections={() => {
          if (picked) void openLink(googleMapsRouteUrl([picked.place], start)!);
          setSelected(null);
        }}
        onFixLocation={() => {
          if (!picked) return;
          const place = picked.place;
          setSelected(null);
          fixLocation(place.name);
        }}
        onPhotos={(photos, index) => {
          if (!picked) return;
          const title = picked.place.name;
          setSelected(null);
          setViewer({ photos, index, title });
        }}
        onLink={() => {
          if (pickedLink) void openLink(pickedLink.url);
          setSelected(null);
        }}
      />
    </Screen>
  );
}
