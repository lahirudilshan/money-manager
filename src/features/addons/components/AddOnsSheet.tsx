/**
 * The add-on picker: "what do you need?" first, the full list under it.
 *
 * People don't know an add-on's name before they've met it, so the box takes a
 * sentence ("my friend owes me money") rather than a name. The on-device finder
 * answers as they type, forgiving typos and half-typed words. When those words
 * miss a real sentence (or it is written in Sinhala/Tamil script) and AI is set
 * up, AI is asked once they pause — only the sentence goes out, the answer is
 * cached per sentence, and each pick says what to do first. Suggestions that are
 * already on offer "Open" instead of making them hunt for it on Home.
 *
 * Switched ON in place rather than needing a save: the switch IS the setting,
 * `setMiniAppEnabled` writes immediately.
 */

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, Switch, TextInput, View } from 'react-native';
import { BottomSheet, Button, Glyph, Label, Row, Text } from '~/shared/components/ui';
import { MINI_APPS, parseEnabled, type MiniApp } from '~/shared/lib/miniApps';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { findAddOns, NEED_EXAMPLES, whyLine, worthAskingAi } from '../logic/addOnFinder';
import type { AddOnPick } from '../logic/addOnAi';
import { addOnAiBlocked, askAddOnAi } from '../services/addOnAi';

type Suggestion = { app: MiniApp; why: string; start?: string | null };

/** How long a pause counts as "done typing" before AI is asked on its own. */
const AI_PAUSE_MS = 900;

