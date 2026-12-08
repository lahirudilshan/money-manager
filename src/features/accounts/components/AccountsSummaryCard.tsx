import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo } from 'react';
import { Pressable, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Label, Row, Text } from '~/shared/components/ui';
import { formatMoney, type Minor } from '~/shared/lib/money';
import type { AccountsSummary } from '~/features/accounts/logic/accountsSummary';
import { HERO_GRADIENTS, ON_GRADIENT } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { selectFxCurrencies, selectLoanViews, useAppSelector, useAppStore } from '~/store/useAppStore';

/**
 * The Accounts screen's one money card — only what matters, read top to bottom:
 *
 *   TOTAL BALANCE                       [! Partly set]
 *   LKR 2,855,642
 *   LKR 1.5M · USD 6,619 ≈ 2.2M
 *   ───────────────────────────────────────────────
 *   After bills 2.5M | You owe 11.3M | Net worth −8.4M
 *   [Loans 11.2M ›]  [USD salary ›]
 *
 * It wears the Accounts tab's own gradient (HERO_GRADIENTS.accounts): every
 * tab's top card shares the look, each in its own colour.
 * Net worth used to be a second card repeating the total as "You have"; it is
 * one figure here now, beside the two it is made from.
 */
export function AccountsSummaryCard({
  summary,
  homeCurrency,
  accountCount,
}: {
  summary: AccountsSummary;
  homeCurrency: string;
  accountCount: number;
}) {
  const { radius, space, shadow, mode } = useTheme();
  const router = useRouter();
  const loans = useAppSelector((s) => s.loans);
  const loanViews = useMemo(() => selectLoanViews(useAppStore.getState()), [loans]); // eslint-disable-line react-hooks/exhaustive-deps
  const history = useAppSelector((s) => s.history);
  const cards = useAppSelector((s) => s.cards);
  const fx = useMemo(() => {
    const found = selectFxCurrencies(useAppStore.getState());
    // A two-currency account with nothing recorded yet still gets the way in.
    const declared = cards.map((c) => c.foreignCurrency?.trim().toUpperCase()).filter((c): c is string => Boolean(c));
    return [...new Set([...found, ...declared])];
  }, [history, cards]); // eslint-disable-line react-hooks/exhaustive-deps

  const home = homeCurrency.toUpperCase();
  const compact = (minor: Minor, currency = home) => formatMoney(minor, { currency, compact: true });
  // The sign on the number ("LKR -8.4M"); small print drops the code the headline already gave.
  const signed = (minor: Minor) => compact(minor);
  const bare = (minor: Minor) => formatMoney(minor, { currency: home, compact: true, showCurrency: false });
  const noneSet = summary.totalMinor === null;
  const exact = summary.notSet === 0;
  const afterBills = summary.afterBillsMinor;
  const loansLeft = loanViews.reduce((n, v) => n + Math.max(0, v.remainingMinor), 0);
  const owed = summary.cardsOwedMinor + loansLeft;
  const net = summary.totalMinor == null ? null : summary.totalMinor - owed;
  // What the foreign salary account holds now, in its own currency.
  const fxHeld = summary.byCurrency.find((c) => fx.length > 0 && c.currency === fx[0]) ?? null;

  // Each currency in its own money, on one quiet line — the headline, checkable.
  const perCurrency =
    summary.byCurrency.length > 1
      ? summary.byCurrency
          .map((c) =>
            c.currency === home
              ? compact(c.totalMinor, c.currency)
              : `${compact(c.totalMinor, c.currency)}${c.rate == null ? ' (no rate)' : ` ≈ ${compact(Math.round(c.totalMinor * c.rate))}`}`,
          )
          .join('  ·  ')
      : null;

  return (
    <View style={[{ borderRadius: radius.lg }, shadow.lifted]}>
      <View style={{ borderRadius: radius.lg, overflow: 'hidden' }}>
        <LinearGradient colors={HERO_GRADIENTS.accounts[mode]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
          <View style={{ padding: space.lg, gap: space.xs }}>
            <Row justify="space-between" align="center">
              <Label color={ON_GRADIENT.soft}>TOTAL BALANCE</Label>
              {!exact ? (
                <Row gap={4} align="center">
                  <Ionicons name="alert-circle" size={13} color={ON_GRADIENT.warning} />
                  <Text variant="caption" color={ON_GRADIENT.warning} style={{ fontWeight: '700' }}>
                    {noneSet ? 'Not set' : `${summary.notSet} not set`}
                  </Text>
                </Row>
              ) : (
                <Text variant="caption" color={ON_GRADIENT.soft}>
                  {`${accountCount} account${accountCount === 1 ? '' : 's'}`}
                </Text>
              )}
            </Row>
            {noneSet ? (
              <Text variant="small" color={ON_GRADIENT.soft}>
                Open each account and tap "Use bank's balance" to see your total.
              </Text>
            ) : (
              <>
                <Text
                  variant="display"
                  color={ON_GRADIENT.ink}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.6}
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {formatMoney(summary.totalMinor!, { currency: home })}
                </Text>
                {perCurrency ? (
                  <Text variant="small" color={ON_GRADIENT.soft} numberOfLines={1} style={{ fontVariant: ['tabular-nums'] }}>
                    {perCurrency}
                  </Text>
                ) : null}
              </>
            )}
          </View>

          {/* The three figures that answer "how am I doing". */}
          <View
            style={{
              flexDirection: 'row',
              borderTopWidth: 1,
              borderTopColor: ON_GRADIENT.rule,
              paddingVertical: space.md,
            }}
          >
            <Stat
              label="After bills"
              value={afterBills === null ? 'Not set' : signed(afterBills)}
              hint={`${bare(summary.toPayMinor)} bills left`}
              color={afterBills !== null && afterBills < 0 ? ON_GRADIENT.negative : undefined}
              muted={afterBills === null}
            />
            <Stat
              label="You owe"
              value={compact(owed)}
              hint={
                owed > 0
                  ? summary.cardsOwedMinor > 0 && loansLeft > 0
                    ? 'Loans + cards'
                    : loansLeft > 0
                      ? 'Loans'
                      : 'Cards'
                  : 'No debts'
              }
              divider
            />
            <Stat
              label="Net worth"
              value={net === null ? 'Not set' : signed(net)}
              hint={net !== null && net < 0 ? 'Owe more than held' : 'Held minus owed'}
              color={net !== null && net < 0 ? ON_GRADIENT.negative : net !== null ? ON_GRADIENT.positive : undefined}
              muted={net === null}
              divider
            />
          </View>

          {/* The ways in: one row each, a soft icon tile and the figure that matters. */}
          <View style={{ borderTopWidth: 1, borderTopColor: ON_GRADIENT.rule }}>
            <LinkRow
              icon="cash-outline"
              tint={ON_GRADIENT.ink}
              wash={ON_GRADIENT.glass}
              title="Loans"
              detail={
                loanViews.length === 0
                  ? 'None added'
                  : `${loanViews.length} ${loanViews.length === 1 ? 'loan' : 'loans'} to repay`
              }
              figure={loanViews.length === 0 ? null : compact(loansLeft)}
              figureHint="left"
              onPress={() => router.push('/loans')}
            />
            {fx.length > 0 ? (
              <LinkRow
                icon="swap-horizontal"
                tint={ON_GRADIENT.ink}
                wash={ON_GRADIENT.glass}
                title={`${fx.join(' / ')} salary`}
                detail="What came in, rates you got"
                figure={fxHeld ? compact(fxHeld.totalMinor, fxHeld.currency) : null}
                figureHint="held"
                onPress={() =>
                  router.push({
                    pathname: '/conversions',
                    params: { currency: fx[0] },
                  })
                }
                divider
              />
            ) : null}
          </View>
        </LinearGradient>
      </View>
    </View>
  );
}

