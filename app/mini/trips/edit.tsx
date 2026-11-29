import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useAiBlocked } from '~/features/ai/components/useAiBlocked';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { Field } from '~/shared/components/forms';
import { BottomSheet, GradientButton, Label, Surface, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { linkBoardRepo, savedLinkRepo } from '~/db/repositories/links';
import { tripRepo } from '~/db/repositories/trips';
import type { LinkBoard } from '~/db/schema';
import { useTheme } from '~/shared/theme/ThemeProvider';
import {
  INTERESTS,
  OCCASIONS,
  PLANNER_HINTS,
  parseInterests,
  tripDays,
  type BudgetLevel,
  type DestinationIdea,
  type Pace,
  type Party,
} from '~/features/trips/logic/tripPlan';
import { suggestDestinations } from '~/features/trips/services/planner';
import { formatTripDates, parseCollectionIds, parseDay, serialiseCollectionIds, toDay } from '~/features/trips/logic/trips';
import { CollectionPicker, TRIPS_COLOR } from '~/features/trips/components/TripParts';
import { POPULAR_PLACES } from '~/features/trips/components/TripsWelcome';

type IconName = keyof typeof Ionicons.glyphMap;

const PACE_CARDS: readonly { id: Pace; label: string; icon: IconName; line: string }[] = [
  { id: 'relaxed', label: 'Relaxed', icon: 'cafe-outline', line: '3 stops a day' },
  { id: 'balanced', label: 'Balanced', icon: 'walk-outline', line: '4 stops a day' },
  { id: 'packed', label: 'Packed', icon: 'flash-outline', line: 'See it all' },
];

const BUDGET_CARDS: readonly { id: BudgetLevel; label: string; icon: IconName; line: string }[] = [
  { id: 'budget', label: 'Budget', icon: 'bus-outline', line: 'Guesthouses, trains' },
  { id: 'mid', label: 'Mid-range', icon: 'bed-outline', line: 'Good hotels' },
  { id: 'comfort', label: 'Comfort', icon: 'car-sport-outline', line: 'Top stays, a car' },
];

/**
 * Who is going. Solo and couple fix the count; family and friends start at a
 * typical size and the stepper sets the real one — the TYPE stays chosen
 * however many there are.
 */
const PARTY: readonly { id: Party; label: string; icon: IconName; count: number; min: number }[] = [
  { id: 'solo', label: 'Solo', icon: 'person-outline', count: 1, min: 1 },
  { id: 'couple', label: 'Couple', icon: 'heart-outline', count: 2, min: 2 },
  { id: 'family', label: 'Family', icon: 'home-outline', count: 4, min: 2 },
  { id: 'friends', label: 'Friends', icon: 'people-outline', count: 4, min: 2 },
];

function partyFor(count: number): Party {
  return count <= 1 ? 'solo' : count === 2 ? 'couple' : 'friends';
}

/** Quick date picks — the shapes most short trips take. */
function datePresets(today = new Date()): { label: string; start: Date; end: Date }[] {
  const day = (offset: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
  const toSat = (6 - today.getDay() + 7) % 7 || 7;
  return [
    { label: 'This weekend', start: day(toSat), end: day(toSat + 1) },
    { label: 'Next weekend', start: day(toSat + 7), end: day(toSat + 8) },
    { label: '3 days, in 2 weeks', start: day(14), end: day(16) },
    { label: 'A week, next month', start: day(30), end: day(36) },
  ];
}

/**
 * Plan a trip, or edit one (`?id=`). `?collection=` starts it from a
 * collection; `?place=` from a suggested place.
 *
 * Only "where" is needed. Everything else has a sensible default and a one-tap
 * shortcut — dates, who is going, pace, budget — because the planner works
 * better with them, but nobody should have to fill in a form to get a plan.
 */
export default function TripForm() {
  const { colors, radius, space } = useTheme();
  const router = useRouter();
  const closeModal = useModalClose();
  const params = useLocalSearchParams<{ id?: string; collection?: string; place?: string }>();
  const existing = useMemo(() => (params.id ? tripRepo.byId(params.id) : undefined), [params.id]);
  const links = useMemo(() => savedLinkRepo.all(), []);
  const [boards, setBoards] = useState<LinkBoard[]>(() => linkBoardRepo.all());

  const fromCollection = params.collection ? boards.find((b) => b.id === params.collection) : undefined;
  const [name, setName] = useState(existing?.name ?? '');
  const [place, setPlace] = useState(existing?.place ?? params.place ?? '');
  const [startsOn, setStartsOn] = useState<Date | null>(parseDay(existing?.startsOn));
  const [endsOn, setEndsOn] = useState<Date | null>(parseDay(existing?.endsOn));
  const [travellers, setTravellers] = useState(existing?.travellers ?? 2);
  const [party, setParty] = useState<Party>((existing?.party as Party | null) ?? partyFor(existing?.travellers ?? 2));
  const partyInfo = PARTY.find((p) => p.id === party) ?? PARTY[1];
  const groupSized = party === 'family' || party === 'friends';
  const [pace, setPace] = useState<Pace>((existing?.pace as Pace) ?? 'balanced');
  const [budget, setBudget] = useState<BudgetLevel>((existing?.budget as BudgetLevel) ?? 'mid');
  const [interests, setInterests] = useState<string[]>(parseInterests(existing?.interests));
  const [collections, setCollections] = useState<string[]>(
    existing ? parseCollectionIds(existing.collectionIds) : params.collection ? [params.collection] : [],
  );
  const [note, setNote] = useState(existing?.note ?? '');
  const [occasion, setOccasion] = useState<string | null>(existing?.occasion ?? null);
  const [ideas, setIdeas] = useState<DestinationIdea[] | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const aiBlocked = useAiBlocked();
  const [editingName, setEditingName] = useState(false);

  // A collection made from the "New collection" chip comes back selected.
  const known = useRef(new Set(boards.map((b) => b.id)));
  useFocusEffect(
    useCallback(() => {
      const fresh = linkBoardRepo.all();
      const added = fresh.filter((b) => !known.current.has(b.id)).map((b) => b.id);
      known.current = new Set(fresh.map((b) => b.id));
      setBoards(fresh);
      if (added.length) setCollections((c) => [...c, ...added]);
    }, []),
  );

  const autoName = place.trim() ? `${place.trim()} trip` : fromCollection ? fromCollection.name : '';
  const shownName = name || autoName;
  const badDates = Boolean(startsOn && endsOn && endsOn.getTime() < startsOn.getTime());
  const canSave = shownName.trim().length > 0 && !badDates;
  const length = startsOn ? tripDays(toDay(startsOn), endsOn ? toDay(endsOn) : null) : null;
  const presets = useMemo(() => datePresets(), []);

  function save() {
    if (!canSave) return;
    const fields = {
      name: shownName.trim(),
      place: place.trim() || null,
      startsOn: startsOn ? toDay(startsOn) : null,
      endsOn: startsOn && endsOn ? toDay(endsOn) : null,
      travellers,
      party,
      occasion,
      pace,
      budget,
      interests: interests.join(' ') || null,
      collectionIds: serialiseCollectionIds(collections),
      note: note.trim() || null,
    };
    if (existing) {
      tripRepo.update(existing.id, fields);
      closeModal();
    } else {
      const trip = tripRepo.create(fields);
      // Straight to the trip, where the plan is one tap away. Close the sheet
      // first: pushing from inside it would open the trip inside the sheet.
      closeModal();
      setTimeout(() => router.push(`/mini/trips/trip?id=${trip.id}`), 350);
    }
  }

  async function suggest() {
    setSuggesting(true);
    const result = await suggestDestinations({
      startsOn: startsOn ? toDay(startsOn) : null,
      endsOn: startsOn && endsOn ? toDay(endsOn) : null,
      travellers,
      party,
      occasion,
      pace,
      budget,
      interests,
      note: note.trim() || null,
    });
    setSuggesting(false);
    if (result.ok) setIdeas(result.ideas);
    else Alert.alert('No suggestions this time', result.error);
  }

  function addHint(hint: string) {
    const current = note.trim();
    if (current.toLowerCase().includes(hint.toLowerCase())) return;
    setNote(current ? `${current.replace(/[.,;]\s*$/, '')}, ${hint.toLowerCase()}` : hint);
  }

  const chip = (label: string, selected: boolean, onPress: () => void, icon?: IconName) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radius.pill,
        backgroundColor: selected ? colors.accentSoft : colors.surface,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.hairlineStrong,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      {icon ? <Ionicons name={icon} size={15} color={selected ? colors.accentInk : colors.inkSecondary} /> : null}
      <Text variant="small" color={selected ? colors.accentInk : colors.ink} style={{ fontWeight: selected ? '800' : '600' }}>
        {label}
      </Text>
    </Pressable>
  );

  const optionCards = <T extends string>(
    cards: readonly { id: T; label: string; icon: IconName; line: string }[],
    value: T,
    onChange: (v: T) => void,
  ) => (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      {cards.map((c) => {
        const on = c.id === value;
        return (
          <Pressable
            key={c.id}
            onPress={() => onChange(c.id)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${c.label}, ${c.line}`}
            style={({ pressed }) => ({
              flex: 1,
              gap: 4,
              padding: space.md,
              borderRadius: radius.md,
              backgroundColor: on ? colors.accentSoft : colors.surfaceSunken,
              borderWidth: on ? 2 : 1,
              borderColor: on ? colors.accent : 'transparent',
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Ionicons name={c.icon} size={20} color={on ? colors.accentInk : colors.inkSecondary} />
            <Text variant="small" color={on ? colors.accentInk : colors.ink} style={{ fontWeight: '800' }}>
              {c.label}
            </Text>
            <Text variant="caption" tone="secondary" numberOfLines={2}>
              {c.line}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={closeModal}
      title={existing ? 'Edit trip' : 'Plan a trip'}
      eyebrow={fromCollection && !existing ? `With ${fromCollection.name}` : undefined}
      icon="airplane-outline"
      iconColor={TRIPS_COLOR}
      footer={
        <GradientButton
          label={existing ? 'Save trip' : place.trim() ? `Plan ${place.trim()}` : 'Create trip'}
          icon={existing ? 'checkmark' : 'sparkles-outline'}
          disabled={!canSave}
          onPress={save}
        />
      }
    >
      <Step n={1} title="Where to">
      {/* Where — the one thing the planner needs. */}
      <View style={{ gap: space.sm }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            paddingHorizontal: space.lg,
            borderRadius: radius.lg,
            backgroundColor: colors.surface,
            borderWidth: 1.5,
            borderColor: place.trim() ? colors.accent : colors.hairlineStrong,
          }}
        >
          <Ionicons name="location" size={22} color={place.trim() ? colors.accentInk : colors.inkMuted} />
          <TextInput
            value={place}
            onChangeText={setPlace}
            placeholder="A town, a country, anywhere"
            placeholderTextColor={colors.inkFaint}
            autoFocus={!existing && !fromCollection && !params.place}
            autoCapitalize="words"
            returnKeyType="done"
            accessibilityLabel="Where to"
            style={{ flex: 1, paddingVertical: space.lg, fontSize: 20, fontWeight: '700', color: colors.ink }}
          />
          {place ? (
            <Pressable onPress={() => setPlace('')} hitSlop={10} accessibilityLabel="Clear place">
              <Ionicons name="close-circle" size={20} color={colors.inkMuted} />
            </Pressable>
          ) : null}
        </View>
        {!place.trim() ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.sm, paddingRight: space.lg }}>
            {POPULAR_PLACES.map((p) => chip(p, false, () => setPlace(p), 'location-outline'))}
          </ScrollView>
        ) : null}
        {!place.trim() && !aiBlocked ? (
          <View style={{ gap: space.sm }}>
            <Pressable
              onPress={() => void suggest()}
              disabled={suggesting}
              accessibilityRole="button"
              accessibilityLabel="Not sure where? Suggest places for me"
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.sm,
                padding: space.md,
                borderRadius: radius.md,
                backgroundColor: pressed ? colors.surfaceSunken : colors.accentSoft,
              })}
            >
              {suggesting ? <ActivityIndicator size="small" color={colors.accentInk} /> : <Ionicons name="sparkles" size={18} color={colors.accentInk} />}
              <View style={{ flex: 1 }}>
                <Text variant="small" color={colors.accentInk} style={{ fontWeight: '800' }}>
                  {suggesting ? 'Finding places for you…' : ideas ? 'Suggest again' : 'Not sure where? Suggest places'}
                </Text>
                <Text variant="caption" tone="secondary">
                  Pick the occasion and what you enjoy below first for better ideas.
                </Text>
              </View>
            </Pressable>
            {ideas?.map((idea) => (
              <Pressable
                key={idea.place}
                onPress={() => {
                  setPlace(idea.place);
                  setIdeas(null);
                }}
                accessibilityRole="button"
                accessibilityLabel={`${idea.place}. ${idea.why}`}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                  padding: space.md,
                  borderRadius: radius.md,
                  backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
                  borderWidth: 1,
                  borderColor: colors.hairline,
                })}
              >
                <Ionicons name="location" size={20} color={colors.accentInk} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="bodyStrong">{idea.place}</Text>
                  <Text variant="caption" tone="secondary" numberOfLines={2}>
                    {[idea.bestFor, idea.why].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Ionicons name="add-circle-outline" size={20} color={colors.accentInk} />
              </Pressable>
            ))}
          </View>
        ) : null}
        {!place.trim() ? null : editingName ? (
          <Field label="Trip name" value={shownName} onChangeText={setName} placeholder="Ella in December" autoFocus />
        ) : (
          <Pressable
            onPress={() => setEditingName(true)}
            accessibilityRole="button"
            accessibilityLabel={`Trip name ${shownName}. Rename`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.xs }}
          >
            <Text variant="small" tone="secondary">
              {`Saved as “${shownName}”`}
            </Text>
            <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
              Rename
            </Text>
          </Pressable>
        )}
      </View>

      </Step>

      <Step n={2} title="When" aside={length ? `${length} ${length === 1 ? 'day' : 'days'}` : undefined}>
      {/* When. */}
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {chip(
            'Not sure yet',
            !startsOn,
            () => {
              setStartsOn(null);
              setEndsOn(null);
            },
            'help-circle-outline',
          )}
          {presets.map((p) =>
            chip(
              p.label,
              Boolean(startsOn && endsOn && toDay(startsOn) === toDay(p.start) && toDay(endsOn) === toDay(p.end)),
              () => {
                setStartsOn(p.start);
                setEndsOn(p.end);
              },
              'calendar-outline',
            ),
          )}
          {chip('Pick dates', false, () => {
            if (!startsOn) setStartsOn(new Date());
          }, 'create-outline')}
        </View>
        {startsOn ? (
          <View style={{ gap: space.sm }}>
            <View style={{ gap: space.sm }}>
              <DatePickerField label="From" value={startsOn} onChange={setStartsOn} allowFuture />
              <DatePickerField label="Until" value={endsOn ?? startsOn} onChange={setEndsOn} allowFuture />
              <Text variant="caption" tone="secondary">
                {formatTripDates(toDay(startsOn), endsOn ? toDay(endsOn) : null)}
              </Text>
            </View>
          </View>
        ) : (
          <Text variant="caption" tone="muted" style={{ paddingHorizontal: space.xs }}>
            No dates is fine — it goes under Someday, and the planner picks a sensible length.
          </Text>
        )}
        {badDates ? (
          <Text variant="caption" color={colors.danger}>
            The end date is before the start.
          </Text>
        ) : null}
      </View>

      </Step>

      <Step n={3} title="Who's going">
      {/* Who and how. */}
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {PARTY.map((p) => {
            const on = p.id === party;
            return (
              <Pressable
                key={p.label}
                onPress={() => {
                  setParty(p.id);
                  // Keep a group size already set; otherwise start at the typical one.
                  if (p.id === 'solo' || p.id === 'couple' || travellers < 3) setTravellers(p.count);
                }}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={({ pressed }) => ({
                  flex: 1,
                  flexBasis: 0,
                  minWidth: 0,
                  alignItems: 'center',
                  gap: 4,
                  paddingVertical: space.md,
                  borderRadius: radius.md,
                  backgroundColor: on ? colors.accentSoft : colors.surfaceSunken,
                  borderWidth: on ? 2 : 1,
                  borderColor: on ? colors.accent : 'transparent',
                  opacity: pressed ? 0.85 : 1,
                })}
              >
                <Ionicons name={p.icon} size={20} color={on ? colors.accentInk : colors.inkSecondary} />
                <Text variant="caption" color={on ? colors.accentInk : colors.ink} style={{ fontWeight: '700' }}>
                  {p.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {groupSized ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.xs }}>
            <Stepper
              icon="remove"
              label="Fewer people"
              disabled={travellers <= partyInfo.min}
              onPress={() => setTravellers((n) => Math.max(partyInfo.min, n - 1))}
            />
            <Text variant="figureLarge" style={{ minWidth: 28, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
              {travellers}
            </Text>
            <Stepper icon="add" label="More people" disabled={travellers >= 20} onPress={() => setTravellers((n) => Math.min(20, n + 1))} />
            <Text variant="small" tone="secondary">
              {`${travellers} people`}
            </Text>
          </View>
        ) : (
          <Text variant="caption" tone="muted" style={{ paddingHorizontal: space.xs }}>
            {party === 'solo' ? 'Just you.' : 'The two of you.'}
          </Text>
        )}
      </View>

      </Step>

      <Step n={4} title="What's the occasion" optional>
      {/* The occasion — one tap, and it changes the whole plan. */}
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {OCCASIONS.map((o) => chip(o.label, occasion === o.id, () => setOccasion(occasion === o.id ? null : o.id), o.icon as IconName))}
        </View>
      </View>

      </Step>

      <Step n={5} title="What you enjoy" aside={interests.length ? `${interests.length} picked` : 'Pick any'}>
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {INTERESTS.map((i) =>
            chip(
              i.label,
              interests.includes(i.id),
              () => setInterests(interests.includes(i.id) ? interests.filter((x) => x !== i.id) : [...interests, i.id]),
              i.icon as IconName,
            ),
          )}
        </View>
      </View>

      </Step>

      <Step n={6} title="Pace and budget">
      <View style={{ gap: space.sm }}>
        <Label>PACE</Label>
        {optionCards(PACE_CARDS, pace, setPace)}
      </View>

      <View style={{ gap: space.sm }}>
        <Label>BUDGET</Label>
        {optionCards(BUDGET_CARDS, budget, setBudget)}
      </View>

      </Step>

      <Step n={7} title="Tell the planner" optional>
      {/* In their own words — the planner follows this closely. */}
      <View style={{ gap: space.sm }}>
        <Field
          label="In your own words"
          value={note}
          onChangeText={setNote}
          placeholder="First trip with our baby, love tea estates, train from Kandy on day 1…"
          multiline
        />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {PLANNER_HINTS.map((h) => (
            <Pressable
              key={h}
              onPress={() => addHint(h)}
              accessibilityRole="button"
              accessibilityLabel={`Add: ${h}`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 3,
                paddingHorizontal: space.sm,
                paddingVertical: 5,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderStyle: 'dashed',
                borderColor: colors.hairlineStrong,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Ionicons name="add" size={13} color={colors.inkSecondary} />
              <Text variant="caption" tone="secondary" style={{ fontWeight: '600' }}>
                {h}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      </Step>

      <Step n={8} title="Plan around saved links" optional>
      <CollectionPicker
        hideLabel
        boards={boards}
        links={links}
        value={collections}
        onChange={setCollections}
        onNew={() => router.push('/mini/links/board-edit?kind=trip')}
      />
      </Step>



    </BottomSheet>
  );
}

function Stepper({ icon, label, disabled, onPress }: { icon: IconName; label: string; disabled: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
        borderWidth: 1,
        borderColor: colors.hairlineStrong,
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Ionicons name={icon} size={16} color={colors.ink} />
    </Pressable>
  );
}

/**
 * One step of the form: a numbered card, so the order reads at a glance —
 * where, when, who, then the details that make the plan fit.
 */
function Step({
  n,
  title,
  aside,
  optional = false,
  children,
}: {
  n: number;
  title: string;
  aside?: string;
  optional?: boolean;
  children: React.ReactNode;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <Surface>
      <View style={{ gap: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: radius.pill,
              backgroundColor: colors.accentSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '800' }}>
              {n}
            </Text>
          </View>
          <Text variant="heading" style={{ flex: 1 }}>
            {title}
          </Text>
          {aside ? (
            <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700' }}>
              {aside}
            </Text>
          ) : optional ? (
            <Text variant="caption" tone="muted">
              Optional
            </Text>
          ) : null}
        </View>
        {children}
      </View>
    </Surface>
  );
}
