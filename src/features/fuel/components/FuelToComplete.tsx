import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Button, Divider, Label, Row, Surface, Text } from '~/shared/components/ui';
import { applyFuelChoice, pendingFuelCharges, skipFuelCharge } from '~/features/fuel/services/fuelCharges';
import { isDistantMatch } from '~/features/fuel/logic/fuelCharge';
import { formatMoney } from '~/shared/lib/money';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

const FIRST_SHOWN = 3;
const shortDate = (date: Date) => date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** Fuel payments logged as transactions, waiting for their meter and litres. */
export function FuelToComplete() {
  const router = useRouter();
  const { space } = useTheme();
  const vehicles = useAppSelector((s) => s.vehicles);
  const history = useAppSelector((s) => s.history);
  const { refreshBoard, refreshMiniAppData } = useAppActions();
  const [all, setAll] = useState(false);
  const charges = useMemo(() => pendingFuelCharges(), [vehicles, history]);

  if (charges.length === 0) return null;

  const done = () => {
    refreshBoard();
    refreshMiniAppData();
  };

  return (
    <View style={{ gap: space.sm }}>
      <Label>{`TO COMPLETE · ${charges.length}`}</Label>
      <Text variant="caption" tone="secondary">
        Fuel payments from your transactions. Until these are done, km/L can be off.
      </Text>
      <Surface padded={false}>
        {(all ? charges : charges.slice(0, FIRST_SHOWN)).map(({ transaction, amountMinor, match }, i) => {
          const vehicle = vehicles.find((v) => v.id === transaction.vehicleId);
          const owner = match ? vehicles.find((v) => v.id === match.vehicleId) : undefined;
          const distant = match ? isDistantMatch(transaction.date, match) : false;
          const link = () => {
            if (!match) return;
            applyFuelChoice(transaction.id, { vehicleId: match.vehicleId, linkFillId: match.id });
            done();
          };
          return (
            <View key={transaction.id}>
              {i > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
              <View style={{ gap: space.sm, padding: space.lg }}>
                {/* Tap the payment itself to see the whole transaction. */}
                <Pressable
                  accessibilityRole="button"
                  accessibilityHint="Opens the transaction"
                  onPress={() => router.push(`/subcategory/${transaction.subcategoryId}?txn=${transaction.id}`)}
                  style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                >
                  <Row justify="space-between" align="center" gap={space.sm}>
                    <View style={{ flex: 1 }}>
                      <Text variant="bodyStrong" numberOfLines={1}>
                        {transaction.name === 'SMS transaction' ? 'Fuel payment' : transaction.name}
                      </Text>
                      <Text variant="caption" tone="secondary">
                        {`${shortDate(transaction.date)} · ${vehicle?.name ?? 'No vehicle yet'}`}
                      </Text>
                    </View>
                    <Text variant="figure">{formatMoney(amountMinor)}</Text>
                  </Row>
                </Pressable>
                {match ? (
                  <>
                    <Text variant="caption" tone="secondary">
                      {distant
                        ? `Check this one: a ${match.litres} L fill-up${owner ? ` for ${owner.name}` : ''} has the same cost, but is dated ${shortDate(match.filledAt)}. It may be a different fill-up.`
                        : `Looks like the ${match.litres} L${owner ? ` for ${owner.name}` : ''} you logged on ${shortDate(match.filledAt)}.`}
                    </Text>
                    <Button
                      label={distant ? 'Check and link' : 'Link that fill-up'}
                      icon={distant ? 'alert-circle-outline' : 'link-outline'}
                      variant="secondary"
                      size="sm"
                      onPress={() =>
                        distant
                          ? Alert.alert(
                              'Same fill-up?',
                              `Paid on ${shortDate(transaction.date)}, but the fill-up is dated ${shortDate(match.filledAt)}. Link only if it is the same one.`,
                              [
                                { text: 'Cancel', style: 'cancel' },
                                { text: 'Link', onPress: link },
                              ],
                            )
                          : link()
                      }
                    />
                  </>
                ) : null}
                <Row gap={space.sm}>
                  <Button
                    label={match ? 'It is a new fill-up' : 'Add meter and litres'}
                    icon="create-outline"
                    variant={match ? 'ghost' : 'secondary'}
                    size="sm"
                    style={{ flex: 1 }}
                    onPress={() =>
                      router.push(vehicles.length ? `/mini/fuel/entry?txn=${transaction.id}` : '/mini/fuel/vehicle')
                    }
                  />
                  <Button
                    label="Not a fill-up"
                    variant="ghost"
                    size="sm"
                    onPress={() =>
                      Alert.alert('Not a fill-up?', 'It stays as a transaction and leaves this list. Choose a vehicle on the transaction to bring it back.', [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Not a fill-up',
                          onPress: () => {
                            skipFuelCharge(transaction.id);
                            done();
                          },
                        },
                      ])
                    }
                  />
                </Row>
              </View>
            </View>
          );
        })}
      </Surface>
      {charges.length > FIRST_SHOWN ? (
        <Button label={all ? 'Show fewer' : `Show all ${charges.length}`} variant="ghost" size="sm" onPress={() => setAll((v) => !v)} />
      ) : null}
    </View>
  );
}
