import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter, useScrollToTop } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheet, Button, Divider, Glyph, GradientButton, Label, ListRow, Row, Section, Surface, Text } from '~/shared/components/ui';
import { MINI_APPS, parseEnabled } from '~/shared/lib/miniApps';
import { AddOnsSheet } from '~/features/addons/components/AddOnsSheet';
import { useTabBarClearance } from '~/shared/components/TabBar';
import { PinPad } from '~/shared/components/PinPad';
import { SMART_DETECT_NAME } from '~/features/sms/components/SmartDetectBadge';
import { canUse, inheritedPerks, planById, PLANS, type Perk, type PlanId } from '~/features/budget/logic/plans';
import { clearPin, hasPin, setPin, verifyPin } from '~/shared/lib/appPin';
import { lockAreaName } from '~/shared/components/AppLockGate';
import {
  LOCK_AREAS,
  lockedAreas,
  PRIVATE_AREAS,
  weakensLock,
  type LockArea,
  type LockScope,
} from '~/shared/lib/lockPolicy';
import {
  canUseBiometrics,
  confirmWithBiometrics,
  describeBiometric,
} from '~/shared/lib/biometrics';
import {
  useAppStore,
} from '../../src/store/useAppStore';
import { settingsRepo, SETTINGS_KEYS } from '../../src/db/repositories';
import { HERO_GRADIENTS, ON_GRADIENT } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { CURRENCIES } from '~/features/rates/logic/currencies';
import { ClearDataSheet } from '~/features/backup/components/ClearDataSheet';
import { aiUsageToday, isAiEnabled } from '~/features/health/services/aiSettings';
import { ClearTextButton, Field } from '~/shared/components/forms';
import { exportDatabaseWithPassphrase } from '~/db/devExport';
import { CATEGORY_COLORS } from '~/shared/data/categoryColors';

/**
 * One hue per settings row, from the curated category set (checked in both
 * themes as a solid fill behind white). Distinct hues let a row be found by
 * colour, the way iOS Settings works — and no two neighbouring rows share one.
 */
const hue = (label: string) => CATEGORY_COLORS.find((c) => c.label === label)?.value ?? '#475569';



/**
 * The one screen that isn't the plan itself: preferences, the things you
 * manage occasionally (accounts, income, loans), reminders, and the
 * destructive reset. Grouped as a settings list rather than the board's card
 * layout, since these are controls, not data.
 */
/**
 * The three figures the board can convert with, and when each is right.
 *
 * "Safe" leads as the default because the riskier mistake is planning future
 * dollar income at the spot rate: that over-commits the budget the moment the
 * rupee strengthens, whereas a conservative figure merely under-promises.
 */

