import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { BottomSheet, Button, DetailRow, Divider, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { useCardSecrets } from '~/features/accounts/components/useCardSecrets';
import { formatMoney } from '~/shared/lib/money';
import {
  appliesToPeriod,
  effectiveAmount,
  formatPeriod,
  periodKey,
  resolveCardId,
} from '~/features/budget/logic/planning';
import type { Movement, MovementKind } from '~/features/accounts/logic/accountLedger';
import { accountLabel } from '~/shared/data/banks';
import { useBrand } from '~/shared/hooks/useBrand';
import { selectCardViews, selectCategoryViews, useAppStore } from '../../src/store/useAppStore';
import {
  accountCurrency,
  isForeignAccount,
} from '~/features/accounts/logic/accountCurrency';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * Full-screen account detail — opened from the dashboard's "money to move" list
 * and the Accounts screen. Shows the account's identity, its balance and
 * commitment, its stored details (number, branch, code), and the categories
 * that draw from it. Cards route here too but show number/CVV/expiry instead.
 */
export default function AccountDetailScreen() {
  const { colors, space } = useTheme();
  const closeModal = useModalClose();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const state = useAppStore();
  const homeCurrency = state.currency;

  const view = useMemo(
    () => selectCardViews(state).find((v) => v.card.id === id),
    [state, id],
  );
  const period = state.period;
  const currentPeriod = periodKey(new Date());
  /** Line names for the movement list's second row. */
  const lineNames = useMemo(
    () => new Map(state.subcategories.map((s) => [s.id, s.name])),
    [state.subcategories],
  );

  /*
   * `card` and everything derived from it are resolved BEFORE the `!view`
   * guard below, so every hook on this screen runs on every render.
   *
   * Deleting the account re-renders with `view` gone, and a hook sitting below
   * the guard would be skipped on exactly that render — React counted it on
   * the previous one and throws "Rendered fewer hooks than expected", so the
   * delete ends in a red screen instead of a closed sheet. The same shape was
   * crashing the subcategory sheet; see app/subcategory/[id].tsx.
   */
  const card = view?.card;
  const { secrets, revealed, toggle: toggleSecrets } = useCardSecrets(card);
  const brand = useBrand({ bankId: card?.bankId, bankName: card?.bankName });

  // Categories funded from this account, each with its bills and their
  // effective (actual-or-planned) amounts — so the detail shows *where the
  // money goes*, not just a list of names.
  const fundedCategories = useMemo(() => {
    // Nothing funds an account that no longer exists — see the note above the
    // guard about why this runs at all on that render.
    if (!card) return [];
    /*
     * Resolved per LEAF, matching `selectAccountTransfers`.
     *
     * Filtering on `category.cardId` alone was wrong in both directions,
     * because a bill can override the account its category names:
     *
     *   - it MISSED an account funded only by overrides. A category sitting on
     *     one account with its grocery bills pointed at another showed that
     *     second account as funding nothing at all — the section was empty
     *     while the dashboard was asking for real money to be moved there.
     *   - it INVENTED categories for the account named at category level even
     *     when every line inside had been pointed somewhere else.
     *
     * So each category is filtered down to the lines that actually resolve here
     * and dropped when none do, and the header total is the sum of those lines
     * rather than the category's whole summary — which would otherwise report
     * money that belongs to a different account.
     */
    return selectCategoryViews(state)
      .map((cv) => {
        const lines = cv.subcategories.filter((s) => {
          const raw = cv.rawSubcategories.find((r) => r.id === s.id);
          // A one-time cost from another month draws nothing this month.
          if (!appliesToPeriod(s, state.period)) return false;
          return resolveCardId(raw?.cardId, cv.category.cardId) === card.id;
        });

        return {
          id: cv.category.id,
          name: cv.category.name,
          color: cv.category.color,
          icon: cv.category.icon,
          totalMinor: lines.reduce((sum, s) => sum + effectiveAmount(s), 0),
          lines: lines.map((s) => ({
            id: s.id,
            name: s.name,
            amountMinor: effectiveAmount(s),
            /*
             * Whether the figure shown is REAL money rather than a plan.
             *
             * `!= null` alone is true for every ongoing line: a spending budget
             * reports its entry total, which is a real `0` before the month's
             * first receipt rather than the `null` a dated bill reports. So an
             * untouched grocery budget was tinted as though it had already been
             * spent. Requiring a non-zero figure makes the tint mean what it
             * looks like it means on both cadences.
             */
            isActual: (s.actualMinor ?? 0) > 0,
          })),
        };
      })
      .filter((cat) => cat.lines.length > 0);
  }, [state, card?.id]);

  /**
   * Every stored field, whether or not it holds anything.
   *
   * The blanks are shown on purpose: an account is only useful to the app once
   * these are filled — the last four digits are what let a bank SMS match this
   * account at all — so a visible "Not set" is a prompt to go and add it. Hiding
   * empty rows made a half-configured account look complete.
   *
   * Empty reads as "Not set" rather than an em-dash, which is ambiguous between
   * "nothing here" and "not applicable".
   */
  const details = React.useMemo(() => {
    const rows: {
      label: string;
      value: string;
      empty: boolean;
      action?: { icon: 'eye-outline' | 'eye-off-outline'; onPress: () => void };
    }[] = [];

    // A deleted account has no fields to list — see the note above the guard.
    if (!card) return rows;

    /** One row, with the blank state handled in a single place. */
    const add = (
      label: string,
      value: string | null | undefined,
      action?: { icon: 'eye-outline' | 'eye-off-outline'; onPress: () => void },
    ) => {
      const filled = Boolean(value);
      rows.push({ label, value: filled ? value! : 'Not set', empty: !filled, action });
    };

    if (card.isCard) {
      // Sealed at rest; plaintext exists only after Face ID (useCardSecrets).
      const tail = card.last4 ? `•••• •••• •••• ${card.last4}` : '•••• •••• •••• ••••';
      add(
        'Card number',
        card.cardNumber ? (secrets?.cardNumber ?? tail) : null,
        card.cardNumber || card.cvv || card.expiry
          ? { icon: revealed ? 'eye-off-outline' : 'eye-outline', onPress: toggleSecrets }
          : undefined,
      );
      add('Expiry', card.expiry ? (secrets?.expiry ?? '•• / ••') : null);
      add('CVV', card.cvv ? (secrets?.cvv ?? '•••') : null);
    } else {
      /*
       * A dual-currency relationship names BOTH numbers, each with its currency.
       *
       * One row saying "Account number" is right for the ordinary account, and
       * actively misleading for a relationship holding two: it shows one of the
       * two numbers with nothing to say which currency it is, while the other —
       * the one a foreign salary actually lands in — is invisible. The labels
       * carry the currency so the pair reads as an answer to "which number is
       * my USD one", which is the question this page exists to settle.
       *
       * A bank that puts both currencies behind ONE number leaves the second
       * blank, and that case correctly falls back to the single unlabelled row:
       * there is only one number, and labelling it by currency would imply a
       * second exists.
       */
      const foreignCurrencyCode = card.foreignCurrency?.trim();
      const hasSeparateForeignNumber = Boolean(card.foreignAccountNumber?.trim());

      if (foreignCurrencyCode && hasSeparateForeignNumber) {
        add(
          `${accountCurrency(card, homeCurrency)} account`,
          card.accountNumber,
        );
        add(`${foreignCurrencyCode.toUpperCase()} account`, card.foreignAccountNumber);
      } else if (foreignCurrencyCode) {
        // One number, two currencies — said explicitly, because a lone
        // "Account number" row would hide that the USD side lives here too.
        add('Account number', card.accountNumber);
        add(
          'Also holds',
          `${foreignCurrencyCode.toUpperCase()} under the same number`,
        );
      } else {
        add('Account number', card.accountNumber);
      }

      add('Bank', card.bankName ?? brand.name);
      add('Branch', card.branch);
      add('Bank code', card.bankCode);
    }

    /*
     * Shown only when it is NOT the home currency.
     *
     * Every account was in the home currency before this column existed, and
     * for almost everyone still is — a "Currency: LKR" row on all of them is
     * noise that says nothing. It appears precisely when it carries
     * information: this account holds something different.
     */
    if (isForeignAccount(card, homeCurrency) && !card.foreignCurrency) {
      // Suppressed on a dual-currency account: the number rows above already
      // name a currency each, and a lone "Currency" row beside them reads as a
      // third, contradictory answer.
      add('Currency', accountCurrency(card, homeCurrency));
    }

    /*
     * The digits bank SMS quote — the field that makes auto-detection match
     * this account, so its absence is worth surfacing rather than hiding.
     *
     * Both tails when the account has two: they are what a message is matched
     * against, and a mismatch fails SILENTLY — the account simply never
     * recognises its own messages. Showing the digits the app is actually
     * looking for is what makes that checkable against a real text.
     */
    if (card.foreignLast4 && card.foreignLast4 !== card.last4) {
      add(
        `${accountCurrency(card, homeCurrency)} last 4`,
        card.last4 ? `••${card.last4}` : null,
      );
      add(
        `${(card.foreignCurrency ?? '').toUpperCase()} last 4`,
        `••${card.foreignLast4}`,
      );
    } else {
      add('Last 4 digits', card.last4 ? `••${card.last4}` : null);
    }

    return rows;
  }, [card, brand.name, revealed, secrets, toggleSecrets, homeCurrency]);

  /*
   * The guard sits below EVERY hook, which is what keeps the hook count equal
   * on the render where the account has just been deleted.
   */
  if (!view || !card) {
    return (
      <BottomSheet
        visible
        asRoute
        onClose={closeModal}
        title="Account"
        icon="card-outline"
        iconColor={colors.accent}
      >
        <Text variant="small" tone="muted">
          This account no longer exists.
        </Text>
      </BottomSheet>
    );
  }

  const label = accountLabel(card);
  const heldIn = accountCurrency(card, homeCurrency);
  // Bound here rather than read as `card.id` inside the closure: `card` is
  // optional until the guard above, and a hoisted `function` body is not
  // covered by that narrowing.
  const cardId = card.id;

  function confirmDelete() {
    Alert.alert(`Delete ${label.primary}?`, 'Categories pointing at it will need a new account.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          state.deleteCard(cardId);
          closeModal();
        },
      },
    ]);
  }

  return (
    <BottomSheet
      visible
      asRoute
      onClose={closeModal}
      title={label.primary}
      eyebrow={card.isCard ? 'Card' : 'Account'}
      /*
        The BANK'S mark, not a wallet glyph.

        This sheet is one specific account at one specific bank, and its header
        showed the same outline icon every account gets, tinted with the brand
        colour. Colour alone is a poor identifier here — half this catalog is a
        near-identical navy — while the logo is what the user recognises the
        account by everywhere else in the app, the Accounts list included.

        `icon` takes a node for exactly this case, and doing so opts out of the
        white tint the glyph path applies, which a multicolour logo needs.
      */
      /*
       * The mark FILLS the header tile — 40px, matching the tile's own size.
       *
       * At 30px it floated inside a 40px tile painted `iconColor`, so five
       * points of the bank's colour showed on every side and read as a thick
       * coloured ring around the logo rather than as the tile it actually is.
       * A white 40px chip covers the tile exactly, leaving the logo framed by
       * its own hairline the way it is everywhere else in the app.
       */
      icon={
        <BankLogo
          brand={brand}
          size={40}
          /*
           * A 1px hairline around the mark, since the logo now sits on white
           * with nothing behind it: a wordmark with white corners (most are)
           * would otherwise dissolve into the header. `BankSelectTile` frames
           * its chip the same way, with the same colour.
           */
          style={{ borderWidth: 1, borderColor: 'rgba(16,24,40,0.08)' }}
        />
      }
      iconColor={brand.color}
      scroll
      footer={
        <GradientButton
          label="Edit details"
          icon="create-outline"
          onPress={() => {
            /*
             * Straight to the Accounts screen's form, replacing this sheet —
             * not "close, then push": the close pops back onto an Accounts
             * screen that is already mounted, and the push then landed on it
             * without opening anything. The token makes a repeat request for
             * the same account count as new (see `req` in (tabs)/cards.tsx).
             */
            router.navigate(`/(tabs)/cards?edit=${card.id}&req=${Date.now()}`);
          }}
        />
      }
    >
        {/* What it holds, and the viewed month as a bank statement would read —
            to the cent, so it can be checked against the banking app.
            Accounts only: a payment card's limit is not money the user has. */}
        {!card.isCard ? (
          <View style={{ gap: space.sm }}>
            <Label>BALANCE</Label>
            <Surface style={{ gap: space.md }}>
              <View style={{ gap: 2 }}>
                <Text variant="caption" tone="muted">
                  Holds now
                </Text>
                <Text
                  variant="display"
                  color={view.balanceMinor < 0 ? colors.danger : colors.ink}
                >
                  {formatMoney(view.balanceMinor, { currency: heldIn, showDecimals: true })}
                </Text>
                {view.estimated ? (
                  /*
                   * Said out loud: no bank alert has ever stated this account's
                   * balance and none was typed, so the figure is worked out from
                   * the plan alone and can be well off.
                   */
                  <View style={{ gap: space.sm, paddingTop: space.xs }}>
                    <Text variant="caption" color={colors.pending}>
                      Estimated — your bank hasn't reported this balance. Set it to what
                      your banking app shows to make it exact.
                    </Text>
                    <Button
                      label="Set current balance"
                      icon="create-outline"
                      variant="secondary"
                      size="sm"
                      onPress={() =>
                        router.navigate(`/(tabs)/cards?edit=${card.id}&req=${Date.now()}`)
                      }
                    />
                  </View>
                ) : null}
              </View>
              <Divider />
              <Text variant="caption" tone="muted">
                {formatPeriod(period)}
              </Text>
              <StatementRow label="Start of month" amount={view.flow.openingMinor} currency={heldIn} />
              <StatementRow label="Money in" amount={view.flow.inMinor} currency={heldIn} sign="+" color={colors.completed} />
              <StatementRow label="Money out" amount={view.flow.outMinor} currency={heldIn} sign="−" color={colors.danger} />
              <Divider />
              <StatementRow
                label={period >= currentPeriod ? 'Now' : 'End of month'}
                amount={view.flow.closingMinor}
                currency={heldIn}
                strong
              />
              {view.committedMinor > 0 ? (
                <Text variant="caption" color={colors.pending}>
                  {formatMoney(view.committedMinor, { compact: true, currency: heldIn })} still to pay
                  from this account this month
                </Text>
              ) : null}
            </Surface>

            <MovementList
              movements={view.flow.movements}
              currency={heldIn}
              lineNames={lineNames}
              emptyText={`Nothing moved in or out of this account in ${formatPeriod(period)}.`}
            />
          </View>
        ) : null}

        {/* A credit card: what you owe, and what moved it this month —
            purchases add to it, payments to the card take it down. */}
        {card.isCard ? (
          <View style={{ gap: space.sm }}>
            <Label>OWED</Label>
            <Surface style={{ gap: space.md }}>
              <View style={{ gap: 2 }}>
                <Text variant="caption" tone="muted">
                  {view.balanceMinor > 0 ? 'In credit' : 'Owed now'}
                </Text>
                <Text variant="display" color={view.balanceMinor < 0 ? colors.danger : colors.ink}>
                  {formatMoney(Math.abs(view.balanceMinor), { currency: heldIn, showDecimals: true })}
                </Text>
              </View>
              <Divider />
              <Text variant="caption" tone="muted">
                {formatPeriod(period)}
              </Text>
              <StatementRow label="Spent on card" amount={view.flow.outMinor} currency={heldIn} sign="+" color={colors.danger} />
              <StatementRow label="Paid to card" amount={view.flow.inMinor} currency={heldIn} sign="−" color={colors.completed} />
            </Surface>
            <MovementList
              movements={view.flow.movements}
              currency={heldIn}
              lineNames={lineNames}
              emptyText={`Nothing charged or paid on this card in ${formatPeriod(period)}.`}
            />
          </View>
        ) : null}

        {/* The second currency (DFCC USD ...7427 behind rupee ...5584) is its
            own balance, in its own currency, as the bank reports it. */}
        {!card.isCard && view.foreignLeg ? (
          <View style={{ gap: space.sm }}>
            <Label>{`${view.foreignLeg.currency} BALANCE`}</Label>
            <Surface style={{ gap: space.md }}>
              <View style={{ gap: 2 }}>
                <Text variant="caption" tone="muted">
                  Holds now{card.foreignLast4 ? ` · ••${card.foreignLast4}` : ''}
                </Text>
                <Text
                  variant="display"
                  color={view.foreignLeg.balanceMinor < 0 ? colors.danger : colors.ink}
                >
                  {formatMoney(view.foreignLeg.balanceMinor, {
                    currency: view.foreignLeg.currency,
                    showDecimals: true,
                  })}
                </Text>
                {view.foreignLeg.estimated ? (
                  <Text variant="caption" color={colors.pending}>
                    Estimated — exact once your bank's next {view.foreignLeg.currency} alert
                    states the balance.
                  </Text>
                ) : null}
              </View>
              <Divider />
              <Text variant="caption" tone="muted">
                {formatPeriod(period)}
              </Text>
              <StatementRow label="Start of month" amount={view.foreignLeg.flow.openingMinor} currency={view.foreignLeg.currency} />
              <StatementRow label="Money in" amount={view.foreignLeg.flow.inMinor} currency={view.foreignLeg.currency} sign="+" color={colors.completed} />
              <StatementRow label="Money out" amount={view.foreignLeg.flow.outMinor} currency={view.foreignLeg.currency} sign="−" color={colors.danger} />
              <Divider />
              <StatementRow
                label={period >= currentPeriod ? 'Now' : 'End of month'}
                amount={view.foreignLeg.flow.closingMinor}
                currency={view.foreignLeg.currency}
                strong
              />
            </Surface>
            <MovementList
              movements={view.foreignLeg.flow.movements}
              currency={view.foreignLeg.currency}
              lineNames={lineNames}
              emptyText={`Nothing moved in ${view.foreignLeg.currency} in ${formatPeriod(period)}.`}
            />
          </View>
        ) : null}

        {/* Stored details — every field, with the unset ones marked. */}
        <View style={{ gap: space.sm }}>
          <Label>{card.isCard ? 'CARD DETAILS' : 'ACCOUNT DETAILS'}</Label>
          <Surface padded={false}>
            {details.map((row, index) => (
              <View key={row.label}>
                {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                <DetailRow
                  label={row.label}
                  value={row.value}
                  action={row.action}
                  muted={row.empty}
                />
              </View>
            ))}
          </Surface>
        </View>

        {/* What draws from this account — each category with its bills and the
            amount each will cost (actual when logged, else planned). */}
        {!card.isCard ? (
          <View style={{ gap: space.sm }}>
            <Label>WHAT THIS FUNDS</Label>
            {fundedCategories.length > 0 ? (
              fundedCategories.map((cat) => (
                <Surface key={cat.id} padded={false} style={{ overflow: 'hidden' }}>
                  <Row
                    justify="space-between"
                    style={{
                      paddingHorizontal: space.lg,
                      paddingVertical: space.md,
                      backgroundColor: `${cat.color}12`,
                    }}
                  >
                    <Row gap={space.sm}>
                      <Ionicons name={(cat.icon as never) ?? 'albums-outline'} size={16} color={cat.color} />
                      <Text variant="bodyStrong">{cat.name}</Text>
                    </Row>
                    <Text variant="figure" color={cat.color}>
                      {formatMoney(cat.totalMinor, { compact: true })}
                    </Text>
                  </Row>
                  {cat.lines.map((line, i) => (
                    <View key={line.id}>
                      {i === 0 ? null : <Divider style={{ marginHorizontal: space.lg }} />}
                      <Row
                        justify="space-between"
                        style={{ paddingHorizontal: space.lg, paddingVertical: space.sm }}
                      >
                        <Text variant="small" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
                          {line.name}
                        </Text>
                        <Text variant="small" color={line.isActual ? colors.accent : colors.ink}>
                          {formatMoney(line.amountMinor, { compact: true })}
                          {line.isActual ? '' : ''}
                        </Text>
                      </Row>
                    </View>
                  ))}
                </Surface>
              ))
            ) : (
              <Surface>
                <Text variant="caption" tone="muted">
                  No categories draw from this account yet.
                </Text>
              </Surface>
            )}
          </View>
        ) : null}

        <Button label="Delete" icon="trash-outline" variant="danger" onPress={confirmDelete} />
    </BottomSheet>
  );
}