function Stat({
  label,
  value,
  hint,
  color,
  muted,
  divider,
}: {
  label: string;
  value: string;
  hint: string;
  color?: string;
  muted?: boolean;
  divider?: boolean;
}) {
  const { space } = useTheme();
  return (
    <View
      style={{
        flex: 1,
        paddingHorizontal: space.md,
        gap: 2,
        borderLeftWidth: divider ? 1 : 0,
        borderLeftColor: ON_GRADIENT.rule,
      }}
    >
      <Text variant="caption" color={ON_GRADIENT.soft} numberOfLines={1}>
        {label}
      </Text>
      <Text
        variant="figure"
        color={muted ? ON_GRADIENT.faint : (color ?? ON_GRADIENT.ink)}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {value}
      </Text>
      <Text variant="caption" color={ON_GRADIENT.faint}>
        {hint}
      </Text>
    </View>
  );
}

/** A full-width way out of the card: soft tile, title + detail, figure, chevron. */
function LinkRow({
  icon,
  tint,
  wash,
  title,
  detail,
  figure,
  figureHint,
  onPress,
  divider,
}: {
  icon: 'cash-outline' | 'swap-horizontal';
  tint: string;
  wash: string;
  title: string;
  detail: string;
  figure: string | null;
  figureHint: string;
  onPress: () => void;
  divider?: boolean;
}) {
  const { radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${detail}${figure ? `, ${figure} ${figureHint}` : ''}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        borderTopWidth: divider ? 1 : 0,
        borderTopColor: ON_GRADIENT.rule,
        backgroundColor: pressed ? ON_GRADIENT.glass : 'transparent',
      })}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: radius.md,
          backgroundColor: wash,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name={icon} size={18} color={tint} />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="bodyStrong" color={ON_GRADIENT.ink}>
          {title}
        </Text>
        <Text variant="caption" color={ON_GRADIENT.soft}>
          {detail}
        </Text>
      </View>
      {figure ? (
        <View style={{ alignItems: 'flex-end', gap: 1 }}>
          <Text variant="figure" color={ON_GRADIENT.ink} style={{ fontVariant: ['tabular-nums'] }}>
            {figure}
          </Text>
          <Text variant="caption" color={ON_GRADIENT.soft}>
            {figureHint}
          </Text>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={ON_GRADIENT.soft} />
    </Pressable>
  );
}