export default function SettingsScreen() {
  const tabScrollRef = useRef<ScrollView>(null);
  // Tapping this tab again while on it scrolls back to the top.
  useScrollToTop(tabScrollRef);
  const { colors, space, radius } = useTheme();
  const tabClearance = useTabBarClearance();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // Re-read on focus: the AI sheet changes these, and a report read elsewhere
  // uses up one of today's reads.
  const [aiEnabled, setAiEnabledState] = useState(isAiEnabled());
  const [aiUsage, setAiUsage] = useState(aiUsageToday());
  useFocusEffect(
    useCallback(() => {
      setAiEnabledState(isAiEnabled());
      setAiUsage(aiUsageToday());
    }, []),
  );

  const state = useAppStore();
  const enabled = parseEnabled(state.miniApps);


  const [clearOpen, setClearOpen] = useState(false);
  // Seven taps on the version line reveal the Developer section (this session only).
  const [versionTaps, setVersionTaps] = useState(0);
  const developerMode = versionTaps >= 7;
  const [devExportOpen, setDevExportOpen] = useState(false);
  const [rateText, setRateText] = useState(String(state.usdRate));
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [currencyQuery, setCurrencyQuery] = useState('');

  /*
   * What the rates row shows on the right.
   *
   * The app used to hold ONE rate and could name it ("LKR 323.25"). It now
   * holds a table, and for a board whose foreign money is not dollars the USD
   * figure is irrelevant — so this reports coverage instead, and falls back to
   * naming the headline pair when there is nothing else to say.
   */
  const rateSummary = useMemo(() => {
    const count = Object.keys(state.rates).filter(
      (code) => code !== state.currency.toUpperCase(),
    ).length;
    if (count === 0) return 'Not set';
    return count === 1 ? '1 currency' : `${count} currencies`;
  }, [state.rates, state.currency]);
  /** Which PIN flow is open: setting one to enable the lock, or changing it. */
  const [pinSetup, setPinSetup] = useState<PinPurpose | null>(null);
  const [plansOpen, setPlansOpen] = useState(false);
  /**
   * What this device actually asks for — "Face ID", "Fingerprint", "Iris"… —
   * resolved at runtime. Never hardcoded: an Android phone has no Face ID, and
   * naming a sensor the user does not have is worse than saying "Biometrics".
   */
  const [biometricLabel, setBiometricLabel] = useState('');
  /** Whether the device can actually authenticate — gates the biometric row. */
  const [biometricsAvailable, setBiometricsAvailable] = useState(false);
  // Name the enrolled biometric so the row says what will actually be asked
  // for, rather than listing every possibility on every device.
  useEffect(() => {
    void describeBiometric().then(setBiometricLabel);
    // Specifically a *biometric*, not merely a device passcode: the toggle
    // offers Face ID / Touch ID, so a passcode-only phone must read as
    // unavailable rather than enabling a switch that falls through to a
    // passcode prompt the unlock screen is designed to avoid.
    void canUseBiometrics().then(setBiometricsAvailable);
  }, []);
  const [themeOpen, setThemeOpen] = useState(false);
  const [addOnsOpen, setAddOnsOpen] = useState(false);




  /**
   * A PIN check waiting on the verify sheet — set by `confirmIdentity` on a
   * device with no biometric, resolved by the sheet.
   */
  const [pinVerify, setPinVerify] = useState<{ resolve: (ok: boolean) => void } | null>(null);
  /** The one App lock sheet: off, whole app, private areas or custom. */
  const [lockOpen, setLockOpen] = useState(false);
  /** A choice waiting on PIN setup (no-biometric devices) before it applies. */
  const pendingChoice = React.useRef<{ scope: LockScope; areas: LockArea[] } | null>(null);

  /**
   * Prove the person holding the phone is its owner before the lock is
   * weakened: Face ID / Touch ID (falling back to the device passcode, as the
   * unlock screen does), or the app PIN on a device without a biometric.
   */
  async function confirmIdentity(reason: string): Promise<boolean> {
    if (biometricsAvailable) return confirmWithBiometrics(reason);
    if (!(await hasPin())) return true; // Nothing to check against — see unlockMethod.
    return new Promise<boolean>((resolve) =>
      // After the App lock sheet has finished dismissing — iOS will not present
      // a second modal while one is still animating away.
      setTimeout(() => setPinVerify({ resolve }), 450),
    );
  }

  /**
   * Apply a choice from the App lock sheet. One place for all four moves:
   *
   * - **Off** asks for Face ID / the PIN first. With a private or custom scope
   *   the Settings tab may be open to anyone holding the phone, so switching
   *   the lock off must not be one tap away. Any stored PIN goes with it.
   * - **Turning on** proves the biometric works first (`biometricOnly`: the
   *   device passcode is not proof the scan works, and the scan is what the
   *   lock will ask for) — or, with no biometric, sets a PIN. There must be a
   *   proven way in before the door is locked.
   * - **Changing scope** re-asks only when it takes protection away.
   */
  async function applyLockChoice(choice: 'off' | LockScope, areas: LockArea[]) {
    setLockOpen(false);
    const name = biometricLabel || 'it is you';

    if (choice === 'off') {
      if (!state.appLockEnabled) return;
      if (!(await confirmIdentity(`Confirm ${name} to turn off App lock`))) return;
      state.setAppLockEnabled(false);
      await clearPin();
      return;
    }

    if (!state.appLockEnabled) {
      if (!biometricsAvailable) {
        pendingChoice.current = { scope: choice, areas };
        setTimeout(() => setPinSetup('enable'), 450);
        return;
      }
      const ok = await confirmWithBiometrics(
        `Confirm ${biometricLabel || 'your biometrics'} to turn on App lock`,
        { biometricOnly: true },
      );
      if (!ok) {
        Alert.alert(
          'App lock not enabled',
          `${biometricLabel || 'Biometric'} could not be confirmed, so the lock was left off. Without a working scan you would have no way back into the app.`,
        );
        return;
      }
      state.setAppLockScope(choice, areas);
      state.setAppLockEnabled(true);
      return;
    }

    const current = { scope: state.appLockScope, areas: state.appLockAreas };
    if (weakensLock(current, { scope: choice, areas })) {
      if (!(await confirmIdentity(`Confirm ${name} to change App lock`))) return;
    }
    state.setAppLockScope(choice, areas);
  }

  /** Called by the PIN sheet once a PIN is confirmed and stored. */
  function onPinStored(purpose: PinPurpose) {
    setPinSetup(null);
    if (purpose === 'enable') {
      const choice = pendingChoice.current ?? { scope: 'all' as LockScope, areas: [] };
      pendingChoice.current = null;
      state.setAppLockScope(choice.scope, choice.areas);
      state.setAppLockEnabled(true);
    }
  }

  /**
   * What the App lock row says. Written from the *user's* side — "You'll
   * need…" — not the app's.
   */
  const lockTarget =
    state.appLockScope === 'all'
      ? 'the app'
      : (() => {
          const names = lockedAreas(state.appLockScope, state.appLockAreas).map(lockAreaName);
          if (names.length === 0) return 'nothing yet';
          return names.length <= 2 ? names.join(' and ') : `${names.length} areas`;
        })();
  const lockSubtitle = !state.appLockEnabled
    ? 'Ask for your face or PIN before opening'
    : biometricsAvailable
      ? `You'll need ${biometricLabel || 'biometrics'} to open ${lockTarget}`
      : `You'll need your PIN to open ${lockTarget}`;
  const lockValue = !state.appLockEnabled
    ? 'Off'
    : state.appLockScope === 'all'
      ? 'Whole app'
      : state.appLockScope === 'private'
        ? 'Private'
        : 'Custom';

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      {/*
        Fixed header — stays pinned while the settings scroll beneath it.

        Matches the plan tab, which pins its own header the same way: a hairline
        under a canvas-coloured bar, so content passing behind it has a defined
        edge rather than fading into the same colour.
      */}
      <View
        style={{
          paddingTop: insets.top + space.sm,
          paddingBottom: space.sm,
          paddingHorizontal: space.lg,
          backgroundColor: colors.canvas,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        }}
      >
        <Row justify="space-between" align="center">
          <View style={{ gap: 1 }}>
            <Label>This device</Label>
            <Text variant="title">Settings</Text>
          </View>
        </Row>
      </View>

      <ScrollView
        ref={tabScrollRef}
        style={{ flex: 1, backgroundColor: colors.canvas }}
        contentContainerStyle={{
          paddingTop: space.md,
          paddingBottom: tabClearance,
          paddingHorizontal: space.lg,
          gap: space.lg,
        }}
        showsVerticalScrollIndicator={false}
      >

        {/* Plan — what the current tier is, and what the other one offers. */}
        <PlanCard plan={state.plan} onPress={() => setPlansOpen(true)} />

        {/* AI & automations — SMS → draft setup, the AI switch, and the terms. */}
        {/*
          Bordered in the Smart Detect gradient's start colour — the same blue
          the badge opens with — so the section reads as belonging to the
          feature rather than as generic settings. A single flat colour, not the
          gradient: a gradient border would need an extra wrapper view. Holds
          Smart Detect, AI and the terms together — the things that decide what
          happens to your data.
        */}
        {/*
          `sparkles` rather than a robot or a chip glyph: it is already the mark
          this app uses for Smart Detect — on the badge, the upgrade sheet and
          the draft card — so reusing it makes the section obviously the same
          feature. A different "AI" icon here would read as a second thing.
        */}
        <Section title="AI & AUTOMATIONS" accent={colors.gradientStart} icon="sparkles">
          <SettingRow
            icon="chatbox-ellipses-outline"
            color={colors.accent}
            // The Smart Detect gradient, matching its badge — this row opens the
            // setup for that feature, so it should look like it belongs to it.
            gradient={[colors.gradientStart, colors.gradientEnd]}
            title={`Setup ${SMART_DETECT_NAME}`}
            subtitle="Turn incoming bank SMS into drafts"
            valueLabel={canUse(state.plan, 'smartDetect') ? undefined : 'Premium'}
            onPress={() => router.push('/settings/sms-automation')}
          />
          <Divider />
          <SettingRow
            icon="pricetag-outline"
            color={colors.pending}
            title="Offers"
            subtitle="Promotions from your messages, with reminders before they end"
            valueLabel={state.offers.length > 0 ? String(state.offers.length) : undefined}
            onPress={() => router.push('/offers')}
          />
          <Divider />
          <SettingRow
            icon="sparkles-outline"
            // AI's own pink → purple, not the Smart Detect blue above, so the
            // AI row doesn't read as part of SMS setup.
            color={colors.aiGradientEnd}
            gradient={[colors.aiGradientStart, colors.aiGradientEnd]}
            title="AI features"
            subtitle={
              aiEnabled
                ? aiUsage.unlimited
                  ? 'On · using your own Google AI'
                  : `On · ${aiUsage.left} of ${aiUsage.limit} report reads left today`
                : 'Off · nothing is sent to AI'
            }
            valueLabel={aiEnabled ? 'On' : 'Off'}
            onPress={() => router.push('/settings/ai')}
          />
          <Divider />
          <SettingRow
            icon="document-text-outline"
            color={hue('Slate')}
            title="Terms & privacy"
            subtitle="How Dayly uses your data, in plain words"
            onPress={() => router.push('/settings/terms')}
          />


          {/*
            No catalog rows here on purpose.

            The shop catalog refreshes itself: at launch, and again whenever the
            app is foregrounded (which is when connectivity has usually come
            back). It never blocks a screen and never asks. A "Update catalog"
            button would only ever be pressed by someone who thought something
            was broken — and pressing it would do exactly what already happened
            a moment ago.
          */}
        </Section>

        {/*
          Optional extras — off by default.

          Everything else on the dashboard earns its place by being about money
          moving this month. A fuel log is genuinely useful to someone who drives
          and pure noise to someone who does not, so these are opt-in rather than
          shipped to everybody with an apology in Settings later.

          Behind ONE row rather than listed inline. Each add-on needs a sentence
          explaining what it does — nobody can judge "Usage tracker" from the
          name — and four of those stacked in the middle of Settings pushed
          every real preference below the fold. The set only grows, so the list
          moved into its own sheet where the descriptions have room.
        */}

        <Section title="ADD-ON FEATURES">
          <SettingRow
            icon="grid-outline"
            color={hue('Indigo')}
            title="Add-ons"
            subtitle="Tell us what you need — we'll suggest the right tools"
            /* The count IS the state: "5 of 8 on" answers both "did I enable
               that?" and "how many are there?" without opening anything.
               Counted against MINI_APPS so a stale id in settings (a retired
               add-on) never inflates it. */
            valueLabel={`${MINI_APPS.filter((a) => enabled.has(a.id)).length} of ${MINI_APPS.length} on`}
            onPress={() => setAddOnsOpen(true)}
          />
        </Section>

        {/* Preferences. */}
        <Section title="PREFERENCES">
          <SettingRow
            icon="cash-outline"
            color={hue('Green')}
            title="Currency"
            subtitle="Symbol shown on every amount"
            valueLabel={state.currency}
            onPress={() => setCurrencyOpen(true)}
          />
          <Divider />
          <SettingRow
            icon="swap-horizontal-outline"
            color={hue('Cyan')}
            title="Exchange rates"
            subtitle="Bank rates, and what to plan at"
            /* Counts what the app can actually convert, rather than naming USD
               — a board in AUD holding euros has nothing to do with dollars. */
            valueLabel={rateSummary}
            // Straight to the rates screen. The intermediate sheet restated
            // what that screen already shows, so it was one tap of nothing.
            onPress={() => router.push('/settings/rates')}
          />
        </Section>

        {/* Appearance. */}
        <Section title="APPEARANCE">
          <SettingRow
            icon="contrast-outline"
            color={hue('Violet')}
            title="Theme"
            subtitle="Light, dark, or follow the device"
            valueLabel={
              state.themeMode === 'system' ? 'System' : state.themeMode === 'light' ? 'Light' : 'Dark'
            }
            onPress={() => setThemeOpen(true)}
          />
        </Section>

        <Section title="SECURITY">
          {/*
            One switch, and on most devices nothing else. The lock uses whatever
            the phone already authenticates with — a scan, falling back to the
            device passcode — so there is no second secret to configure and no
            options screen to hold them. Only a device with no biometric needs
            the app's own PIN, which is why "Change PIN" appears just there.
          */}
          {/*
            ONE row for the whole lock — whether it is on and what it covers
            live in the same sheet, so there is no switch-plus-settings pair
            to puzzle over. Amber so it reads apart from Backup's green below.
          */}
          <SettingRow
            icon="lock-closed-outline"
            color={hue('Gold')}
            title="App lock"
            subtitle={lockSubtitle}
            valueLabel={lockValue}
            onPress={() => setLockOpen(true)}
          />
          {state.appLockEnabled && !biometricsAvailable ? (
            <>
              <Divider />
              <SettingRow
                icon="keypad-outline"
                color={hue('Sky')}
                title="Change PIN"
                subtitle="The 4 digits that unlock this app"
                onPress={() => setPinSetup('change')}
              />
            </>
          ) : null}
          <Divider />
          {/*
            Backup sits under SECURITY rather than with the automation rows:
            everything lives in one local SQLite file, so this is the only thing
            standing between a lost phone and every transaction the user has
            ever recorded. That is a safety concern, not a convenience feature.
          */}
          <SettingRow
            icon="cloud-upload-outline"
            // Teal-green: a saved backup is the "safe" state. App lock above
            // carries the contrasting yellow so the two never read as one group.
            color={hue('Emerald')}
            title="Backup & restore"
            subtitle="Save your data, or bring it back"
            onPress={() => router.push('/settings/backup')}
          />
          {/*
            Sync is BUILT BUT NOT REACHABLE yet.

            The merge engine, the Drive transport and the invite flow all work
            and are tested, but deletes are still hard deletes: the 23
            `db.delete` call sites have not been converted to tombstones, so a
            row deleted on one phone is resurrected by the other on the next
            sync. That is invisible and looks exactly like the delete failing.

            The screen and its route stay in the build — restoring this row is
            the only change needed once the conversion lands. Shipping it
            reachable would put a data-losing feature one tap from the user's
            real budget.
          */}
        </Section>

        <Section
          title="DANGER ZONE"
          note="Everything below acts on the data stored on this device only. A clear cannot be undone unless you have a backup."
        >
          <SettingRow
            icon="trash-outline"
            color={colors.danger}
            title="Clear data"
            subtitle="Erase everything, only the records, or areas you choose"
            danger
            onPress={() => setClearOpen(true)}
          />
        </Section>

        {developerMode ? (
          <Section
            title="DEVELOPER"
            note="Writes a passphrase-locked copy of this database for scripts/pull-device-db.sh. It is deleted after 10 minutes or on the next launch."
          >
            <SettingRow
              icon="laptop-outline"
              color={hue('Stone')}
              title="Export database for Mac"
              subtitle="Mirror this phone's data into the simulator"
              onPress={() => setDevExportOpen(true)}
            />
          </Section>
        ) : null}

        <Pressable
          onPress={() => setVersionTaps((n) => n + 1)}
          style={{ alignItems: 'center', paddingTop: space.md }}
        >
          <Text variant="caption" tone="muted">
            {Constants.expoConfig?.name ?? 'Dayly'}
            {Constants.expoConfig?.version ? ` · v${Constants.expoConfig.version}` : ''}
          </Text>
        </Pressable>
      </ScrollView>

      <ClearDataSheet
        visible={clearOpen}
        onClose={() => setClearOpen(false)}
        onBackupFirst={() => {
          setClearOpen(false);
          router.push('/settings/backup');
        }}
      />

      {plansOpen ? <PlansSheet onClose={() => setPlansOpen(false)} /> : null}

      {devExportOpen ? <DevExportSheet onClose={() => setDevExportOpen(false)} /> : null}

      {/* PIN setup — only ever reached on a device with no biometric, where
          these digits are the single way in. Full-screen so the keypad has the
          height it needs without scrolling under the thumb. */}
      {pinSetup ? (
        <BottomSheet bare
          visible
          fullScreen
          onClose={() => setPinSetup(null)}
          title={pinSetup === 'enable' ? 'Set a PIN' : 'Change PIN'}
          eyebrow="App lock"
          icon="keypad-outline"
          iconColor={colors.accent}
        >
          <PinSetupBody purpose={pinSetup} onStored={onPinStored} />
        </BottomSheet>
      ) : null}

      {lockOpen ? (
        <LockScopeSheet
          lockOn={state.appLockEnabled}
          scope={state.appLockScope}
          areas={state.appLockAreas}
          enabledMiniApps={enabled}
          onClose={() => setLockOpen(false)}
          onSave={(choice, areas) => void applyLockChoice(choice, areas)}
        />
      ) : null}

      {/* PIN check before the lock is weakened (no-biometric devices only). */}
      {pinVerify ? (
        <BottomSheet bare
          visible
          fullScreen
          onClose={() => {
            pinVerify.resolve(false);
            setPinVerify(null);
          }}
          title="Enter your PIN"
          eyebrow="App lock"
          icon="keypad-outline"
          iconColor={colors.accent}
        >
          <PinVerifyBody
            onVerified={() => {
              pinVerify.resolve(true);
              setPinVerify(null);
            }}
          />
        </BottomSheet>
      ) : null}

      {/* USD exchange-rate editor — a bottom sheet with a live rate display, a
          one-tap fetch, and a conversion preview. */}

      {/* Currency picker — a bottom sheet listing each currency with its symbol,
          flag and full name. */}
      <BottomSheet bare
        visible={currencyOpen}
        onClose={() => {
          setCurrencyOpen(false);
          setCurrencyQuery('');
        }}
        title="Currency"
      >
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.sm,
              backgroundColor: colors.surfaceSunken,
              borderRadius: 12,
              paddingHorizontal: space.md,
            }}
          >
            <Ionicons name="search" size={16} color={colors.inkMuted} />
            <TextInput
              value={currencyQuery}
              onChangeText={setCurrencyQuery}
              placeholder="Search currency…"
              placeholderTextColor={colors.inkMuted}
              autoCapitalize="characters"
              style={{ flex: 1, paddingVertical: 11, fontSize: 15, color: colors.ink }}
            />
            {currencyQuery.length > 0 ? (
              <ClearTextButton onPress={() => setCurrencyQuery('')} label="search" style={{ marginRight: -6 }} />
            ) : null}
          </View>
        </View>
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.md }}
          keyboardShouldPersistTaps="handled"
        >
          {CURRENCIES.filter((c) => {
            const q = currencyQuery.trim().toLowerCase();
            return !q || c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q);
          }).map((c) => {
            const selected = c.code === state.currency;
            return (
              <Pressable
                key={c.code}
                onPress={() => {
                  state.setCurrency(c.code);
                  setCurrencyOpen(false);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                  paddingVertical: space.md,
                  paddingHorizontal: space.md,
                  borderRadius: 14,
                  backgroundColor: selected ? colors.accentSoft : pressed ? colors.surfaceSunken : 'transparent',
                })}
              >
                <Text variant="title" style={{ fontSize: 24 }}>
                  {c.flag}
                </Text>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong" color={selected ? colors.accent : colors.ink}>
                    {c.code} · {c.symbol}
                  </Text>
                  <Text variant="caption" tone="muted">
                    {c.name}
                  </Text>
                </View>
                {selected ? <Ionicons name="checkmark-circle" size={22} color={colors.accent} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </BottomSheet>

      <AddOnsSheet visible={addOnsOpen} onClose={() => setAddOnsOpen(false)} />

      {/* Theme picker — a bottom sheet with an icon and description per option. */}
      <BottomSheet bare visible={themeOpen} onClose={() => setThemeOpen(false)} title="Appearance">
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.xs }}>
          {(
            [
              { key: 'system', label: 'Automatic', desc: 'Follow the device setting', icon: 'phone-portrait-outline' },
              { key: 'light', label: 'Light', desc: 'Always light', icon: 'sunny-outline' },
              { key: 'dark', label: 'Dark', desc: 'Always dark', icon: 'moon-outline' },
            ] as const
          ).map((opt) => {
            const selected = opt.key === state.themeMode;
            return (
              <Pressable
                key={opt.key}
                onPress={() => {
                  state.setThemeMode(opt.key);
                  setThemeOpen(false);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                  paddingVertical: space.md,
                  paddingHorizontal: space.md,
                  borderRadius: 14,
                  borderWidth: 1.5,
                  borderColor: selected ? colors.accent : colors.hairline,
                  backgroundColor: selected ? colors.accentSoft : pressed ? colors.surfaceSunken : colors.surface,
                })}
              >
                <Ionicons name={opt.icon} size={22} color={selected ? colors.accent : colors.inkSecondary} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong" color={selected ? colors.accent : colors.ink}>
                    {opt.label}
                  </Text>
                  <Text variant="caption" tone="muted">
                    {opt.desc}
                  </Text>
                </View>
                {selected ? <Ionicons name="checkmark-circle" size={22} color={colors.accent} /> : null}
              </Pressable>
            );
          })}
        </View>
      </BottomSheet>

      {/* Clear-all confirmation. */}
    </View>
  );
}



