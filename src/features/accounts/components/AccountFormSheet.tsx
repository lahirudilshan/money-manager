import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { Field } from '~/shared/components/forms';
import { BottomSheet, Button, Divider, GradientButton, Label, Row, Segmented, Surface, Text } from '~/shared/components/ui';
import { parseAmount, toMajor } from '~/shared/lib/money';
import { accountCurrency } from '~/features/accounts/logic/accountCurrency';
import { formatExpiryInput } from '~/features/accounts/logic/cardExpiry';
import { openCardSecrets } from '~/features/accounts/components/useCardSecrets';
import { confirmWithBiometrics } from '~/shared/lib/biometrics';
import { accountTailSeen, validateAccountNumber } from '~/features/accounts/logic/dualCurrency';
import { resolveCardId } from '~/features/budget/logic/planning';
import { foreignLegId } from '~/features/accounts/logic/accountLedger';
import { accountLabel, BANKS, resolveBrand } from '~/shared/data/banks';
import { selectAccountLedgers, useAppStore } from '~/store/useAppStore';
import type { Card } from '~/db/schema';
import { smsLogRepo } from '~/db/repositories';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * The currencies an account can be held in.
 *
 * The home currency always leads — it is what almost every account is — then
 * USD, which is the one the app holds a rate for and the one people actually
 * bank in here. The rest are offered because holding them is possible even
 * though the app cannot convert them; `needsRate` marks those so a total says
 * it excluded them rather than quietly guessing.
 *
 * A fixed list rather than a text field: a typo in an ISO code stops the
 * account matching anything, silently.
 */
const CURRENCY_OPTIONS = (home: string) => {
  const code = home.toUpperCase();
  const rest = ['USD', 'EUR', 'GBP', 'AUD'].filter((c) => c !== code);
  return [code, ...rest].map((c) => ({ key: c, label: c }));
};

/**
 * Add / edit an account or card. The flow: choose card vs. account, pick the
 * bank, name it, then fill only that type's fields — card gets number/CVV/expiry,
 * account gets number/branch/code. No opening balance is collected.
 */
