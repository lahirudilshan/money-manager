import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, Switch, View } from 'react-native';
import { BottomSheet, Button, DetailRow, Divider, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { useCardSecrets } from '~/features/accounts/components/useCardSecrets';
import { formatMoney } from '~/shared/lib/money';
import {
  appliesToPeriod,
  monthlyAmount,
  formatPeriod,
  periodKey,
  resolveCardId,
} from '~/features/budget/logic/planning';
import { foreignLegId } from '~/features/accounts/logic/accountLedger';
import { bankCheck, formatAccountNumber, monthStatement } from '~/features/accounts/logic/ledgerStatement';
import {
  BalanceCheck,
  confirmUseBankBalance,
  MonthStepper,
  MonthSummary,
  MovementLines,
} from '~/features/accounts/components/LedgerParts';
import { CopyIconButton, CopyPillButton } from '~/shared/components/CopyButton';
import { accountLabel } from '~/shared/data/banks';
import { useBrand } from '~/shared/hooks/useBrand';
import { BankGaps } from '~/features/accounts/components/BankGaps';
import { TransferSheet } from '~/features/accounts/components/TransferSheet';
import { AccountFormSheet } from '~/features/accounts/components/AccountFormSheet';
import { matchedBankIds, selectAccountLedgers, selectCardViews, selectCategoryViews, useAppStore } from '~/store/useAppStore';
import {
  accountCurrency,
  isForeignAccount,
} from '~/features/accounts/logic/accountCurrency';
import { isWallet } from '~/features/accounts/logic/wallets';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * Full-screen account detail — opened from the dashboard's "money to move" list
 * and the Accounts screen. Shows the account's identity, its balance and
 * commitment, its stored details (number, branch, code), and the categories
 * that draw from it. Cards route here too but show number/CVV/expiry instead.
 */
export default function AccountDetailScreen() {
  const { colors, radius, space } = useTheme();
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
  /*
   * The month on THIS screen, starting at the dashboard's but stepped here on
   * its own — paging an account's history must not move the whole app's month.
   * Bounded by when tracking started and by today.
   */
  const earliest = card ? periodKey(new Date(card.createdAt)) : currentPeriod;
  const [monthChoice, setMonth] = useState(period);
  /** Which currency of a dual-currency account is on screen. */
  const [legTab, setLegTab] = useState<'home' | 'foreign'>('home');
  /** Move money sheet: null closed; otherwise what to pre-fill. */
  /** The edit form (balance, name, numbers), opened over this sheet — not on the Accounts tab. */
  const [editing, setEditing] = useState(false);
  /** The short card's "what is still to pay" breakdown, folded by default. */
  const [showDue, setShowDue] = useState(false);
  const [moving, setMoving] = useState<{ amountMinor: number | null; note: string | null; at?: Date } | null>(null);
  const month = monthChoice > currentPeriod ? currentPeriod : monthChoice < earliest ? earliest : monthChoice;
  const ledgers = selectAccountLedgers(state);
  const homeLedger = card ? ledgers.get(card.id) : undefined;
  const foreignLedger = card ? ledgers.get(foreignLegId(card.id)) : undefined;
  const homeMonth = useMemo(() => (homeLedger ? monthStatement(homeLedger, month) : null), [homeLedger, month]);
  const cardCheckpoints = state.history?.checkpoints;
  const matchBank = card ? matchedBankIds(state).includes(card.id) : false;
  const homeCheck = useMemo(
    () =>
      homeLedger && card
        ? bankCheck(homeLedger, (cardCheckpoints ?? []).filter((cp) => cp.cardId === card.id && !cp.leg))
        : null,
    [homeLedger, card, cardCheckpoints],
  );
  const foreignCheck = useMemo(
    () =>
      foreignLedger && card
        ? bankCheck(foreignLedger, (cardCheckpoints ?? []).filter((cp) => cp.cardId === card.id && cp.leg === 'foreign'))
        : null,
    [foreignLedger, card, cardCheckpoints],
  );
  const foreignMonth = useMemo(
    () => (foreignLedger ? monthStatement(foreignLedger, month) : null),
    [foreignLedger, month],
  );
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
          // Income lands IN the account; it is not something the account funds.
          // The Salary account listed its own 820K salary here as a cost.
          if (s.type === 'income') return false;
          return resolveCardId(raw?.cardId, cv.category.cardId) === card.id;
        });

        return {
          id: cv.category.id,
          name: cv.category.name,
          color: cv.category.color,
          icon: cv.category.icon,
          // Monthly basis, as the board counts it: a yearly bill is its twelfth.
          totalMinor: lines.reduce((sum, s) => sum + monthlyAmount(s), 0),
          lines: lines.map((s) => ({
            id: s.id,
            name: s.name,
            amountMinor: monthlyAmount(s),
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
    type DetailLine = {
      label: string;
      value: string;
      empty: boolean;
      action?: { icon: 'eye-outline' | 'eye-off-outline'; onPress: () => void };
      /** What the row's copy button puts on the clipboard; none = no button. */
      copy?: string;
      /** Left out of "Copy all" — a CVV is never pasted along with the rest. */
      private?: boolean;
    };
    const rows: DetailLine[] = [];

    // A deleted account has no fields to list — see the note above the guard.
    if (!card) return rows;

    /** One row, with the blank state handled in a single place. */
    const add = (
      label: string,
      value: string | null | undefined,
      options: { copy?: string | null; action?: DetailLine['action']; private?: boolean } = {},
    ) => {
      const filled = Boolean(value);
      rows.push({
        label,
        value: filled ? value! : 'Not set',
        empty: !filled,
        action: options.action,
        copy: filled && options.copy ? options.copy : undefined,
        private: options.private,
      });
    };
    /** An account number as the bank wants it pasted: digits, no spaces. */
    const raw = (n: string | null | undefined) => n?.replace(/\s+/g, '') || null;

    if (card.isCard) {
      add('Cardholder', card.holderName, { copy: card.holderName });

      // Sealed at rest; plaintext exists only after Face ID (useCardSecrets),
      // and only then can it be copied.
      const tail = card.last4 ? `•••• •••• •••• ${card.last4}` : '•••• •••• •••• ••••';
      add('Card number', card.cardNumber ? (secrets?.cardNumber ?? tail) : null, {
        copy: secrets?.cardNumber ? raw(secrets.cardNumber) : null,
        action:
          card.cardNumber || card.cvv || card.expiry
            ? { icon: revealed ? 'eye-off-outline' : 'eye-outline', onPress: toggleSecrets }
            : undefined,
      });
      add('Expiry', card.expiry ? (secrets?.expiry ?? '•• / ••') : null, { copy: secrets?.expiry });
      add('CVV', card.cvv ? (secrets?.cvv ?? '•••') : null, { copy: secrets?.cvv, private: true });
      add('Bank', card.bankName ?? brand.name, { copy: card.bankName ?? brand.name });
    } else {
      add('Account holder', card.holderName, { copy: card.holderName });

      /*
       * A dual-currency relationship names BOTH numbers, each with its
       * currency; one number holding both currencies says so in words.
       */
      const foreignCurrencyCode = card.foreignCurrency?.trim();
      const hasSeparateForeignNumber = Boolean(card.foreignAccountNumber?.trim());

      if (foreignCurrencyCode && hasSeparateForeignNumber) {
        add(`${accountCurrency(card, homeCurrency)} account`, formatAccountNumber(card.accountNumber), {
          copy: raw(card.accountNumber),
        });
        add(`${foreignCurrencyCode.toUpperCase()} account`, formatAccountNumber(card.foreignAccountNumber), {
          copy: raw(card.foreignAccountNumber),
        });
      } else if (foreignCurrencyCode) {
        add('Account number', formatAccountNumber(card.accountNumber), { copy: raw(card.accountNumber) });
        add('Also holds', `${foreignCurrencyCode.toUpperCase()} under the same number`);
      } else {
        add('Account number', formatAccountNumber(card.accountNumber), { copy: raw(card.accountNumber) });
      }

      add('Bank', card.bankName ?? brand.name, { copy: card.bankName ?? brand.name });
      add('Branch', card.branch, { copy: card.branch });
      add('Bank code', card.bankCode, { copy: card.bankCode });
    }

    // Only when it is NOT the home currency, and not already named per number.
    if (isForeignAccount(card, homeCurrency) && !card.foreignCurrency) {
      add('Currency', accountCurrency(card, homeCurrency), { copy: accountCurrency(card, homeCurrency) });
    }

    // No "last 4" rows: the full number above already shows them, and the
    // edit form is where the SMS-matching digits are set.

    return rows;
  }, [card, brand.name, revealed, secrets, toggleSecrets, homeCurrency]);

  /**
   * Every copyable detail as "Label: value" lines — the block someone paying
   * in needs, pasted in one go. Masked and private values stay out.
   */
  const copyAllText = details
    .filter((row) => row.copy && !row.private)
    .map((row) => `${row.label}: ${row.copy}`)
    .join('\n');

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
  /*
   * Opened, the rows must visibly add up to "To pay from here": when any
   * of them carries cents (a budget with 9,857.01 left), show cents on the rows
   * and the total, or whole-rupee rounding can leave them a rupee apart.
   */
  const dueCents = showDue && view.committedLines.some((l) => l.amountMinor % 100 !== 0);
  // Bound here rather than read as `card.id` inside the closure: `card` is
  // optional until the guard above, and a hoisted `function` body is not
  // covered by that narrowing.
  const cardId = card.id;
  /** Cash in hand: no bank details, no bills drawing on it — see accounts/logic/wallets. */
  const wallet = isWallet(card);
  /** Two currencies at one bank: shown as tabs, one balance and statement at a time. */
  const hasLegs = !card.isCard && Boolean(view.foreignLeg) && Boolean(foreignMonth);
  const onHome = !hasLegs || legTab === 'home';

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
      eyebrow={card.isCard ? 'Card' : wallet ? 'Wallet' : 'Account'}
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
      iconColor={wallet ? colors.completed : brand.color}
      scroll
      footer={
        wallet ? (
          <GradientButton
            label="Spent cash"
            icon="remove-circle-outline"
            onPress={() => router.push({ pathname: '/transaction/new', params: { cardId: card.id, direction: 'out' } })}
          />
        ) : <GradientButton
          label="Edit details"
          icon="create-outline"
          onPress={() => setEditing(true)}
        />
      }
    >
        {/*
          One tab per currency, at the top. A dual-currency account (DFCC rupee
          ••5584 with USD ••7427 behind it) is two balances with two
          statements; stacked, the USD one sat below the whole rupee story and
          read like an afterthought. Each tab names its balance, so both
          figures are visible before choosing.
        */}
        {hasLegs ? (
          <Row gap={space.xs} style={{ padding: 4, borderRadius: radius.lg, backgroundColor: colors.surfaceSunken }}>
            {(
              [
                { key: 'home', currency: heldIn, last4: card.last4, minor: view.balanceMinor },
                { key: 'foreign', currency: view.foreignLeg!.currency, last4: card.foreignLast4, minor: view.foreignLeg!.balanceMinor },
              ] as const
            ).map((tab) => {
              const on = legTab === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  onPress={() => setLegTab(tab.key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${tab.currency} account, ${formatMoney(tab.minor, { currency: tab.currency })}`}
                  style={{
                    flex: 1,
                    paddingVertical: space.sm,
                    paddingHorizontal: space.md,
                    borderRadius: radius.md,
                    backgroundColor: on ? colors.surface : 'transparent',
                    gap: 2,
                  }}
                >
                  <Row gap={space.xs} align="center">
                    <Text variant="bodyStrong" color={on ? colors.ink : colors.inkMuted}>
                      {tab.currency}
                    </Text>
                    {tab.last4 ? (
                      <Text variant="caption" tone="muted">
                        {`••${tab.last4}`}
                      </Text>
                    ) : null}
                  </Row>
                  <Text
                    variant="caption"
                    color={tab.minor < 0 ? colors.danger : on ? colors.ink : colors.inkMuted}
                    style={{ fontVariant: ['tabular-nums'] }}
                    numberOfLines={1}
                  >
                    {formatMoney(tab.minor, { currency: tab.currency, compact: true })}
                  </Text>
                </Pressable>
              );
            })}
          </Row>
        ) : null}

        {/* What it holds now, then any month as a statement — to the cent, so it
            can be checked against the banking app. Accounts only: a payment
            card's limit is not money the user has. */}
        {!card.isCard && onHome ? (
          <View style={{ gap: space.sm }}>
            <Label>BALANCE</Label>
            <Surface style={{ gap: space.md }}>
              <View style={{ gap: 2 }}>
                <Text variant="caption" tone="secondary">
                  Holds now
                </Text>
                <Text
                  variant="display"
                  color={view.balanceMinor < 0 ? colors.danger : colors.ink}
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {formatMoney(view.balanceMinor, { currency: heldIn, showDecimals: true })}
                </Text>
              </View>
              {isWallet(card) ? (
                /* Cash in hand: no bank to check against. What goes in comes
                   from ATM withdrawals and moves; what goes out is logged here
                   as "paid from" the wallet. Counting the notes resets it. */
                <View style={{ gap: space.sm }}>
                  <Text variant="caption" tone="muted">
                    ATM cash adds to it, cash purchases take from it.
                  </Text>
                  <Row gap={space.sm}>
                    <View style={{ flex: 1 }}>
                      <Button
                        label="Got cash"
                        variant="secondary"
                        icon="add-circle-outline"
                        onPress={() =>
                          router.push({ pathname: '/transaction/new', params: { cardId: card.id, direction: 'in' } })
                        }
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button
                        label="Count it"
                        variant="secondary"
                        icon="calculator-outline"
                        onPress={() => setEditing(true)}
                      />
                    </View>
                  </Row>
                </View>
              ) : (
                <AccountNumberLine bank={card.bankName ?? brand.name} number={card.accountNumber} holder={card.holderName} />
              )}
              {isWallet(card) ? null : <BalanceCheck
                cardId={card.id}
                check={homeCheck}
                currency={heldIn}
                estimated={view.estimated}
                onUseBank={(c) =>
                  confirmUseBankBalance(c, heldIn, (ok) =>
                    state.setAccountBalance(card.id, ok.bankMinor, undefined, {
                      at: ok.at,
                      note: 'Unrecorded — matched to bank',
                    }),
                  )
                }
                onSetBalance={() => setEditing(true)}
              />}
            </Surface>
          </View>
        ) : null}

        {/*
          Short of what is still due from this account this month — the
          overspent account with rent due today. One tap moves the gap in from
          whichever account has the most to spare.
        */}
        {!card.isCard && onHome && view.shortMinor > 0 ? (
          <Surface style={{ gap: space.sm, borderWidth: 1, borderColor: colors.danger }}>
            <Row gap={space.sm} align="center">
              <Ionicons name="alert-circle" size={18} color={colors.danger} />
              <Text variant="bodyStrong" color={colors.danger} style={{ flex: 1 }}>
                {`Need ${formatMoney(view.shortMinor, { currency: heldIn })} more ${state.period === currentPeriod ? 'this month' : `for ${formatPeriod(state.period)}`}`}
              </Text>
            </Row>
            <Text variant="caption" tone="secondary">
              {`To pay from here: ${formatMoney(view.committedMinor, { currency: heldIn, showDecimals: dueCents })} · In it now: ${formatMoney(view.balanceMinor, { currency: heldIn })}${view.estimated ? ' (a guess — set the real balance if it’s wrong)' : ''}`}
            </Text>
            {view.committedLines.length > 0 ? (
              <Pressable
                onPress={() => setShowDue((v) => !v)}
                accessibilityRole="button"
                accessibilityState={{ expanded: showDue }}
                accessibilityLabel={showDue ? 'Hide the list' : 'See what to pay'}
                hitSlop={8}
                style={{ alignSelf: 'flex-start' }}
              >
                <Row gap={space.xs} align="center">
                  <Text variant="small" color={colors.accent}>
                    {showDue ? 'Hide the list' : `See what to pay (${view.committedLines.length})`}
                  </Text>
                  <Ionicons name={showDue ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accent} />
                </Row>
              </Pressable>
            ) : null}
            {showDue ? (
              <View style={{ gap: space.xs }}>
                {view.committedLines.map((line) => (
                  <Pressable
                    key={line.subcategoryId}
                    onPress={() => router.push(`/subcategory/${line.subcategoryId}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`${line.name}, ${formatMoney(line.amountMinor, { currency: heldIn })}`}
                  >
                    <Row gap={space.sm} align="center" style={{ paddingVertical: space.xs }}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text variant="body" numberOfLines={1}>
                          {line.name}
                        </Text>
                        <Text variant="small" tone="muted" numberOfLines={1}>
                          {`${line.categoryName} · ${line.ongoing ? 'budget left' : line.dueDay ? `due ${ordinal(line.dueDay)}` : 'not paid yet'}`}
                        </Text>
                      </View>
                      <Text variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
                        {formatMoney(line.amountMinor, { currency: heldIn, showDecimals: dueCents })}
                      </Text>
                      <Ionicons name="chevron-forward" size={14} color={colors.inkMuted} />
                    </Row>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <Button
              label={`Move ${formatMoney(view.shortMinor, { currency: heldIn, compact: true })} in`}
              icon="swap-horizontal-outline"
              onPress={() => setMoving({ amountMinor: view.shortMinor, note: 'Top-up' })}
            />
          </Surface>
        ) : null}
        {card.isCard ? (
          <Button
            label="Pay this card"
            variant="secondary"
            icon="card-outline"
            onPress={() =>
              setMoving({ amountMinor: view.balanceMinor < 0 ? -view.balanceMinor : null, note: 'Card payment' })
            }
          />
        ) : (
          <Button
            label="Move money"
            variant="secondary"
            icon="swap-horizontal-outline"
            onPress={() => setMoving({ amountMinor: null, note: null })}
          />
        )}

        {/*
          How this account's figure is kept exact. Started from the bank's own
          balance when none was typed; optionally kept matched to every alert
          for an account whose spending the user does not categorise.
        */}
        {!card.isCard && (homeLedger?.startedFromBank || homeCheck) ? (
          <Surface style={{ gap: space.sm }}>
            {homeLedger?.startedFromBank && !matchBank ? (
              <Text variant="caption" tone="secondary">
                {`Started from the bank's balance of ${formatMoney(homeLedger.startedFromBank.balanceMinor, { currency: heldIn, showDecimals: true })} on ${homeLedger.startedFromBank.at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}. Everything after is from your records — set your own balance any time.`}
              </Text>
            ) : null}
            <Row gap={space.md} align="center">
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong">Always match the bank</Text>
                <Text variant="caption" tone="muted">
                  {matchBank
                    ? 'On · each balance the bank texts sets the figure; payments with no balance (cards, entries you log) are added from your records. Anything missing shows as "Unrecorded — per bank" and is listed below.'
                    : 'Off · only your records count; differences are shown for you to fix'}
                </Text>
              </View>
              <Switch
                value={matchBank}
                onValueChange={(on) => state.setAlwaysMatchBank(card.id, on)}
                accessibilityLabel="Always match the bank"
              />
            </Row>
          </Surface>
        ) : null}

        {/* Where the books and the bank part ways — see BankGaps. */}
        {/* Shown with matching on too: the correction keeps the figure right,
            this still says which payment it stands in for. */}
        {!card.isCard && onHome ? (
          <BankGaps
            cardId={card.id}
            currency={heldIn}
            onRecordMoveIn={(amountMinor, at) => setMoving({ amountMinor, note: 'Per bank balance', at })}
          />
        ) : null}

        {/* A credit card: what you owe now. */}
        {card.isCard ? (
          <View style={{ gap: space.sm }}>
            <Label>OWED</Label>
            <Surface style={{ gap: 2 }}>
              <Text variant="caption" tone="secondary">
                {view.balanceMinor > 0 ? 'In credit' : 'Owed now'}
              </Text>
              <Text
                variant="display"
                color={view.balanceMinor < 0 ? colors.danger : colors.ink}
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {formatMoney(Math.abs(view.balanceMinor), { currency: heldIn, showDecimals: true })}
              </Text>
            </Surface>
          </View>
        ) : null}

        {/* Any month on record, stepped here without moving the dashboard. */}
        {homeMonth && onHome ? (
          <View style={{ gap: space.sm }}>
            <Label>MONTH BY MONTH</Label>
            <MonthStepper period={month} earliest={earliest} latest={currentPeriod} onChange={setMonth} />
            <Surface style={{ gap: space.md }}>
              {card.isCard ? (
                <View style={{ gap: space.sm }}>
                  <CardFlowRow label="Spent on card" amount={homeMonth.outMinor} currency={heldIn} />
                  <CardFlowRow label="Paid to card" amount={homeMonth.inMinor} currency={heldIn} paid />
                </View>
              ) : (
                <MonthSummary month={homeMonth} currency={heldIn} isCurrent={month === currentPeriod} />
              )}
              {month === state.period && view.committedMinor > 0 ? (
                <Row gap={space.sm}>
                  <Ionicons name="ellipse-outline" size={14} color={colors.pending} />
                  <Text variant="small" tone="secondary" style={{ flex: 1 }}>
                    {formatMoney(view.committedMinor, { currency: heldIn })} still to pay from this
                    account this month
                  </Text>
                </Row>
              ) : null}
            </Surface>
            <Label>{`LATEST IN ${formatPeriod(month).toUpperCase()}`}</Label>
            <MovementLines
              lines={homeMonth.lines}
              currency={heldIn}
              limit={6}
              onSeeAll={() => router.push(`/account/ledger/${card.id}`)}
              emptyText={`Nothing moved in or out in ${formatPeriod(month)}.`}
            />
          </View>
        ) : null}

        {/* The second currency (DFCC USD ...7427 behind rupee ...5584) is its
            own balance, in its own currency, on the same month as above. */}
        {!card.isCard && view.foreignLeg && foreignMonth && !onHome ? (
          <View style={{ gap: space.sm }}>
            <Label>BALANCE</Label>
            <Surface style={{ gap: space.md }}>
              <View style={{ gap: 2 }}>
                <Text variant="caption" tone="secondary">
                  Holds now
                </Text>
                <Text
                  variant="display"
                  color={view.foreignLeg.balanceMinor < 0 ? colors.danger : colors.ink}
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {formatMoney(view.foreignLeg.balanceMinor, {
                    currency: view.foreignLeg.currency,
                    showDecimals: true,
                  })}
                </Text>
              </View>
              <AccountNumberLine
                bank={`${view.foreignLeg.currency} account`}
                number={card.foreignAccountNumber}
                holder={card.holderName}
              />
              <BalanceCheck
                cardId={card.id}
                leg="foreign"
                check={foreignCheck}
                currency={view.foreignLeg.currency}
                estimated={view.foreignLeg.estimated}
                onUseBank={(c) =>
                  confirmUseBankBalance(c, view.foreignLeg!.currency, (ok) =>
                    state.setAccountBalance(card.id, ok.bankMinor, 'foreign', {
                      at: ok.at,
                      note: 'Unrecorded — matched to bank',
                    }),
                  )
                }
                onSetBalance={() => setEditing(true)}
              />
            </Surface>
            <BankGaps cardId={card.id} foreign currency={view.foreignLeg.currency} />
            <Label>MONTH BY MONTH</Label>
            <MonthStepper period={month} earliest={earliest} latest={currentPeriod} onChange={setMonth} />
            <Surface style={{ gap: space.md }}>
              <MonthSummary
                month={foreignMonth}
                currency={view.foreignLeg.currency}
                isCurrent={month === currentPeriod}
              />
            </Surface>
            <Label>{`LATEST IN ${formatPeriod(month).toUpperCase()}`}</Label>
            <MovementLines
              lines={foreignMonth.lines}
              currency={view.foreignLeg.currency}
              limit={6}
              onSeeAll={() => router.push(`/account/ledger/${card.id}?leg=foreign`)}
              emptyText={`Nothing moved in ${view.foreignLeg.currency} in ${formatPeriod(month)}.`}
            />
          </View>
        ) : null}

        {/* Stored details — every field, with the unset ones marked. A wallet has none. */}
        {wallet ? null : (
        <View style={{ gap: space.sm }}>
          <Row justify="space-between">
            <Label>{card.isCard ? 'CARD DETAILS' : 'ACCOUNT DETAILS'}</Label>
            {copyAllText ? (
              <CopyPillButton
                text={copyAllText}
                label="Copy all"
                accessibilityLabel={card.isCard ? 'Copy all card details' : 'Copy all account details'}
              />
            ) : null}
          </Row>
          <Surface padded={false}>
            {details.map((row, index) => (
              <View key={row.label}>
                {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                <DetailRow
                  label={row.label}
                  value={row.value}
                  action={row.action}
                  muted={row.empty}
                  dense
                  accessory={
                    row.copy ? (
                      <CopyIconButton text={row.copy} label={`Copy ${row.label.toLowerCase()}`} size={28} />
                    ) : null
                  }
                />
              </View>
            ))}
          </Surface>
        </View>
        )}

        {/* What draws from this account — each category with its bills and the
            amount each will cost (actual when logged, else planned). */}
        {!card.isCard && !wallet ? (
          <View style={{ gap: space.sm }}>
            <Label>{`WHAT THIS FUNDS · ${formatPeriod(period).toUpperCase()}`}</Label>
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

        {/* The last Cash wallet can't go: ATM cash always needs somewhere to land. */}
        {wallet ? (
          <Button
            label="Rename wallet"
            icon="create-outline"
            variant="ghost"
            onPress={() => setEditing(true)}
          />
        ) : null}
        {/* The last Cash wallet can't go: ATM cash always needs somewhere to land. */}
        {wallet && state.cards.filter((c) => isWallet(c)).length <= 1 ? null : (
          <Button label="Delete" icon="trash-outline" variant="danger" onPress={confirmDelete} />
        )}
      {moving ? (
        <TransferSheet
          visible
          onClose={() => setMoving(null)}
          toCardId={card.id}
          amountMinor={moving.amountMinor}
          note={moving.note}
          at={moving.at}
        />
      ) : null}
      {/* Edit / "Count it" / set balance open the form right here, over this
          sheet, instead of jumping to the Accounts tab and back. */}
      {editing ? <AccountFormSheet editId={card.id} onClose={() => setEditing(false)} /> : null}
    </BottomSheet>
  );
}

/** The account's bank and full number, with a copy button. */
function AccountNumberLine({ bank, number, holder }: { bank: string; number: string | null | undefined; holder?: string | null }) {
  const { space } = useTheme();
  const grouped = formatAccountNumber(number);
  return (
    <Row justify="space-between" gap={space.sm}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {bank}
        </Text>
        <Text
          variant="bodyStrong"
          tone={grouped ? undefined : 'muted'}
          style={{ fontVariant: ['tabular-nums'], letterSpacing: 0.5 }}
          selectable
        >
          {grouped ?? 'Account number not set'}
        </Text>
        {holder ? (
          <Text variant="caption" tone="secondary" numberOfLines={1} selectable>
            {holder}
          </Text>
        ) : null}
      </View>
      {grouped ? (
        <CopyIconButton text={number!.replace(/\s+/g, '')} label="Copy account number" />
      ) : null}
    </Row>
  );
}

/** One line of a card's month: what was charged, what was paid off. */
function CardFlowRow({
  label,
  amount,
  currency,
  paid,
}: {
  label: string;
  amount: number;
  currency: string;
  paid?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Row justify="space-between">
      <Text variant="small" tone="secondary">
        {label}
      </Text>
      <Text variant="small" color={paid ? colors.completed : undefined} style={{ fontVariant: ['tabular-nums'] }}>
        {formatMoney(amount, { currency, showDecimals: true })}
      </Text>
    </Row>
  );
}

/** 1 → "1st", 22 → "22nd" — for "due 15th". */
function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  return `${day}${['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'}`;
}
