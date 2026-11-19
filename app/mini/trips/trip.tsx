import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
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
  BUDGETS,
  INTERESTS,
  PACES,
  allStopsRoutes,
  googleMapsPlaceUrl,
  googleMapsRouteUrl,
  linksSincePlan,
  mappablePlaces,
  parseInterests,
  parseStoredPlan,
  stopsOf,
  type PlanPlace,
  type RouteStart,
  type TripPlan,
} from '~/features/trips/logic/tripPlan';
import {
  formatTripDates,
  parseChecklistDone,
  parseCollectionIds,
  toggleChecklist,
  tripLinks,
  tripTiming,
} from '~/features/trips/logic/trips';
import { DirectionsCard, Fact, PlaceLine } from '~/features/trips/components/PlanParts';
import { PlanMap, type MapPin } from '~/features/trips/components/PlanMap';
import { TRIPS_COLOR, useTripsData } from '~/features/trips/components/TripParts';
import { makePlan, plannerBlocked, refinePins } from '~/features/trips/services/planner';

type IconName = keyof typeof Ionicons.glyphMap;
type Tab = 'days' | 'places' | 'checklist' | 'links';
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
  const [tab, setTab] = useState<Tab>('days');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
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

  const pins: MapPin[] = useMemo(() => {
    if (!shown) return [];
    const dayOf = new Map<string, number>();
    shown.days.forEach((d, i) => d.stops.forEach((s) => dayOf.has(s.toLowerCase()) || dayOf.set(s.toLowerCase(), i + 1)));
    return mappablePlaces(shown).map((p) => ({ ...p, label: dayOf.get(p.name.toLowerCase())?.toString() ?? null }));
  }, [shown]);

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
  const blocked = plannerBlocked();
  const done = parseChecklistDone(trip.checklistDone);
  const usedBoards = collectionIds.map((cid) => boards.find((b) => b.id === cid)).filter((b) => b !== undefined);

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

  function placeActions(p: PlanPlace) {
    const source = p.linkId ? own.find((l) => l.id === p.linkId) : undefined;
    Alert.alert(p.name, [p.area, p.why].filter(Boolean).join(' · ') || undefined, [
      { text: 'Open in Google Maps', onPress: () => void openLink(googleMapsPlaceUrl(p)) },
      {
        text: startFrom === 'home' && home ? 'Directions from home' : 'Directions from here',
        onPress: () => void openLink(googleMapsRouteUrl([p], start)!),
      },
      ...(source ? [{ text: 'Open the saved link', onPress: () => void openLink(source.url) }] : []),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  }

  const chips = [
    trip.party === 'family'
      ? `Family of ${trip.travellers}`
      : trip.party === 'friends'
        ? `${trip.travellers} friends`
        : trip.party === 'couple'
          ? 'Couple'
          : trip.travellers > 1
            ? `${trip.travellers} people`
            : 'Just me',
    PACES.find((p) => p.id === trip.pace)?.label,
    BUDGETS.find((b) => b.id === trip.budget)?.label,
    ...parseInterests(trip.interests).map((i) => INTERESTS.find((x) => x.id === i)?.label),
  ].filter(Boolean) as string[];
  const pill =
    timing.phase === 'now'
      ? { bg: colors.completedSoft, ink: colors.completed }
      : timing.phase === 'upcoming'
        ? { bg: colors.accentSoft, ink: colors.accentInk }
        : { bg: colors.surfaceSunken, ink: colors.inkSecondary };
  const wash = washFor(TRIPS_COLOR, mode);

  const footer = blocked ? undefined : (
    <GradientButton
      label={busy ? 'Planning…' : !shown ? 'Make the plan' : fresh > 0 ? `Update with ${fresh} new ${fresh === 1 ? 'link' : 'links'}` : 'Make the plan again'}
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
              <Text variant="caption" tone="secondary">
                {dates ?? 'No dates yet'}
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
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {chips.map((c) => (
              <View key={c} style={{ paddingHorizontal: space.sm, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.surfaceSunken }}>
                <Text variant="caption" tone="secondary">
                  {c}
                </Text>
              </View>
            ))}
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
                    ? 'Add where you are going, or a collection of links, to plan.'
                    : own.length
                      ? `AI plans the days from your ${own.length} saved links, puts every place on a free map, adds good places nearby, a checklist and a budget.`
                      : 'AI suggests the places, plans the days, and adds a map, a checklist and a budget. Add a collection to plan around your own saved reels.')}
            </Text>
          </View>
        </Surface>
      ) : (
        <>
          {pins.length > 0 ? (
            <View style={{ gap: space.sm }}>
              <PlanMap
                pins={pins}
                height={240}
                focus={selected}
                onSelect={(i) => {
                  setSelected(i);
                  placeActions(pins[i]);
                }}
              />
              <Text variant="caption" tone="muted">
                Numbers are the day you visit; + are ideas nearby. Tap a pin for directions.
              </Text>
            </View>
          ) : null}

          <DirectionsCard
            routes={allStopsRoutes(shown, start)}
            startFrom={startFrom}
            home={home}
            onStart={chooseStart}
            onEditHome={() => askHome(() => chooseStart('home'))}
          />

          <Surface>
            <View style={{ gap: space.sm }}>
              <Text variant="body">{shown.summary}</Text>
              {shown.bestTime ? <Fact icon="sunny-outline" text={shown.bestTime} /> : null}
              {shown.budget ? (
                <Fact
                  icon="wallet-outline"
                  text={`About ${formatMoney(Math.round(shown.budget.low * 100), { currency: shown.budget.currency, compact: true })} – ${formatMoney(Math.round(shown.budget.high * 100), { currency: shown.budget.currency, compact: true })} a person${shown.budget.note ? ` · ${shown.budget.note}` : ''}`}
                />
              ) : null}
              <Text variant="caption" tone="muted">
                {`Made by AI${trip.aiPlanAt ? ` on ${trip.aiPlanAt.getDate()} ${MONTHS[trip.aiPlanAt.getMonth()]}` : ''}${own.length - fresh > 0 ? ` from ${own.length - fresh} links` : ''}. Check opening times before you go.`}
              </Text>
            </View>
          </Surface>

          <Segmented
            options={[
              { key: 'days', label: `Days`, icon: 'calendar-outline' },
              { key: 'places', label: `Places`, icon: 'location-outline' },
              { key: 'checklist', label: 'To do', icon: 'checkbox-outline' },
              { key: 'links', label: `Links`, icon: 'link-outline' },
            ]}
            selectedKey={tab}
            onSelect={(k) => setTab(k as Tab)}
          />

          {tab === 'days' ? (
            shown.days.length === 0 ? (
              <Text variant="small" tone="secondary">
                No day plan this time — see Places.
              </Text>
            ) : (
              shown.days.map((day) => {
                const stops = stopsOf(shown, day);
                const route = googleMapsRouteUrl(stops, start);
                return (
                  <Surface key={day.title}>
                    <View style={{ gap: space.sm }}>
                      <Text variant="heading">{day.title}</Text>
                      {stops.map((p, i) => (
                        <PlaceLine key={p.name} place={p} order={i + 1} onPress={() => placeActions(p)} />
                      ))}
                      {day.note ? (
                        <Text variant="caption" tone="secondary">
                          {day.note}
                        </Text>
                      ) : null}
                      {route ? (
                        <Button
                          label={`Day route ${startFrom === 'home' && home ? 'from home' : 'from here'}`}
                          icon="navigate-outline"
                          variant="secondary"
                          size="sm"
                          onPress={() => void openLink(route)}
                        />
                      ) : null}
                    </View>
                  </Surface>
                );
              })
            )
          ) : tab === 'places' ? (
            <>
              {shown.places.length > 0 ? (
                <View style={{ gap: space.sm }}>
                  <Label>FROM YOUR LINKS</Label>
                  <Surface>
                    <View style={{ gap: space.md }}>
                      {shown.places.map((p) => (
                        <PlaceLine key={p.name} place={p} onPress={() => placeActions(p)} />
                      ))}
                    </View>
                  </Surface>
                </View>
              ) : null}
              {shown.nearby.length > 0 ? (
                <View style={{ gap: space.sm }}>
                  <Label>{shown.places.length ? 'WORTH ADDING NEARBY' : 'SUGGESTED FOR YOU'}</Label>
                  <Surface>
                    <View style={{ gap: space.md }}>
                      {shown.nearby.map((p) => (
                        <PlaceLine key={p.name} place={p} suggested onPress={() => placeActions(p)} />
                      ))}
                    </View>
                  </Surface>
                </View>
              ) : null}
            </>
          ) : tab === 'checklist' ? (
            <>
              {shown.checklist.length > 0 ? (
                <View style={{ gap: space.sm }}>
                  <Label>{`BEFORE YOU GO · ${shown.checklist.filter((c) => done.has(c)).length} OF ${shown.checklist.length}`}</Label>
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
          <Label>{`FROM YOUR COLLECTIONS${own.length ? ` · ${own.length}` : ''}`}</Label>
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
                  None added. Add a collection to plan around the reels and places you saved.
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
              </View>
            </Surface>
          )}
        </View>
      ) : null}
    </Screen>
  );
}
