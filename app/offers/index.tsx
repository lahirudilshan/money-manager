import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Offer } from '~/db/schema';
import { OfferRow, OfferSheet } from '~/features/offers/components/OfferParts';
import { isLive, sortOffers } from '~/features/offers/logic/offers';
import { FilterChip, FilterRow } from '~/shared/components/FilterChip';
import { AppHeader, Empty, Text } from '~/shared/components/ui';
import { requestNotificationPermission } from '~/shared/lib/notifications';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useAppActions, useAppSelector } from '~/store/useAppStore';

/**
 * Offers — shop and card promotions Smart Detect read from your messages.
 *
 * "For you" first: offers for a bank you have an account with, or at a shop
 * you have paid. The bell asks for a reminder the day before it ends.
 */
export default function OffersScreen() {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const offers = useAppSelector((s) => s.offers);
  const { saveOffer, dismissOffer } = useAppActions();
  const [filter, setFilter] = useState<'forYou' | 'all'>('forYou');
  const [openId, setOpenId] = useState<string | null>(null);

  const live = useMemo(() => sortOffers(offers.filter((o) => isLive(o))), [offers]);
  const forYouCount = live.filter((o) => o.forYou).length;
  const shown = filter === 'forYou' && forYouCount > 0 ? live.filter((o) => o.forYou) : live;
  const open = offers.find((o) => o.id === openId) ?? null;

  const toggleRemind = async (offer: Offer) => {
    const on = !offer.savedAt;
    // Asked here, when the user wants a reminder — never out of the blue —
    // and before saving, so the reminder is scheduled with permission in hand.
    if (on) await requestNotificationPermission();
    saveOffer(offer.id, on);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <AppHeader title="Offers" onBack={() => router.back()} />
      <ScrollView
        contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + space.xxl, gap: space.md }}
        showsVerticalScrollIndicator={false}
      >
        {live.length === 0 ? (
          <Empty
            icon="pricetag-outline"
            title="No offers right now"
            message="When your bank or a shop texts you a promotion, Smart Detect keeps it here with its end date — and reminds you before it ends."
          />
        ) : (
          <>
            <FilterRow>
              <FilterChip
                label="For you"
                count={forYouCount}
                selected={filter === 'forYou' && forYouCount > 0}
                onPress={() => setFilter('forYou')}
              />
              <FilterChip label="All" count={live.length} selected={filter === 'all' || forYouCount === 0} onPress={() => setFilter('all')} />
            </FilterRow>
            <Text variant="caption" tone="muted">
              {filter === 'forYou' && forYouCount > 0
                ? 'For a bank you use or a shop you pay. Tap the bell to be reminded the day before it ends.'
                : 'Every offer from your messages, soonest ending first.'}
            </Text>
            {shown.map((offer) => (
              <OfferRow
                key={offer.id}
                offer={offer}
                onPress={() => setOpenId(offer.id)}
                onToggleRemind={() => void toggleRemind(offer)}
              />
            ))}
          </>
        )}
      </ScrollView>

      <OfferSheet
        offer={open}
        onClose={() => setOpenId(null)}
        onToggleRemind={(offer) => void toggleRemind(offer)}
        onHide={(offer) => {
          setOpenId(null);
          dismissOffer(offer.id);
        }}
      />
    </View>
  );
}