export function AccountFormSheet({
  editId,
  onClose,
  prefill,
}: {
  editId: string | null;
  onClose: () => void;
  /** Starting values for a NEW entry, e.g. the account a bank SMS named. */
  prefill?: { accountNumber?: string; bankId?: string };
}) {
  const { colors, space, radius } = useTheme();
  const state = useAppStore();
  const existing = editId ? state.cards.find((c) => c.id === editId) : undefined;

  const [isCard, setIsCard] = useState(existing?.isCard ?? false);
  const [bankId, setBankId] = useState<string | null>(
    existing?.bankId ?? prefill?.bankId ?? null,
  );
  /**
   * The ONE name the user gives an account.
   *
   * This form used to ask twice — a "Full name" and a "Short name" — for what
   * is a single question, and every list then had to rank the two against each
   * other to pick a headline. The bank already supplies the account's formal
   * identity, so all that is left to ask is what the USER calls it, and that is
   * this. Optional: with one account per bank the bank name is already
   * unambiguous, which is when a nickname is pure friction.
   */
  /** The app's own currency — the default for a new account, and the value
   *  a stored `null` means. */
  const homeCurrency = useAppStore((s) => s.currency);
  const [nickname, setNickname] = useState(existing?.nickname ?? '');
  /*
   * Derived only — there is no field for it any more.
   *
   * The last four digits are what bank SMS quote ("account:1380***4150"), so
   * they still drive matching; they are taken from the account/card number
   * below rather than asked for twice. Kept in state so an existing value
   * survives an edit that does not touch the number.
   */
  const [last4] = useState(existing?.last4 ?? '');
  // Card fields
  /*
   * Card secrets are sealed at rest. An existing card's fields start LOCKED and
   * empty; Face ID decrypts them into this form only if the user asks to edit
   * them, and a save while still locked keeps the stored (sealed) values.
   */
  const hasSealedSecrets = Boolean(existing?.isCard && (existing.cardNumber || existing.cvv || existing.expiry));
  const [secretsUnlocked, setSecretsUnlocked] = useState(!hasSealedSecrets);
  const [cardNumber, setCardNumber] = useState('');
  const [cvv, setCvv] = useState('');
  const [expiry, setExpiry] = useState('');
  const unlockSecrets = async () => {
    if (!existing) return;
    if (!(await confirmWithBiometrics('Edit card details'))) return;
    const opened = openCardSecrets(existing);
    setCardNumber(opened.cardNumber ?? '');
    setCvv(opened.cvv ?? '');
    setExpiry(opened.expiry ?? '');
    setSecretsUnlocked(true);
  };
  // Account fields
  const [accountNumber, setAccountNumber] = useState(
    existing?.accountNumber ?? prefill?.accountNumber ?? '',
  );
  /*
   * The optional second leg of a dual-currency relationship.
   *
   * Shown only once the user asks for it, because the single-currency account
   * is the overwhelming majority and a permanently visible second number would
   * read as a required field. Opens pre-expanded when the row already has one.
   */
  const [foreignAccountNumber, setForeignAccountNumber] = useState(
    existing?.foreignAccountNumber ?? '',
  );
  const [foreignCurrency, setForeignCurrency] = useState(
    (existing?.foreignCurrency ?? 'USD').toUpperCase(),
  );
  const [showForeignAccount, setShowForeignAccount] = useState(
    Boolean(existing?.foreignCurrency),
  );

  /*
   * Validation errors, computed live but REVEALED only after a save attempt.
   *
   * Flagging "too short" against a half-typed number is nagging: every account
   * number passes through invalid states on its way to being right. The border
   * and message appear once the user has said they are done — and from then on
   * they update live, so a correction clears the error as it is made.
   */
  const [showErrors, setShowErrors] = useState(false);
  const accountNumberError = validateAccountNumber(accountNumber);
  /*
   * Every account fragment the app has seen in a real bank message.
   *
   * Read once per form open. It is a small distinct-select over a table that
   * only grows when messages arrive, and re-running it per keystroke would
   * query on every digit typed.
   */
  const seenAccounts = useMemo(() => smsLogRepo.seenAccounts(), []);
  /*
   * A number that matches nothing the bank has ever sent.
   *
   * A WARNING, never an error: the number may be perfectly correct and simply
   * not have appeared in a message yet, and blocking a save on that would be
   * wrong. But it is worth saying, because the failure is otherwise silent —
   * the account just never matches, with nothing connecting that to this field.
   */
  const accountUnseen =
    !accountNumberError && accountNumber.trim().length > 0
      ? !accountTailSeen(accountNumber, seenAccounts)
      : false;
  const foreignAccountNumberError = showForeignAccount
    ? validateAccountNumber(foreignAccountNumber)
    : null;
  const [branch, setBranch] = useState(existing?.branch ?? '');
  const [holderName, setHolderName] = useState(existing?.holderName ?? '');
  const [holderForAll, setHolderForAll] = useState(false);
  const [bankCode, setBankCode] = useState(existing?.bankCode ?? '');
  /*
   * What this account HOLDS.
   *
   * Seeded from the home currency for a NEW account, because that is what
   * nearly every one is — and from the stored value when editing, falling back
   * the same way so a row created before this column existed opens showing the
   * currency it actually means rather than a blank.
   */
  const [currency, setCurrency] = useState(
    (existing?.currency ?? homeCurrency).toUpperCase(),
  );
  /*
   * What the account holds TODAY, as the banking app shows it.
   *
   * Asked as today's figure rather than an "opening balance", because nobody
   * knows what an account held on the day they started using the app — but
   * everyone can open their bank app and read what it holds now. The stored
   * opening is worked backwards from it through everything already recorded
   * (`openingForTarget`), so history is untouched and today reads true.
   *
   * Left exactly as prefilled, nothing is rewritten: re-deriving on every save
   * would round away a cent each time the form was opened.
   */
  const ledger = useMemo(
    () => (existing ? selectAccountLedgers(state).get(existing.id) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [existing?.id],
  );
  const initialBalanceText = useMemo(() => {
    const held = ledger?.balanceMinor ?? existing?.openingBalanceMinor ?? 0;
    // A credit card is asked as what you OWE: a balance of −45,000 reads 45,000.
    const minor = existing?.isCard ? -held : held;
    return minor === 0 ? '' : String(toMajor(minor));
  }, [ledger, existing?.openingBalanceMinor]);
  const [balanceText, setBalanceText] = useState(initialBalanceText);
  // The second currency's balance, in that currency — its own ledger.
  const initialForeignText = useMemo(() => {
    if (!existing?.foreignCurrency) return '';
    const minor = selectAccountLedgers(state).get(foreignLegId(existing.id))?.balanceMinor ?? 0;
    return minor === 0 ? '' : String(toMajor(minor));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing?.id]);
  const [foreignBalanceText, setForeignBalanceText] = useState(initialForeignText);

  const brand = bankId ? BANKS.find((b) => b.id === bankId) : undefined;
  /*
   * How many OTHER accounts this bank already has — the edited one excluded, or
   * every edit of a lone HNB account would claim it has a duplicate.
   *
   * A second account at one bank is exactly when a nickname stops being
   * optional, so the hint under the field changes to say so.
   */
  const sameBankCount = brand
    ? state.cards.filter((c) => c.bankId === brand.id && c.id !== editId).length
    : 0;
  /*
   * A BANK is what makes the entry identifiable; the nickname only refines it.
   *
   * This used to also accept a typed name with no bank, which produced entries
   * with no brand, no logo and no way to match an incoming SMS to them.
   */
  /*
   * How many board lines this account funds — directly, or through a category
   * whose account it is.
   *
   * `resolveCardId` is the same resolution the board uses, so this counts
   * exactly the lines that would have their funding figure restated if the
   * currency changed. Income is excluded: it lands IN an account rather than
   * being funded out to one, so a salary line is not affected by this at all.
   */
  const fundedLineCount = editId
    ? state.subcategories.filter((sub) => {
        if (sub.type === 'income') return false;
        const category = state.categories.find((c) => c.id === sub.categoryId);
        return resolveCardId(sub.cardId, category?.cardId ?? null) === editId;
      }).length
    : 0;

  // Only worth warning about when the account is actually leaving the home
  // currency AND has something to restate.
  const foreignWithBills =
    currency !== homeCurrency.toUpperCase() && fundedLineCount > 0;

  /*
   * Where the bills could go — other accounts in the home currency.
   *
   * Foreign ones are excluded because moving bills from one foreign account to
   * another solves nothing: the figure would still be restated, just into a
   * different currency. This account itself is excluded for the obvious reason.
   */
  const homeAccounts = state.cards.filter(
    (card) =>
      card.id !== editId &&
      accountCurrency(card, homeCurrency) === homeCurrency.toUpperCase(),
  );
  const [movingFunding, setMovingFunding] = useState(false);

  const canSave = Boolean(brand);
  /*
   * A cash wallet has no number, branch, holder or SMS to match — the form
   * shrinks to what cash actually has: a name and what is in it.
   */
  const isCash = !isCard && bankId === 'cash';

  function handleSave() {
    if (!brand) return;

    /*
     * Reveal validation and stop, rather than saving a number that can never
     * match.
     *
     * The button stays ENABLED while a number is invalid: a disabled button
     * with no stated reason reads as the app being broken, and the reason is
     * exactly what pressing it now surfaces.
     */
    if (accountNumberError || foreignAccountNumberError) {
      setShowErrors(true);
      return;
    }
    /*
     * Last-4 is what matches an incoming SMS to this entry.
     *
     * The VISIBLE number wins, and the stored value is only a fallback. It used
     * to be the other way round — the stored `last4` was preferred so that
     * switching Account <-> Card, which clears the other type's number field,
     * could not silently blank the digits and break matching.
     *
     * That protected the wrong case. Editing an account number is a deliberate
     * act and must take effect: observed on the user's own device, changing a
     * DFCC number from ...7427 to ...5584 kept the stale 7427, so the new
     * number matched nothing and every message from that account went
     * unrecognised — with nothing on screen to say why.
     *
     * The Account<->Card concern is still handled, by falling back to the
     * stored value only when the visible field is EMPTY, which is exactly the
     * state a type switch produces.
     */
    const visibleNumber = isCard ? cardNumber : accountNumber;
    const derivedLast4 =
      visibleNumber.replace(/\D/g, '').slice(-4) ||
      last4.replace(/\D/g, '').slice(-4) ||
      existing?.last4 ||
      null;

    const patch = {
      // The "Cash" brand makes a cash wallet (see accounts/logic/wallets);
      // anything else is a bank account or card. Existing rows keep their kind.
      kind: (!isCard && bankId === 'cash' ? 'wallet' : existing?.kind === 'wallet' ? 'bank' : (existing?.kind ?? 'bank')) as Card['kind'],
      isCard,
      bankId,
      bankName: brand?.name ?? existing?.bankName ?? null,
      nickname: nickname.trim() || null,
      last4: derivedLast4,
      icon: isCard ? 'card-outline' : bankId === 'cash' ? 'cash-outline' : 'wallet-outline',
      targetMinor: existing?.targetMinor ?? null,
      cardNumber: isCard ? (secretsUnlocked ? cardNumber.trim() || null : (existing?.cardNumber ?? null)) : null,
      cvv: isCard ? (secretsUnlocked ? cvv.trim() || null : (existing?.cvv ?? null)) : null,
      expiry: isCard ? (secretsUnlocked ? expiry.trim() || null : (existing?.expiry ?? null)) : null,
      accountNumber: !isCard ? accountNumber.trim() || null : null,
      /*
       * The second leg, stored only when the user actually declared one.
       *
       * `foreignLast4` falls back to the PRIMARY number's tail: a bank that
       * holds both currencies behind one account leaves the second number
       * blank, and the foreign leg is then reachable at the same digits — which
       * is exactly what SMS matching needs to recognise it.
       */
      foreignAccountNumber:
        !isCard && showForeignAccount ? foreignAccountNumber.trim() || null : null,
      foreignCurrency: !isCard && showForeignAccount ? foreignCurrency : null,
      foreignLast4:
        !isCard && showForeignAccount
          ? (foreignAccountNumber.replace(/\D/g, '').slice(-4) ||
              accountNumber.replace(/\D/g, '').slice(-4)) || null
          : null,
      branch: !isCard ? branch.trim() || null : null,
      holderName: holderName.trim() || null,
      bankCode: !isCard ? bankCode.trim() || null : null,
      /*
       * Stored as null when it matches the home currency.
       *
       * Keeps the common case indistinguishable from every row that predates
       * the column, so "no currency named" has exactly one meaning in the data
       * rather than two that must agree.
       */
      currency: currency && currency !== homeCurrency.toUpperCase() ? currency : null,
      openingBalanceMinor: existing?.openingBalanceMinor ?? 0,
    };

    const typed = typedBalance();
    const savedId = editId
      ? (state.updateCard(editId, patch), editId)
      : state.addCard({ ...patch, sortOrder: state.cards.length }).id;
    if (typed !== null) state.setAccountBalance(savedId, typed);
    // "Use on all my accounts": the same holder on every account and card.
    if (holderForAll && holderName.trim()) {
      for (const other of state.cards) {
        if (other.id !== savedId && other.holderName !== holderName.trim()) state.updateCard(other.id, { holderName: holderName.trim() });
      }
    }
    if (!isCard && showForeignAccount && foreignBalanceText.trim() !== initialForeignText.trim()) {
      state.setAccountBalance(savedId, parseAmount(foreignBalanceText) ?? 0, 'foreign');
    }
    onClose();
  }

  /**
   * The figure the user typed, when they changed it — else null.
   *
   * Recorded as a checkpoint "as of now" (see `setAccountBalance`), not folded
   * into the opening balance: the ledger anchors to the latest checkpoint, so
   * an opening shifted backwards would simply be absorbed by the next bank
   * message's figure, and the user's correction would vanish.
   */
  function typedBalance(): number | null {
    if (balanceText.trim() === initialBalanceText.trim()) return null;
    const typed = parseAmount(balanceText) ?? 0;
    // Owed on a card is money the card is SHORT: stored as a negative balance.
    return isCard ? -typed : typed;
  }


  /*
   * The bank list is a STEP inside this sheet, not a sheet of its own.
   *
   * Twenty brands need the full height to be scannable, but stacking a second
   * modal on top of a form loses the sense of where you are — and dismissing it
   * risks dismissing the form underneath. Swapping the sheet's own body, with a
   * back button in place of the icon, keeps one presentation and one obvious way
   * out of each step.
   */
  const [pickingBank, setPickingBank] = React.useState(false);
  /*
   * The bank search text lives HERE, not inside `BankList`.
   *
   * Choosing a bank swaps this component's whole returned tree for a different
   * `BottomSheet`, so a `useState` inside the list is torn down and re-created
   * on the very first keystroke — the field cleared itself after one letter and
   * the filter never ran. Owning it at the level that survives the swap is what
   * makes typing work at all.
   */
  const [bankQuery, setBankQuery] = React.useState('');

  if (pickingBank) {
    return (
      <BottomSheet
        visible
        onClose={onClose}
        onBack={() => setPickingBank(false)}
        title="Choose bank"
        scroll
      >
        <BankList
          selectedId={bankId}
          query={bankQuery}
          onQueryChange={setBankQuery}
          onSelect={(id) => {
            setBankId(id);
            setPickingBank(false);
            setBankQuery('');
          }}
        />
      </BottomSheet>
    );
  }

  return (
    /*
      A fragment, because the move-bills picker is a SIBLING of the form sheet,
      not a child of it.

      Nested among the form's children it never appeared. It also cannot use
      `asRoute` — that renders the chrome BARE, with no positioning of its own,
      which is right only for an expo-router modal screen that is already the
      native sheet. As a sibling `<Modal>` it presents over the form correctly.
    */
    <>
    <BottomSheet
      visible
      onClose={onClose}
      title={editId ? (isCash ? 'Edit wallet' : 'Edit') : 'Add account or card'}
      icon={isCard ? 'card-outline' : isCash ? 'cash-outline' : 'wallet-outline'}
      iconColor={colors.accent}
      scroll
      footer={
        <GradientButton
          label={editId ? 'Save changes' : isCard ? 'Add card' : 'Add account'}
          icon="checkmark"
          onPress={handleSave}
          disabled={!canSave}
        />
      }
    >
          {/* Step 1: account or card — a clear segmented choice. */}
          {isCash && editId ? null : (
          <Segmented
            options={[
              { key: 'account', label: 'Account', icon: 'wallet-outline' },
              { key: 'card', label: 'Card', icon: 'card-outline' },
            ]}
            selectedKey={isCard ? 'card' : 'account'}
            onSelect={(key) => setIsCard(key === 'card')}
          />
          )}

          {/* Step 2: bank — one row that opens the list as its own step. */}
          {isCash && editId ? null : (
            <BankField selectedId={bankId} onPress={() => setPickingBank(true)} />
          )}

          {/*
            ONE name field, not two.

            The bank above already says what this account formally is, so the
            only thing left to ask is what the user calls it — and asking that
            once, in the words they would actually use, is what tells three
            accounts at the same bank apart.
          */}
          <Field
            label="Nickname (optional)"
            value={nickname}
            onChangeText={setNickname}
            placeholder={isCard ? 'e.g. Visa, Everyday card' : isCash ? 'e.g. Wallet, Home cash' : 'e.g. Salary, Joint, Rent'}
          />
          {isCash ? null : (
          <Text variant="caption" tone="muted" style={{ marginTop: -space.xs }}>
            {sameBankCount > 0
              ? `You already have ${sameBankCount} ${brand?.shortName ?? 'other'} account${sameBankCount === 1 ? '' : 's'} — a nickname keeps them apart.`
              : `Your own name for it. Leave it empty and it shows as ${brand?.shortName ?? 'the bank'}.`}
          </Text>
          )}

          {isCash ? (
            <View style={{ gap: space.xs }}>
              <Field
                label={`Cash in hand (${currency})`}
                value={balanceText}
                onChangeText={(text) => setBalanceText(text.replace(/[^0-9.\-]/g, ''))}
                placeholder="Count what is in it"
                keyboardType="decimal-pad"
              />
              <Text variant="caption" tone="muted">
                {existing
                  ? 'Change this to match what you counted. Past months stay as recorded.'
                  : 'What the wallet holds today. Cash you take out or spend moves it from here.'}
              </Text>
            </View>
          ) : (
          <>
          <Field
            label={isCard ? 'Name on card' : 'Account holder'}
            value={holderName}
            onChangeText={setHolderName}
            placeholder="Name printed on the account or card"
          />
          {holderName.trim() && state.cards.some((c) => c.id !== existing?.id && c.holderName !== holderName.trim()) ? (
            <Pressable
              onPress={() => setHolderForAll((v) => !v)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: holderForAll }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: -space.xs }}
            >
              <Ionicons name={holderForAll ? 'checkbox' : 'square-outline'} size={20} color={holderForAll ? colors.accent : colors.inkMuted} />
              <Text variant="small" tone="secondary">Use this name on all my accounts and cards</Text>
            </Pressable>
          ) : null}

          {/* Step 4: the identifying details for each type. */}
          {isCard && !secretsUnlocked ? (
            <View style={{ gap: space.xs }}>
              <Label>Card number, expiry, CVV</Label>
              <Text variant="caption" tone="muted">
                {existing?.last4 ? `•••• ${existing.last4} · ` : ''}Encrypted on this phone.
              </Text>
              <Button
                label="Unlock to edit"
                icon="lock-open-outline"
                variant="ghost"
                size="sm"
                onPress={() => void unlockSecrets()}
              />
            </View>
          ) : isCard ? (
            <>
              <Field
                label="Card number"
                value={cardNumber}
                onChangeText={setCardNumber}
                placeholder="4242 4242 4242 4242"
                keyboardType="numeric"
              />
              <Row gap={space.md}>
                <Field
                  label="Expiry"
                  value={expiry}
                  onChangeText={(t) => setExpiry((prev) => formatExpiryInput(t, prev))}
                  placeholder="MM/YY"
                  keyboardType="numeric"
                  maxLength={5}
                  style={{ flex: 1 }}
                />
                <Field
                  label="CVV"
                  value={cvv}
                  onChangeText={setCvv}
                  placeholder="123"
                  keyboardType="numeric"
                  style={{ flex: 1 }}
                />
              </Row>
            </>
          ) : (
            <>
              {/*
                Currency BESIDE its account number, and a second pair for a
                relationship that holds two.

                A foreign-currency account splits two ways at Sri Lankan banks:
                some put both currencies behind one number, some issue a number
                per currency. Pairing the two fields covers both — one pair for
                the ordinary account, and an optional second for the other
                currency, which the user adds only when their bank works that
                way.

                The second number exists for MATCHING, not funding: bills still
                point at one card and fund in the home currency. What it buys is
                recognising a bank message about the foreign leg, which is what
                lets a USD-to-LKR conversion between the user's own two numbers
                be identified as an internal move rather than counted as a spend.
              */}
              {/*
                ONE block for the account numbers, not two stacked sections.

                They were separate `View`s with their own labels, so the second
                pair read as an unrelated section rather than as the same
                account's other currency — and with no separation between them
                the labels sat as close to the row above as to their own field.
                Grouping them under a single heading, with the rows evenly
                spaced inside, makes the pairing structural rather than implied.
              */}
              <View style={{ gap: space.sm }}>
                <Label>ACCOUNT NUMBER</Label>

                {/* `align="center"` — the dropdown and the field are the same
                    height, so centring keeps them on one baseline regardless of
                    which grows first. `flex-end` tied them to the bottom edge,
                    which drifted whenever one had a helper line. */}
                <Row gap={space.sm} align="center">
                  <CurrencySelect
                    value={currency}
                    options={CURRENCY_OPTIONS(homeCurrency)}
                    onSelect={setCurrency}
                  />
                  <Field
                    label=""
                    value={accountNumber}
                    onChangeText={setAccountNumber}
                    placeholder="e.g. 100200300456"
                    keyboardType="numeric"
                    error={showErrors ? accountNumberError : null}
                    style={{ flex: 1 }}
                  />
                </Row>

                {/*
                  The number is valid but has never appeared in a message.

                  Amber, inset to the field, and never blocking: banks mask
                  account numbers to their own taste, so the tail on a statement
                  is often not the tail in the SMS. Getting this wrong fails
                  silently — the account simply never matches — which is exactly
                  why it is worth saying out loud here.
                */}
                {accountUnseen ? (
                  <Row gap={6} align="flex-start" style={{ marginLeft: 96 }}>
                    <Ionicons name="alert-circle-outline" size={14} color={colors.pending} />
                    <Text variant="caption" tone="secondary" style={{ flex: 1 }}>
                      No message from this account yet — check the digits your bank actually
                      shows in its texts.
                    </Text>
                  </Row>
                ) : null}

                {showForeignAccount ? (
                  <>
                    <Row gap={space.sm} align="center">
                      <CurrencySelect
                        value={foreignCurrency}
                        options={CURRENCY_OPTIONS(homeCurrency).filter((o) => o.key !== currency)}
                        onSelect={setForeignCurrency}
                      />
                      <Field
                        label=""
                        value={foreignAccountNumber}
                        onChangeText={setForeignAccountNumber}
                        placeholder="Same number, or a second one"
                        keyboardType="numeric"
                        error={showErrors ? foreignAccountNumberError : null}
                        style={{ flex: 1 }}
                      />
                    </Row>

                    {/*
                      Helper and Remove on one line, and INSET to where the
                      account number starts.

                      Remove used to sit against the form's right edge beside a
                      distant heading, so it read as an action on the whole
                      section rather than on the row above it. Aligned to the
                      field it removes, with the explanation on the same line,
                      the pair reads as a footnote to that row.
                    */}
                    <Row justify="space-between" align="flex-start" gap={space.sm} style={{ marginLeft: 96 }}>
                      <Text variant="caption" tone="muted" style={{ flex: 1 }}>
                        Leave blank if both currencies share the number above.
                      </Text>
                      <Pressable
                        onPress={() => {
                          // Clearing the fields as well as hiding them: a number
                          // left behind an invisible row would keep matching SMS
                          // for an account the user believes they removed.
                          setShowForeignAccount(false);
                          setForeignAccountNumber('');
                        }}
                        accessibilityRole="button"
                        accessibilityLabel="Remove second currency"
                        accessible
                        hitSlop={8}
                        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, flexShrink: 0 })}
                      >
                        <Text variant="caption" color={colors.danger} style={{ fontWeight: '700' }}>
                          Remove
                        </Text>
                      </Pressable>
                    </Row>
                  </>
                ) : (
                  /* Inset to the account number's left edge, so the action
                     lines up with the column it adds a row to. */
                  <View style={{ marginLeft: 96 }}>
                    <Button
                      label="Add a second currency"
                      icon="add"
                      variant="ghost"
                      size="sm"
                      onPress={() => setShowForeignAccount(true)}
                    />
                  </View>
                )}
              </View>
              <Row gap={space.md}>
                <Field label="Branch" value={branch} onChangeText={setBranch} placeholder="e.g. Kelaniya" style={{ flex: 1 }} />
                <Field label="Bank code" value={bankCode} onChangeText={setBankCode} placeholder="e.g. 7010" style={{ flex: 1 }} />
              </Row>
              <View style={{ gap: space.xs }}>
                <Field
                  label={`Current balance (${currency})`}
                  value={balanceText}
                  onChangeText={(text) => setBalanceText(text.replace(/[^0-9.\-]/g, ''))}
                  placeholder="As your banking app shows it"
                  keyboardType="decimal-pad"
                />
                <Text variant="caption" tone="muted">
                  {existing
                    ? 'Change this to match your bank. Past months stay as recorded.'
                    : 'What the account holds today. Payments and transfers you record move it from here.'}
                </Text>
              </View>
              {showForeignAccount ? (
                <Field
                  label={`Current balance (${foreignCurrency})`}
                  value={foreignBalanceText}
                  onChangeText={(text) => setForeignBalanceText(text.replace(/[^0-9.\-]/g, ''))}
                  placeholder={`What the ${foreignCurrency} side holds today`}
                  keyboardType="decimal-pad"
                />
              ) : null}
            </>
          )}

          </>
          )}

          {/*
            A CARD's currency still needs its own control.

            The account branch above pairs currency with its number, which is
            the shape that matters for a bank account. A card has no account
            number to pair with, so it keeps a plain picker — and a
            foreign-currency card is as real as a foreign-currency account.
          */}
          {isCard ? (
            <View style={{ gap: space.sm }}>
              <Label>CURRENCY</Label>
              <CurrencySelect
                value={currency}
                options={CURRENCY_OPTIONS(homeCurrency)}
                onSelect={setCurrency}
              />
              <Field
                label={`Amount owed (${currency})`}
                value={balanceText}
                onChangeText={(text) => setBalanceText(text.replace(/[^0-9.\-]/g, ''))}
                placeholder="As your card statement shows it"
                keyboardType="decimal-pad"
              />
              <Text variant="caption" tone="muted">
                What you owe on this card today. Purchases add to it; payments to the card take it down.
              </Text>
            </View>
          ) : null}

          {/*
            The trap this catches: switching an account that FUNDS BILLS.

            Bills are always planned in the home currency, so an account holding
            something else restates its funding total in its own money —
            LKR 158,347 of bills on a USD account correctly becomes "USD 490".
            Correct, and almost never what the person meant: the usual setup is
            a USD account that RECEIVES the salary beside a local account the
            bills are actually paid from, and they have just converted the
            wrong one of the two.

            A warning rather than a block, because the other reading is real —
            someone genuinely paying a dollar subscription from a dollar
            account wants exactly this. It states the count and the consequence
            and lets them decide, which is the only honest thing to do when
            both answers are legitimate.
          */}
          {foreignWithBills ? (
            <Row
              gap={space.sm}
              align="flex-start"
              style={{
                backgroundColor: `${colors.pending}14`,
                borderRadius: radius.md,
                paddingHorizontal: space.md,
                paddingVertical: space.sm,
              }}
            >
              <Ionicons name="alert-circle-outline" size={16} color={colors.pending} />
              <View style={{ flex: 1, gap: space.sm }}>
                <Text variant="caption" tone="secondary">
                  {fundedLineCount} {fundedLineCount === 1 ? 'bill is' : 'bills are'} funded from
                  this account. Their amounts stay in {homeCurrency} and will show here converted to{' '}
                  {currency}. If this account only receives your salary, move them to a{' '}
                  {homeCurrency} account.
                </Text>

                {/*
                  The fix, offered where the problem is stated.

                  Without this the advice is "go and repoint 25 bills by hand",
                  which is true and useless. Only shown when there is somewhere
                  to move them TO — with no other home-currency account the
                  suggestion would be a dead end, and the honest thing is to
                  say nothing rather than offer a button that cannot work.
                */}
                {homeAccounts.length > 0 && !movingFunding ? (
                  <Button
                    label={`Move ${fundedLineCount === 1 ? 'it' : 'them'} to another account`}
                    icon="swap-horizontal-outline"
                    variant="secondary"
                    size="sm"
                    onPress={() => setMovingFunding(true)}
                  />
                ) : null}

                {/*
                  The destination list expands IN PLACE, not in a second sheet.

                  This form is itself a native modal, and iOS will not present
                  another from inside one that is already up — a nested sheet
                  simply never appeared, and the button silently did nothing.
                  Expanding inline sidesteps the limitation entirely, and it is
                  the better interaction anyway: the choice stays next to the
                  warning that prompted it, and the answer is visible without
                  losing sight of the account being edited.
                */}
                {movingFunding ? (
                  <View style={{ gap: space.xs }}>
                    <Text variant="caption" tone="muted">
                      Move to — bills keep their amounts and categories; your salary stays here.
                    </Text>
                    {homeAccounts.map((card) => {
                      const label = accountLabel(card);
                      return (
                        <Pressable
                          key={card.id}
                          onPress={() => {
                            if (editId) state.moveAccountFunding(editId, card.id);
                            setMovingFunding(false);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Move to ${label.primary}`}
                          style={({ pressed }) => ({
                            opacity: pressed ? 0.6 : 1,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: space.sm,
                            backgroundColor: colors.surface,
                            borderRadius: radius.md,
                            borderWidth: 1,
                            borderColor: colors.hairline,
                            paddingHorizontal: space.md,
                            paddingVertical: space.sm,
                          })}
                        >
                          <BankLogo
                            brand={resolveBrand({ bankId: card.bankId, bankName: card.bankName })}
                            size={26}
                          />
                          <Text variant="small" numberOfLines={1} style={{ flex: 1 }}>
                            {label.primary}
                          </Text>
                          <Ionicons name="arrow-forward" size={14} color={colors.accent} />
                        </Pressable>
                      );
                    })}
                    <Button
                      label="Cancel"
                      variant="ghost"
                      size="sm"
                      onPress={() => setMovingFunding(false)}
                    />
                  </View>
                ) : null}
              </View>
            </Row>
          ) : null}
    </BottomSheet>
    </>
  );
}

/**
 * A compact currency picker, sized to sit beside an account number.
 *
 * A pill row cannot do this job here. Five codes need the full width of the
 * form, and squeezed into the space an account number leaves they render as
 * clipped circles with no readable label — worse than no control at all. The
 * currency also belongs WITH its number ("this number holds LKR"), which is a
 * pairing a full-width row above the field cannot express.
 *
 * Opens as a POPOVER anchored under the field, not a sheet. Five three-letter
 * codes do not justify a modal that covers the form, animates in, and has to be
 * dismissed — the choice is small enough that it should feel like the field
 * expanding rather than like leaving the screen.
 */
function CurrencySelect({
  value,
  options,
  onSelect,
}: {
  value: string;
  options: { key: string; label: string }[];
  onSelect: (key: string) => void;
}) {
  const { colors, radius, space, shadow } = useTheme();
  const [open, setOpen] = useState(false);

  return (
    /*
      `zIndex` on the wrapper, so the open list paints over the fields BELOW it.

      Without it the popover is drawn in tree order and the branch/bank-code
      row sits on top of the options — the list appears to be cut off halfway.
    */
    <View style={{ zIndex: open ? 10 : 0 }}>
      <Pressable
        onPress={() => setOpen((current) => !current)}
        accessibilityRole="button"
        accessibilityLabel={`Currency, ${value}. Tap to change.`}
        accessible
        style={({ pressed }) => ({
          opacity: pressed ? 0.7 : 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          // Fixed width so the account number beside it starts at the same x on
          // every row, which is what makes two stacked pairs read as a column.
          width: 88,
          paddingHorizontal: space.sm,
          paddingVertical: 13,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: open ? colors.accent : colors.hairline,
          backgroundColor: colors.surface,
        })}
      >
        <Text variant="body" style={{ flex: 1, fontWeight: '700' }} numberOfLines={1}>
          {value}
        </Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color={colors.inkMuted} />
      </Pressable>

      {open ? (
        /*
          `position: absolute` so the list floats over the form rather than
          pushing every field below it down and back up again — a layout jump
          on open is exactly what makes a picker feel heavier than it is.
        */
        <View
          style={[
            {
              position: 'absolute',
              top: 52,
              left: 0,
              width: 88,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: colors.hairline,
              backgroundColor: colors.surface,
              overflow: 'hidden',
            },
            shadow.lifted,
          ]}
        >
          {options.map((option, index) => {
            const active = option.key === value;
            return (
              <React.Fragment key={option.key}>
                {index > 0 ? <Divider /> : null}
                <Pressable
                  onPress={() => {
                    onSelect(option.key);
                    setOpen(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  accessible
                  style={({ pressed }) => ({
                    paddingHorizontal: space.sm,
                    paddingVertical: 11,
                    backgroundColor: pressed
                      ? colors.surfaceSunken
                      : active
                        ? colors.accentSoft
                        : 'transparent',
                  })}
                >
                  <Text
                    variant="body"
                    color={active ? colors.accent : colors.ink}
                    style={{ fontWeight: active ? '700' : '500' }}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              </React.Fragment>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/**
 * A two-option segmented control (Account / Card). Bigger tap targets and a
 * clearer selected state than a pill row, since this is the first choice made.
 */
/**
 * The bank, as one row on the form — logo, name, and a chevron into the list.
 *
 * Replaces a permanently-expanded grid: twenty brands at four across is five
 * rows of tiles, which pushed every other field below the fold. Picking a bank
 * is a once-per-account decision, so the form only needs to show WHICH bank,
 * with the alternatives one tap away.
 */
function BankField({
  selectedId,
  onPress,
}: {
  selectedId: string | null;
  onPress: () => void;
}) {
  const { colors, radius, space } = useTheme();
  const brand = selectedId ? BANKS.find((b) => b.id === selectedId) : undefined;

  return (
    <View style={{ gap: space.sm }}>
      <Label>Bank</Label>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={brand ? `Bank: ${brand.name}. Tap to change.` : 'Choose a bank'}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: colors.hairline,
          backgroundColor: colors.surface,
          opacity: pressed ? 0.75 : 1,
        })}
      >
        {brand ? (
          <BankLogo brand={brand} size={32} />
        ) : (
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: radius.sm,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.surfaceSunken,
            }}
          >
            <Ionicons name="business-outline" size={16} color={colors.inkMuted} />
          </View>
        )}
        <Text
          variant="body"
          style={{ flex: 1 }}
          tone={brand ? 'ink' : 'muted'}
          numberOfLines={1}
        >
          {brand?.name ?? 'Choose a bank'}
        </Text>
        <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
      </Pressable>
    </View>
  );
}

/**
 * Every bank as a full-width row: logo, name, and a tick on the current one.
 *
 * A list rather than a grid of tiles. Twenty brands at four across meant a
 * 60pt-wide label under each logo, so anything longer than "Sampath" was
 * truncated and the user was really picking by logo alone. Full-width rows show
 * the whole name, sort scannably, and give a proper touch target.
 *
 * Search matches the SHORT name as well as the full one, because that is what
 * people actually type — "BOC", "HNB", "NTB" — and a filter that only knew
 * "Bank of Ceylon" would come back empty for the most natural query.
 */
function BankList({
  selectedId,
  query,
  onQueryChange,
  onSelect,
}: {
  selectedId: string | null;
  /** Controlled by the form — see `bankQuery` there for why it lives outside. */
  query: string;
  onQueryChange: (next: string) => void;
  onSelect: (id: string | null) => void;
}) {
  const { colors, radius, space } = useTheme();

  const matches = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return BANKS;
    return BANKS.filter(
      (brand) =>
        brand.name.toLowerCase().includes(q) || brand.shortName.toLowerCase().includes(q),
    );
  }, [query]);

  return (
    <View style={{ gap: space.sm }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          paddingHorizontal: space.md,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: colors.hairline,
          backgroundColor: colors.surface,
        }}
      >
        <Ionicons name="search" size={16} color={colors.inkMuted} />
        <TextInput
          value={query}
          onChangeText={onQueryChange}
          placeholder="Search bank…"
          placeholderTextColor={colors.inkMuted}
          autoCorrect={false}
          accessibilityLabel="Search bank"
          style={{ flex: 1, paddingVertical: 11, fontSize: 15, color: colors.ink }}
        />
        {query ? (
          <Pressable
            onPress={() => onQueryChange('')}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={10}
          >
            <Ionicons name="close-circle" size={16} color={colors.inkMuted} />
          </Pressable>
        ) : null}
      </View>

      {matches.length === 0 ? (
        <Surface>
          <Text variant="caption" tone="muted">
            No bank matches “{query.trim()}”. Leave it unset and just name the account.
          </Text>
        </Surface>
      ) : (
        <Surface padded={false}>
          {matches.map((brand, index) => {
            const selected = selectedId === brand.id;
            return (
              <View key={brand.id}>
                {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                <Pressable
                  // Tapping the current one clears it, so "no particular bank"
                  // stays reachable without a separate "None" row.
                  onPress={() => onSelect(selected ? null : brand.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={brand.name}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.md,
                    paddingHorizontal: space.lg,
                    paddingVertical: space.sm + 2,
                    backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
                  })}
                >
                  <BankLogo brand={brand} size={34} />
                  <View style={{ flex: 1 }}>
                    <Text
                      variant="body"
                      style={{ fontWeight: selected ? '700' : '400' }}
                      numberOfLines={1}
                    >
                      {brand.name}
                    </Text>
                    {/* The short name, shown only when it adds something. It is
                        what the user is most likely to have typed to get here,
                        and repeating it under an identical full name would be
                        noise rather than confirmation. */}
                    {brand.shortName.toLowerCase() !== brand.name.toLowerCase() ? (
                      <Text variant="caption" tone="muted" numberOfLines={1}>
                        {brand.shortName}
                      </Text>
                    ) : null}
                  </View>
                  {selected ? (
                    <Ionicons name="checkmark-circle" size={20} color={colors.accent} />
                  ) : null}
                </Pressable>
              </View>
            );
          })}
        </Surface>
      )}
    </View>
  );
}
