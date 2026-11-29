/**
 * The add-on picker: "what do you need?" first, the full list under it.
 *
 * People don't know an add-on's name before they've met it, so the box takes a
 * sentence ("my friend owes me money") rather than a name. The on-device finder
 * answers as they type; AI is only offered for a sentence it misses, or when
 * they want a second opinion — and only sends the sentence.
 *
 * Switched ON in place rather than needing a save: the switch IS the setting,
 * `setMiniAppEnabled` writes immediately.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, Switch, TextInput, View } from 'react-native';
import { BottomSheet, Button, Glyph, Label, Row, Text } from '~/shared/components/ui';
import { MINI_APPS, parseEnabled, type MiniApp } from '~/shared/lib/miniApps';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { findAddOns, NEED_EXAMPLES, whyLine } from '../logic/addOnFinder';
import type { AddOnPick } from '../logic/addOnAi';
import { addOnAiBlocked, askAddOnAi } from '../services/addOnAi';

type Suggestion = { app: MiniApp; why: string };

export function AddOnsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors, space } = useTheme();
  const miniApps = useAppSelector((s) => s.miniApps);
  const { setMiniAppEnabled } = useAppActions();
  const enabled = parseEnabled(miniApps);

  const [need, setNeed] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPicks, setAiPicks] = useState<AddOnPick[] | null>(null);
  const [aiTip, setAiTip] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  // A new sentence makes the last AI answer stale.
  useEffect(() => {
    setAiPicks(null);
    setAiTip(null);
    setAiError(null);
  }, [need]);

  const trimmed = need.trim();
  const local = useMemo(() => findAddOns(trimmed), [trimmed]);
  // Read once per open: the AI switch lives on another screen.
  const aiBlocked = useMemo(() => (visible ? addOnAiBlocked() : null), [visible]);

  const suggestions: Suggestion[] = aiPicks
    ? aiPicks.map((p) => ({ app: p.app, why: p.why }))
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

  async function askAi() {
    setAiBusy(true);
    setAiError(null);
    const result = await askAddOnAi(trimmed);
    setAiBusy(false);
    if (!result.ok) {
      setAiError(result.error);
      return;
    }
    setAiPicks(result.picks);
    setAiTip(result.tip);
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
          <Ionicons name="sparkles-outline" size={16} color={colors.accent} />
          <TextInput
            value={need}
            onChangeText={setNeed}
            placeholder="What do you need help with?"
            placeholderTextColor={colors.inkMuted}
            autoCorrect={false}
            returnKeyType="search"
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
              Say it in your own words. Tap one to try:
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
                <Label>{aiPicks ? 'AI SUGGESTS' : 'SUGGESTED FOR YOU'}</Label>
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

            {suggestions.length === 0 ? (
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
                on={enabled.has(s.app.id)}
                onChange={(next) => setMiniAppEnabled(s.app.id, next)}
              />
            ))}

            {/* AI only when it is set up, and never automatically. */}
            {!aiBlocked && !aiPicks ? (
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
                Only what you typed was sent to AI.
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
  onChange,
}: {
  app: MiniApp;
  on: boolean;
  why?: string;
  onChange: (next: boolean) => void;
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
        </View>
      </Row>
    </Pressable>
  );
}