/** A setting row with a native on/off switch instead of a chevron. */
/**
 * The plans on offer, and which one is active.
 *
 * Both tiers are shown side by side rather than only the upsell: a user on
 * Premium should be able to see what they are paying for, and one on Free
 * should see what they already have before what they don't.
 */
function PlansSheet({ onClose }: { onClose: () => void }) {
  const { colors, radius, space } = useTheme();
  const state = useAppStore();

  return (
    <BottomSheet
      visible
      onClose={onClose}
      title="Plans"
      eyebrow="Dayly"
      icon="pricetags-outline"
      iconColor={colors.accent}
      scroll
    >
      {PLANS.map((plan) => {
        const active = plan.id === state.plan;
        const paid = plan.perks.length > 0 && plan.price !== '';
        const inherited = inheritedPerks(plan.id);

        return (
          <View
            key={plan.id}
            style={{
              borderRadius: radius.lg,
              overflow: 'hidden',
              borderWidth: paid ? 0 : 1,
              borderColor: colors.hairline,
              backgroundColor: colors.surface,
            }}
          >
            {/* The paid tier wears the brand gradient as a header so it reads as
                the upgrade at a glance, rather than as a second identical card
                the user has to compare line by line. */}
            {paid ? (
              <LinearGradient
                colors={[colors.gradientStart, colors.gradientEnd]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{ padding: space.lg, gap: space.sm }}
              >
                <Row justify="space-between" align="center">
                  <Row gap={6}>
                    {/* Same diamond as the YOUR PLAN row, so the sheet and the
                        row it opened from mark the paid tier identically. */}
                    <Ionicons name="diamond" size={15} color="#FFFFFF" />
                    <Text variant="heading" color="#FFFFFF">
                      {plan.name}
                    </Text>
                  </Row>
                  {active ? <CurrentPill onDark /> : null}
                </Row>
                <Text variant="small" color="rgba(255,255,255,0.85)">
                  {plan.tagline}
                </Text>
                <Row gap={4} align="baseline">
                  <Text variant="display" color="#FFFFFF">
                    {plan.price}
                  </Text>
                  <Text variant="small" color="rgba(255,255,255,0.8)">
                    {plan.period}
                  </Text>
                </Row>
              </LinearGradient>
            ) : (
              <View style={{ padding: space.lg, gap: space.sm }}>
                <Row justify="space-between" align="center">
                  <Text variant="heading">{plan.name}</Text>
                  {active ? <CurrentPill /> : null}
                </Row>
                <Text variant="small" tone="muted">
                  {plan.tagline}
                </Text>
                <Text variant="display">Free</Text>
              </View>
            )}

            <View style={{ padding: space.lg, gap: space.md }}>
              {/* A paid tier leads with what it adds, tinted and ticked in the
                  accent, so the reason to upgrade is the first thing read. */}
              {paid ? (
                <Text variant="caption" color={colors.accent} style={{ fontWeight: '800' }}>
                  WHAT YOU GET
                </Text>
              ) : null}

              {plan.perks.map((perk) => (
                <PerkRow key={perk.label} perk={perk} highlighted={paid} />
              ))}

              {/* Inherited perks, so the upgrade reads as "everything you
                  already have, plus the above" rather than a rival list. */}
              {inherited.length > 0 ? (
                <>
                  <Divider />
                  <Text variant="caption" tone="muted" style={{ fontWeight: '700' }}>
                    EVERYTHING IN FREE
                  </Text>
                  {inherited.map((perk) => (
                    <PerkRow key={perk.label} perk={perk} muted />
                  ))}
                </>
              ) : null}

              {!active ? (
                <Button
                  label={plan.id === 'free' ? 'Switch to Free' : `Get ${plan.name}`}
                  variant={plan.id === 'free' ? 'secondary' : 'primary'}
                  icon={plan.id === 'free' ? undefined : 'diamond'}
                  onPress={() => {
                    state.setPlan(plan.id);
                    onClose();
                  }}
                />
              ) : null}
            </View>
          </View>
        );
      })}

      <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
        Billing is not connected yet — switching here changes the plan on this device only.
      </Text>
    </BottomSheet>
  );
}