/** What each kind of movement is, in the words the movement list uses. */
/** One month's movements on one balance, newest first, in that balance's currency. */
function MovementList({
  movements,
  currency,
  lineNames,
  emptyText,
}: {
  movements: readonly Movement[];
  currency: string;
  lineNames: Map<string, string>;
  emptyText: string;
}) {
  const { colors, space } = useTheme();
  if (movements.length === 0) {
    return (
      <Text variant="caption" tone="muted">
        {emptyText}
      </Text>
    );
  }
  return (
    <Surface padded={false}>
      {movements.map((m, i) => (
        <View key={`${m.kind}-${m.subcategoryId ?? ''}-${i}`}>
          {i > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
          <Row
            justify="space-between"
            style={{ paddingHorizontal: space.lg, paddingVertical: space.sm, gap: space.md }}
          >
            <View style={{ flex: 1, gap: 1 }}>
              <Text variant="small" numberOfLines={1}>
                {m.label}
              </Text>
              <Text variant="caption" tone="muted" numberOfLines={1}>
                {MOVEMENT_LABEL[m.kind]}
                {m.subcategoryId ? ` · ${lineNames.get(m.subcategoryId) ?? ''}` : ''}
                {m.date ? ` · ${new Date(m.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}
              </Text>
            </View>
            <Text variant="small" color={m.amountMinor >= 0 ? colors.completed : colors.ink}>
              {m.amountMinor >= 0 ? '+' : '−'}
              {formatMoney(Math.abs(m.amountMinor), { currency, showDecimals: true })}
            </Text>
          </Row>
        </View>
      ))}
    </Surface>
  );
}

const MOVEMENT_LABEL: Record<MovementKind, string> = {
  opening: 'Opening balance',
  income: 'Income',
  transfer_in: 'Transfer in',
  transfer_out: 'Transfer out',
  bill: 'Bill paid',
  spend: 'Spending',
  credit: 'Money received',
  adjustment: 'Bank balance',
};

/** One line of the month's statement: a label and a signed figure. */
function StatementRow({
  label,
  amount,
  currency,
  sign,
  color,
  strong,
}: {
  label: string;
  amount: number;
  currency: string;
  sign?: '+' | '−';
  color?: string;
  strong?: boolean;
}) {
  return (
    <Row justify="space-between">
      <Text variant={strong ? 'bodyStrong' : 'small'} tone={strong ? undefined : 'secondary'}>
        {label}
      </Text>
      <Text variant={strong ? 'bodyStrong' : 'small'} color={color}>
        {sign && amount !== 0 ? `${sign} ` : ''}
        {formatMoney(amount, { currency, showDecimals: true })}
      </Text>
    </Row>
  );
}
