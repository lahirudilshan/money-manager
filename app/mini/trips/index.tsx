import { useRouter } from 'expo-router';
import React, { useEffect, useMemo } from 'react';
import { Alert, View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { GradientButton, Label, Text } from '~/shared/components/ui';
import { tripRepo } from '~/db/repositories/trips';
import type { Trip } from '~/db/schema';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { groupTrips } from '~/features/trips/logic/trips';
import { TripCard, useTripsData } from '~/features/trips/components/TripParts';
import { TripsWelcome } from '~/features/trips/components/TripsWelcome';
import { migrateTripBoards } from '~/features/trips/services/planner';

/**
 * The Trip planner: every trip, grouped by when it is — happening now, coming
 * up, someday (no dates yet), and past.
 */
export default function TripsHome() {
  const { space } = useTheme();
  const router = useRouter();
  const { trips, boards, links, reload } = useTripsData();
  const linkCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of links) if (l.boardId) m.set(l.boardId, (m.get(l.boardId) ?? 0) + 1);
    return m;
  }, [links]);

  // Trips planned on a collection before the planner was its own add-on.
  useEffect(() => {
    if (migrateTripBoards() > 0) reload();
  }, [reload]);

  const groups = useMemo(() => groupTrips(trips), [trips]);

  function actions(trip: Trip) {
    Alert.alert(trip.name, undefined, [
      { text: 'Open', onPress: () => router.push(`/mini/trips/trip?id=${trip.id}`) },
      { text: 'Edit trip', onPress: () => router.push(`/mini/trips/edit?id=${trip.id}`) },
      {
        text: trip.pinned ? 'Unpin' : 'Pin to top',
        onPress: () => {
          tripRepo.update(trip.id, { pinned: !trip.pinned });
          reload();
        },
      },
      {
        text: 'Delete trip',
        style: 'destructive',
        onPress: () =>
          Alert.alert(`Delete "${trip.name}"?`, 'Its plan goes too. Your collections and links stay.', [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Delete',
              style: 'destructive',
              onPress: () => {
                tripRepo.remove(trip.id);
                reload();
              },
            },
          ]),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  const section = (label: string, list: Trip[]) =>
    list.length ? (
      <View style={{ gap: space.sm }}>
        <Label>{label}</Label>
        {list.map((t) => (
          <TripCard
            key={t.id}
            trip={t}
            links={links}
            onPress={() => router.push(`/mini/trips/trip?id=${t.id}`)}
            onLongPress={() => actions(t)}
          />
        ))}
      </View>
    ) : null;

  return (
    <Screen
      title="Trips"
      onBack={() => router.back()}
      footer={<GradientButton label="Plan a trip" icon="add" onPress={() => router.push('/mini/trips/edit')} />}
    >
      {trips.length === 0 ? (
        <TripsWelcome
          travelCollections={boards.filter((b) => b.kind === 'trip')}
          linkCounts={linkCounts}
          onPlace={(place) => router.push(`/mini/trips/edit?place=${encodeURIComponent(place)}`)}
          onCollection={(id) => router.push(`/mini/trips/edit?collection=${id}`)}
          onCustom={() => router.push('/mini/trips/edit')}
        />
      ) : (
        <>
          {section('HAPPENING NOW', groups.now)}
          {section('COMING UP', groups.upcoming)}
          {section('SOMEDAY', groups.someday)}
          {section('PAST TRIPS', groups.past)}
          <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
            Long press a trip to edit, pin or delete it.
          </Text>
        </>
      )}
    </Screen>
  );
}