/** "CURRENT" marker on whichever plan is active. */
function CurrentPill({ onDark }: { onDark?: boolean }) {
  const { colors, radius, space } = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: space.sm,
        paddingVertical: 2,
        borderRadius: radius.pill,
        backgroundColor: onDark ? 'rgba(255,255,255,0.25)' : colors.accentSoft,
      }}
    >
      <Text
        variant="caption"
        color={onDark ? '#FFFFFF' : colors.accent}
        style={{ fontWeight: '800' }}
      >
        CURRENT
      </Text>
    </View>
  );
}

/**
 * One perk line. Three weights: highlighted for a paid tier's own additions,
 * plain for a free tier's, muted for ones inherited from below.
 */
function PerkRow({
  perk,
  highlighted,
  muted,
}: {
  perk: Perk;
  highlighted?: boolean;
  muted?: boolean;
}) {
  const { colors, space } = useTheme();
  return (
    <Row gap={space.sm} align="flex-start">
      <Ionicons
        name={highlighted ? 'sparkles' : 'checkmark-circle'}
        size={16}
        color={highlighted ? colors.accent : muted ? colors.inkMuted : colors.completed}
      />
      <View style={{ flex: 1, gap: 1 }}>
        <Text
          variant="small"
          tone={muted ? 'muted' : 'ink'}
          style={{ fontWeight: highlighted ? '700' : '500' }}
        >
          {perk.label}
        </Text>
        {perk.detail && !muted ? (
          <Text variant="caption" tone="muted">
            {perk.detail}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

/** Check the existing PIN before the lock is turned off or narrowed. */
function PinVerifyBody({ onVerified }: { onVerified: () => void }) {
  const { space } = useTheme();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg, padding: space.lg }}>
      <Text variant="small" tone="muted" style={{ textAlign: 'center' }}>
        Confirm it is you before changing App Lock
      </Text>
      <PinPad
        value={value}
        onChange={(next) => {
          setValue(next);
          if (error) setError(null);
        }}
        onComplete={(entered) =>
          void verifyPin(entered).then((ok) => {
            setValue('');
            if (ok) onVerified();
            else setError('Wrong PIN');
          })
        }
        error={error}
      />
    </View>
  );
}

/**
 * Pick what App Lock covers: the whole app, the private-areas preset, or a
 * custom set of areas. Edits a draft; nothing applies until Save, and a save
 * that takes protection away asks for Face ID / the PIN first.
 */
function LockScopeSheet({
  scope,
  areas,
  enabledMiniApps,
  lockOn,
  onClose,
  onSave,
}: {
  /** Whether App lock is on now — decides the starting choice and the button. */
  lockOn: boolean;
  scope: LockScope;
  areas: LockArea[];
  enabledMiniApps: ReadonlySet<string>;
  onClose: () => void;
  onSave: (choice: 'off' | LockScope, areas: LockArea[]) => void;
}) {
  const { colors, space, radius } = useTheme();
  // Off opens on "Whole app" so the button already reads "Turn on".
  const [draftScope, setDraftScope] = useState<'off' | LockScope>(lockOn ? scope : 'all');
  // Seed custom with whatever the current scope locks, so switching to Custom
  // starts from the present protection rather than from nothing.
  const [draftAreas, setDraftAreas] = useState<LockArea[]>(
    scope === 'custom' ? areas : lockedAreas(scope, areas),
  );
  // Money and Settings always; add-ons only when switched on, or already ticked.
  const choices = LOCK_AREAS.filter(
    (a) => a === 'money' || a === 'settings' || enabledMiniApps.has(a) || draftAreas.includes(a),
  );

  const options: {
    key: 'off' | LockScope;
    label: string;
    desc: string;
    icon: keyof typeof Ionicons.glyphMap;
    tint: string;
    soft: string;
  }[] = [
    {
      key: 'off',
      label: 'Off',
      desc: 'Dayly opens without asking. Anyone holding your phone can see everything.',
      icon: 'lock-open-outline',
      tint: colors.inkSecondary,
      soft: colors.surfaceSunken,
    },
    {
      key: 'all',
      label: 'Whole app',
      desc: 'Asks every time Dayly opens, and again after 5 minutes away. The most private.',
      icon: 'phone-portrait-outline',
      tint: colors.accent,
      soft: colors.accentSoft,
    },
    {
      key: 'private',
      label: 'Private areas',
      desc: 'Your money opens freely. Only your most personal records ask first.',
      icon: 'heart-outline',
      tint: colors.pending,
      soft: colors.pendingSoft,
    },
    {
      key: 'custom',
      label: 'Custom',
      desc: 'You choose exactly which parts of the app ask first.',
      icon: 'options-outline',
      tint: colors.completed,
      soft: colors.completedSoft,
    },
  ];
  const canSave = (draftScope !== 'custom' || draftAreas.length > 0) && !(draftScope === 'off' && !lockOn);
  const buttonLabel =
    draftScope === 'custom' && draftAreas.length === 0
      ? 'Pick at least one area'
      : draftScope === 'off'
        ? lockOn
          ? 'Turn off App lock'
          : 'App lock is off'
        : lockOn
          ? 'Save'
          : 'Turn on App lock';

  return (
    <BottomSheet
      visible
      scroll
      onClose={onClose}
      title="App lock"
      eyebrow={lockOn ? 'On' : 'Off'}
      icon="lock-closed-outline"
      iconColor={colors.pending}
      footer={
        <GradientButton
          label={buttonLabel}
          icon={canSave ? (draftScope === 'off' ? 'lock-open-outline' : 'lock-closed-outline') : undefined}
          disabled={!canSave}
          onPress={() => onSave(draftScope, draftScope === 'custom' ? draftAreas : [])}
        />
      }
    >
      <Text variant="small" tone="secondary">
        Choose how much of Dayly asks for your face or PIN first. Turning it off or locking less
        asks you to confirm it is you.
      </Text>

      <View style={{ gap: space.sm }}>
        <Label>WHAT TO LOCK</Label>
        {options.map((opt) => {
          const selected = opt.key === draftScope;
          return (
            <Pressable
              key={opt.key}
              onPress={() => setDraftScope(opt.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={({ pressed }) => ({
                gap: space.md,
                padding: space.lg,
                borderRadius: radius.lg,
                borderWidth: 1.5,
                borderColor: selected ? colors.accent : colors.hairline,
                backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
              })}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: radius.md,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: opt.soft,
                  }}
                >
                  <Ionicons name={opt.icon} size={22} color={opt.tint} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="bodyStrong">{opt.label}</Text>
                  <Text variant="caption" tone="secondary">
                    {opt.desc}
                  </Text>
                </View>
                <Ionicons
                  name={selected ? 'radio-button-on' : 'radio-button-off'}
                  size={22}
                  color={selected ? colors.accent : colors.hairlineStrong}
                />
              </View>

              {/* Private: name what the preset covers, so it is not a guess. */}
              {opt.key === 'private' ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, paddingLeft: 44 + space.md }}>
                  {PRIVATE_AREAS.map((a) => (
                    <View
                      key={a}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 4,
                        paddingHorizontal: space.sm,
                        paddingVertical: 4,
                        borderRadius: radius.pill,
                        backgroundColor: colors.surfaceSunken,
                      }}
                    >
                      <Ionicons name="lock-closed" size={11} color={colors.inkSecondary} />
                      <Text variant="caption" tone="secondary">
                        {lockAreaName(a)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      {draftScope === 'custom' ? (
        <View style={{ gap: space.sm }}>
          <Label>ASK BEFORE OPENING</Label>
          <Surface padded={false}>
            {choices.map((area, i) => {
              const ticked = draftAreas.includes(area);
              const info = areaInfo(area, colors);
              return (
                <React.Fragment key={area}>
                  {i > 0 ? <Divider /> : null}
                  <Pressable
                    onPress={() =>
                      setDraftAreas((prev) =>
                        prev.includes(area) ? prev.filter((a) => a !== area) : [...prev, area],
                      )
                    }
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: ticked }}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: space.md,
                      padding: space.md,
                      backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
                    })}
                  >
                    <Glyph icon={info.icon} color={info.color} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text variant="bodyStrong">{lockAreaName(area)}</Text>
                      <Text variant="caption" tone="secondary" numberOfLines={2}>
                        {info.line}
                      </Text>
                    </View>
                    <Switch
                      value={ticked}
                      onValueChange={() =>
                        setDraftAreas((prev) =>
                          prev.includes(area) ? prev.filter((a) => a !== area) : [...prev, area],
                        )
                      }
                    />
                  </Pressable>
                </React.Fragment>
              );
            })}
          </Surface>
        </View>
      ) : null}
    </BottomSheet>
  );
}

/** Icon, colour and one short line for each lockable area. */
function areaInfo(
  area: LockArea,
  colors: { accent: string; inkSecondary: string },
): { icon: keyof typeof Ionicons.glyphMap; color: string; line: string } {
  if (area === 'money')
    return { icon: 'wallet-outline', color: colors.accent, line: 'Home, accounts, bills, transactions and SMS' };
  if (area === 'settings')
    return { icon: 'settings-outline', color: colors.inkSecondary, line: 'Backup, AI, add-ons and this lock' };
  const app = MINI_APPS.find((m) => m.id === area);
  return {
    icon: app?.icon ?? 'apps-outline',
    color: app?.color ?? colors.inkSecondary,
    line: AREA_LINES[area] ?? app?.description ?? '',
  };
}

/** Shorter than the add-on descriptions — one glance per row. */
const AREA_LINES: Partial<Record<LockArea, string>> = {
  health: 'Visits, lab reports, medicines and vitals',
  cycle: 'Periods, best days and notes',
  documents: 'Your saved files and photos',
  buddyloans: 'Who owes you, and how much',
  fuel: 'Vehicles, fill-ups and services',
  trackers: 'Usage and refills you track',
  links: 'Your saved links and collections',
  trips: 'Trip plans and places',
};

/** Why the PIN sheet is open — decides the copy and what happens on success. */
type PinPurpose = 'enable' | 'change';

/**
 * Set or change the unlock PIN: enter four digits, then enter them again.
 *
 * Only ever reached on a device with NO biometric enrolled, where these digits
 * are the single way into the app. A phone with Face ID never sees this — it
 * authenticates by scan, falling back to the device's own passcode.
 *
 * The confirm step is not ceremony — on such a device this PIN is the only way
 * back in, and a typo during a one-shot entry would lock the user out of their
 * own data with no recovery path.
 *
 * A *body*, not a sheet: the caller owns the BottomSheet so the presentation
 * (full-screen, for keypad height) is decided in one place.
 */
function PinSetupBody({
  purpose,
  onStored,
}: {
  purpose: PinPurpose;
  onStored: (purpose: PinPurpose) => void;
}) {
  const { colors, space } = useTheme();
  const [first, setFirst] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function handleComplete(entered: string) {
    // First pass: remember it and ask again.
    if (first === null) {
      setFirst(entered);
      setValue('');
      return;
    }

    if (entered !== first) {
      setError('PINs did not match');
      setFirst(null);
      setValue('');
      return;
    }

    const stored = await setPin(entered);
    if (!stored) {
      setError('Could not save the PIN');
      setFirst(null);
      setValue('');
      return;
    }
    onStored(purpose);
  }

  return (
    <>
      {/*
        The whole screen, laid out as three bands: the explanation at the top,
        the keypad centred in the space that remains, and the escape hatch at the
        bottom. The pad is the one thing that must not move or shrink — it is
        operated by thumb, so `flex: 1` goes to the space around it rather than
        to the keys.
      */}
      <View style={{ flex: 1, paddingHorizontal: space.lg }}>
        {/* Step marker + copy. */}
        <View style={{ alignItems: 'center', gap: space.md, paddingTop: space.lg }}>
          {/* Two dashes marking which pass this is. The pad's own dots track the
              digits, so without this the second screen looks identical to the
              first and a mismatch feels like the app lost the entry. */}
          <Row gap={6}>
            {[0, 1].map((step) => {
              const current = first === null ? 0 : 1;
              return (
                <View
                  key={step}
                  style={{
                    width: step === current ? 22 : 8,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: step <= current ? colors.accent : colors.hairlineStrong,
                  }}
                />
              );
            })}
          </Row>

          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 32,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.accentSoft,
            }}
          >
            <Ionicons
              name={first === null ? 'keypad' : 'checkmark-circle'}
              size={30}
              color={colors.accent}
            />
          </View>

          <View style={{ gap: 6, alignItems: 'center' }}>
            <Text variant="heading">
              {first === null ? 'Choose four digits' : 'Enter them again'}
            </Text>
            <Text variant="small" tone="muted" style={{ textAlign: 'center', maxWidth: 320 }}>
              {first === null
                ? 'Your PIN unlocks the app when a biometric scan cannot be used — and on a device without one, it is the only way in.'
                : 'Confirming catches a typo before it locks you out of your own data.'}
            </Text>
          </View>
        </View>

        {/* The pad, centred in whatever height is left. */}
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <PinPad
            value={value}
            onChange={(next) => {
              setValue(next);
              if (error) setError(null);
            }}
            onComplete={(entered) => void handleComplete(entered)}
            error={error}
          />
        </View>

        {/* One reserved line at the bottom, so the pad above never shifts under
            the thumb. It shows "Start over" mid-entry (the more urgent escape),
            and otherwise the way back to the unlock options when this step is
            running inside the setup sheet. */}
        <View style={{ height: 48, alignItems: 'center', justifyContent: 'center' }}>
          {first !== null ? (
            <Pressable
              onPress={() => {
                setFirst(null);
                setValue('');
                setError(null);
              }}
              accessibilityRole="button"
              hitSlop={10}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <Text variant="small" color={colors.accent} style={{ fontWeight: '700' }}>
                Start over
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </>
  );
}

/**
 * The plan, lifted out of the settings list into its own card at the top.
 *
 * Premium wears the brand gradient (the same header the Plans sheet gives it),
 * so the tier you pay for reads as yours at a glance. Free stays a calm
 * surface card, but with an accent border and a "See Premium" call to action
 * so the upgrade is one obvious tap rather than a row among rows.
 */
function PlanCard({ plan, onPress }: { plan: PlanId; onPress: () => void }) {
  const { radius, space, shadow, mode } = useTheme();
  const def = planById(plan);
  const premium = plan === 'premium';
  const premiumDef = planById('premium');
  const gradient = HERO_GRADIENTS.settings[mode];

  // A perk line on the gradient: a small glass check, the perk's label.
  const perk = (p: Perk, icon: 'checkmark' | 'sparkles') => (
    <Row key={p.label} gap={space.sm} align="center">
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: radius.pill,
          backgroundColor: ON_GRADIENT.glass,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name={icon} size={11} color={ON_GRADIENT.ink} />
      </View>
      <Text variant="small" color={ON_GRADIENT.ink} style={{ flex: 1 }} numberOfLines={1}>
        {p.label}
      </Text>
    </Row>
  );

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={premium ? `${def.name} plan, active. Manage plan` : `${def.name} plan. See ${premiumDef.name}`}
    >
      {({ pressed }) => (
        <View style={[{ borderRadius: radius.lg, opacity: pressed ? 0.92 : 1 }, shadow.lifted]}>
          <LinearGradient
            colors={gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ borderRadius: radius.lg, padding: space.xl, gap: space.lg }}
          >
            <Row justify="space-between" align="center">
              <Label color={ON_GRADIENT.soft}>YOUR PLAN</Label>
              <Row
                gap={4}
                align="center"
                style={{
                  paddingVertical: 3,
                  paddingHorizontal: space.sm,
                  borderRadius: radius.pill,
                  backgroundColor: ON_GRADIENT.glass,
                }}
              >
                <Ionicons name="checkmark-circle" size={12} color={ON_GRADIENT.ink} />
                <Text variant="caption" color={ON_GRADIENT.ink} style={{ fontWeight: '800' }}>
                  {premium ? 'Active' : 'Current'}
                </Text>
              </Row>
            </Row>

            <Row gap={space.md} align="center">
              <View
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: radius.md,
                  backgroundColor: ON_GRADIENT.glassPressed,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name={premium ? 'diamond' : 'person'} size={22} color={ON_GRADIENT.ink} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="title" color={ON_GRADIENT.ink}>
                  {def.name}
                </Text>
                <Text variant="small" color={ON_GRADIENT.soft} numberOfLines={1}>
                  {def.tagline}
                </Text>
              </View>
              {premium ? <Ionicons name="chevron-forward" size={18} color={ON_GRADIENT.soft} /> : null}
            </Row>

            {premium ? (
              <View style={{ gap: space.sm }}>{def.perks.map((p) => perk(p, 'checkmark'))}</View>
            ) : (
              <View
                style={{
                  gap: space.md,
                  padding: space.md,
                  borderRadius: radius.md,
                  backgroundColor: ON_GRADIENT.glass,
                }}
              >
                <Row justify="space-between" align="center">
                  <Row gap={6} align="center">
                    <Ionicons name="diamond" size={14} color={ON_GRADIENT.ink} />
                    <Text variant="bodyStrong" color={ON_GRADIENT.ink}>
                      {premiumDef.name}
                    </Text>
                  </Row>
                  <Text variant="small" color={ON_GRADIENT.soft} style={{ fontVariant: ['tabular-nums'] }}>
                    {`${premiumDef.price} ${premiumDef.period}`}
                  </Text>
                </Row>
                <View style={{ gap: space.sm }}>{premiumDef.perks.map((p) => perk(p, 'sparkles'))}</View>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    paddingVertical: space.md,
                    borderRadius: radius.pill,
                    backgroundColor: ON_GRADIENT.ink,
                  }}
                >
                  <Text variant="bodyStrong" color={gradient[0]}>
                    {`See ${premiumDef.name}`}
                  </Text>
                  <Ionicons name="arrow-forward" size={16} color={gradient[0]} />
                </View>
              </View>
            )}
          </LinearGradient>
        </View>
      )}
    </Pressable>
  );
}