export function AddOnsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors, space } = useTheme();
  const miniApps = useAppSelector((s) => s.miniApps);
  const { setMiniAppEnabled } = useAppActions();
  const enabled = parseEnabled(miniApps);
  const router = useRouter();

  const [need, setNeed] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPicks, setAiPicks] = useState<AddOnPick[] | null>(null);
  const [aiTip, setAiTip] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiAuto, setAiAuto] = useState(false);
  // The sentence the AI request in flight was for — a reply to an older one is dropped.
  const asking = useRef<string | null>(null);

  // A new sentence makes the last AI answer stale.
  useEffect(() => {
    setAiPicks(null);
    setAiTip(null);
    setAiError(null);
    setAiAuto(false);
    asking.current = null;
    setAiBusy(false);
  }, [need]);

  const trimmed = need.trim();
  // Untrimmed on purpose: a trailing space says the last word is finished.
  const local = useMemo(() => findAddOns(need), [need]);
  // Read once per open: the AI switch lives on another screen.
  const aiBlocked = useMemo(() => (visible ? addOnAiBlocked() : null), [visible]);

  // The words missed a real sentence → ask AI once they stop typing.
  useEffect(() => {
    if (aiBlocked || !visible || !worthAskingAi(trimmed, local.length)) return;
    const timer = setTimeout(() => void askAi(true), AI_PAUSE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmed, local.length, aiBlocked, visible]);

  const suggestions: Suggestion[] = aiPicks
    ? aiPicks.map((p) => ({ app: p.app, why: p.why, start: p.start }))
    : local.map((m) => ({ app: m.app, why: whyLine(m.hits) }));
  const suggestedIds = new Set(suggestions.map((s) => s.app.id));
  const rest = trimmed ? MINI_APPS.filter((a) => !suggestedIds.has(a.id)) : MINI_APPS;
  const offSuggested = suggestions.filter((s) => !enabled.has(s.app.id));
  const onCount = MINI_APPS.filter((a) => enabled.has(a.id)).length;

  function close() {
    // Cleared on close: a sheet reopening onto a stale sentence looks like
    // add-ons have gone missing.
    setNeed('');
    onClose();
  }

  async function askAi(auto = false) {
    if (!trimmed || asking.current === trimmed) return;
    asking.current = trimmed;
    setAiBusy(true);
    setAiError(null);
    setAiAuto(auto);
    const result = await askAddOnAi(trimmed, enabled);
    if (asking.current !== trimmed) return; // they kept typing
    asking.current = null;
    setAiBusy(false);
    if (!result.ok) {
      setAiError(result.error);
      return;
    }
    setAiPicks(result.picks);
    setAiTip(result.tip);
  }

  function open(app: MiniApp) {
    close();
    router.push(app.route as never);
  }

  function submit() {
    // Return with nothing found is a clear "try harder" — ask AI now, no pause.
    if (!aiBlocked && trimmed && local.length === 0 && !aiPicks) void askAi(true);
    else Keyboard.dismiss();
  }

  return (
    <BottomSheet visible={visible} onClose={close} title="Add-ons" icon="grid-outline" iconColor={colors.accent} scroll>
      <View style={{ gap: space.sm }}>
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
          <Ionicons name={aiBusy ? 'sparkles' : 'sparkles-outline'} size={16} color={colors.accent} />
          <TextInput
            value={need}
            onChangeText={setNeed}
            onSubmitEditing={submit}
            placeholder="What do you need help with?"
            placeholderTextColor={colors.inkMuted}
            autoCorrect
            autoCapitalize="sentences"
            returnKeyType="search"
            clearButtonMode="never"
            accessibilityLabel="Describe what you need, and Dayly suggests add-ons"
            style={{ flex: 1, paddingVertical: 11, fontSize: 15, color: colors.ink }}
          />
          {need.length > 0 ? (
            <Pressable onPress={() => setNeed('')} hitSlop={8} accessibilityLabel="Clear">
              <Ionicons name="close-circle" size={17} color={colors.inkMuted} />
            </Pressable>
          ) : null}
        </View>

        {!trimmed ? (
          <>
            <Text variant="caption" tone="muted">
              {aiBlocked
                ? 'Say it in your own words — typos are fine. Tap one to try:'
                : 'Say it in your own words, in English, Sinhala or Singlish. Tap one to try:'}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
              {NEED_EXAMPLES.map((example) => (
                <Pressable
                  key={example}
                  onPress={() => setNeed(example)}
                  style={({ pressed }) => ({
                    paddingHorizontal: space.md,
                    paddingVertical: 7,
                    borderRadius: 999,
                    backgroundColor: colors.accentSoft,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Text variant="caption" style={{ color: colors.accent, fontWeight: '600' }}>
                    {example}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : (
          <>
            <Row align="center" gap={space.sm} style={{ paddingTop: space.xs }}>
              <View style={{ flex: 1 }}>
                <Label>{aiPicks ? 'AI SUGGESTS' : aiBusy && aiAuto ? 'ASKING AI' : 'SUGGESTED FOR YOU'}</Label>
              </View>
              {offSuggested.length > 1 ? (
                <Button
                  label={`Turn on all ${offSuggested.length}`}
                  size="sm"
                  variant="secondary"
                  onPress={() => offSuggested.forEach((s) => setMiniAppEnabled(s.app.id, true))}
                />
              ) : null}
            </Row>

            {suggestions.length === 0 && aiBusy ? (
              <Row gap={space.sm} align="center" style={{ paddingVertical: space.sm }}>
                <Ionicons name="sparkles" size={14} color={colors.accent} />
                <Text variant="small" tone="muted" style={{ flex: 1 }}>
                  No add-on name matched those words, so AI is reading what you meant…
                </Text>
              </Row>
            ) : null}

            {suggestions.length === 0 && !aiBusy ? (
              <Text variant="small" tone="muted" style={{ paddingVertical: space.sm }}>
                {aiPicks
                  ? aiTip ?? 'No add-on fits that — the core app may already cover it.'
                  : `No add-on matched “${trimmed}”.${aiBlocked ? ' Try other words, or look through the list below.' : ''}`}
              </Text>
            ) : null}

            {suggestions.map((s) => (
              <AddOnCard
                key={s.app.id}
                app={s.app}
                why={s.why}
                start={s.start}
                on={enabled.has(s.app.id)}
                onChange={(next) => setMiniAppEnabled(s.app.id, next)}
                onOpen={() => open(s.app)}
              />
            ))}

            {aiPicks && aiTip && suggestions.length > 0 ? (
              <Text variant="caption" tone="muted">
                {aiTip}
              </Text>
            ) : null}

            {/* AI only when it is set up, and never automatically. */}
            {!aiBlocked && !aiPicks && !(aiBusy && aiAuto && suggestions.length === 0) ? (
              <Button
                label={aiBusy ? 'Asking AI…' : suggestions.length ? 'Not quite? Ask AI' : 'Ask AI to suggest'}
                icon="sparkles-outline"
                variant="ghost"
                size="sm"
                loading={aiBusy}
                disabled={aiBusy}
                onPress={() => void askAi()}
              />
            ) : null}
            {aiError ? (
              <Text variant="caption" tone="muted">
                {aiError}
              </Text>
            ) : null}
            {aiPicks ? (
              <Text variant="caption" tone="muted">
                {aiAuto ? 'Asked AI because the words didn’t match. ' : ''}Only what you typed was sent.
              </Text>
            ) : null}

            {rest.length > 0 ? (
              <View style={{ paddingTop: space.sm }}>
                <Label>{suggestions.length ? 'OTHER ADD-ONS' : 'ALL ADD-ONS'}</Label>
              </View>
            ) : null}
          </>
        )}

        {!trimmed ? (
          <Row align="center" gap={space.sm} style={{ paddingTop: space.sm, paddingBottom: space.xs }}>
            <Text variant="small" tone="muted" style={{ flex: 1 }}>
              {`${onCount} of ${MINI_APPS.length} on — they appear under Your tools on Home`}
            </Text>
          </Row>
        ) : null}

        {rest.map((app) => (
          <AddOnCard
            key={app.id}
            app={app}
            on={enabled.has(app.id)}
            onChange={(next) => setMiniAppEnabled(app.id, next)}
          />
        ))}

        {/*
          Says what switching one OFF does, where the question is actually
          asked. Nothing is deleted — a toggle like this looks exactly like the
          kind that would throw the data away.
        */}
        <Row gap={space.sm} align="flex-start" style={{ paddingTop: space.sm }}>
          <Ionicons name="lock-closed-outline" size={14} color={colors.inkMuted} />
          <Text variant="caption" tone="muted" style={{ flex: 1 }}>
            Turning one off just hides it. Everything you logged stays, and comes back if you switch it
            on again.
          </Text>
        </Row>
      </View>
    </BottomSheet>
  );
}

/**
 * A card each, and the whole card is the switch: ON is filled in the add-on's
 * own colour, OFF a plain surface — the difference survives a glance across
 * eight of them, which a switch alone did not.
 */
function AddOnCard({
  app,
  on,
  why,
  start,
  onChange,
  onOpen,
}: {
  app: MiniApp;
  on: boolean;
  why?: string;
  start?: string | null;
  onChange: (next: boolean) => void;
  /** Suggestions only: once it is on, take them straight to it. */
  onOpen?: () => void;
}) {
  const { colors, space, radius } = useTheme();
  return (
    <Pressable
      onPress={() => onChange(!on)}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${app.name}. ${app.description}`}
      style={({ pressed }) => ({
        borderRadius: radius.lg,
        padding: space.md,
        opacity: pressed ? 0.7 : 1,
        backgroundColor: on ? `${app.color}0D` : colors.surface,
        borderWidth: 1,
        borderColor: on ? `${app.color}33` : colors.hairline,
      })}
    >
      <Row gap={space.md} align="center">
        <Glyph icon={app.icon} color={on ? app.color : colors.inkMuted} />
        <View style={{ flex: 1, gap: 3 }}>
          <Row align="center" gap={space.sm}>
            <Text variant="body" style={{ flex: 1, fontWeight: '600' }}>
              {app.name}
            </Text>
            <Switch value={on} onValueChange={onChange} accessibilityLabel={`${app.name}, ${on ? 'on' : 'off'}`} />
          </Row>
          {why ? (
            <Row gap={4} align="center">
              <Ionicons name="checkmark-circle" size={13} color={app.color} />
              <Text variant="caption" style={{ flex: 1, color: app.color, fontWeight: '600' }}>
                {why}
              </Text>
            </Row>
          ) : null}
          <Text variant="caption" tone="muted">
            {app.description}
          </Text>
          {start ? (
            <Text variant="caption" style={{ color: colors.ink }}>
              {`First step: ${start}`}
            </Text>
          ) : null}
          {on && onOpen ? (
            <Pressable
              onPress={onOpen}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`Open ${app.name}`}
              style={({ pressed }) => ({ alignSelf: 'flex-start', marginTop: 4, opacity: pressed ? 0.6 : 1 })}
            >
              <Row gap={4} align="center">
                <Text variant="caption" style={{ color: app.color, fontWeight: '700' }}>
                  {`Open ${app.name}`}
                </Text>
                <Ionicons name="arrow-forward" size={13} color={app.color} />
              </Row>
            </Pressable>
          ) : null}
        </View>
      </Row>
    </Pressable>
  );
}