/** A single tappable setting row: icon, title/subtitle, optional value + chevron. */
function SettingRow({
  icon,
  color,
  title,
  subtitle,
  valueLabel,
  danger = false,
  disabled = false,
  gradient,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  title: string;
  subtitle: string;
  valueLabel?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Brand a row's tile with a gradient — see Glyph. */
  gradient?: readonly [string, string];
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <ListRow
      leading={<Glyph icon={icon} color={color} gradient={gradient} />}
      title={title}
      titleColor={danger ? colors.danger : undefined}
      subtitle={subtitle}
      trailing={
        valueLabel ? (
          <Text variant="small" color={colors.accent} style={{ fontWeight: '700' }}>
            {valueLabel}
          </Text>
        ) : undefined
      }
      chevron
      onPress={disabled ? () => {} : onPress}
      accessibilityLabel={`${title}${valueLabel ? `, ${valueLabel}` : ''}`}
    />
  );
}

/**
 * Passphrase for the developer export. The passphrase is never stored: the
 * Mac script asks for the same one to decrypt the pulled copy.
 */
function DevExportSheet({ onClose }: { onClose: () => void }) {
  const { colors, space } = useTheme();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const run = () => {
    try {
      const { tables } = exportDatabaseWithPassphrase(passphrase);
      setError(null);
      setPassphrase('');
      setDone(`Exported ${tables} tables. Run scripts/pull-device-db.sh on the Mac within 10 minutes.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <BottomSheet visible onClose={onClose} title="Export database" eyebrow="Developer" icon="laptop-outline" iconColor={colors.accent}>
      <View style={{ gap: space.md }}>
        {done ? (
          <Text variant="body">{done}</Text>
        ) : (
          <>
            <Field
              label="Passphrase"
              value={passphrase}
              onChangeText={setPassphrase}
              placeholder="At least 8 characters"
              secure="newPassword"
              autoFocus
              error={error}
            />
            <Button label="Export" icon="download-outline" onPress={run} disabled={passphrase.length < 8} />
          </>
        )}
      </View>
    </BottomSheet>
  );
}
