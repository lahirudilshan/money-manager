import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Keyboard, View } from 'react-native';
import { Field } from '~/shared/components/forms';
import { BottomSheet, GradientButton, Row, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { backupPasswordProblem } from '../logic/backupKey';

export type BackupPasswordMode =
  /** No password yet, or changing it: new + confirm, with the no-recovery warning. */
  | 'set'
  /** A file sealed with a password this phone has not been given. */
  | 'unlock';

/**
 * The one prompt for the backup password.
 *
 * `onSubmit` does the slow part (PBKDF2) and resolves true on success; the
 * sheet swaps its form for a progress state meanwhile and stays open on failure.
 */
export function BackupPasswordSheet({
  visible,
  mode,
  reason,
  onSubmit,
  onClose,
}: {
  visible: boolean;
  mode: BackupPasswordMode;
  /** One line on why it is being asked — "This backup is encrypted." */
  reason?: string;
  onSubmit: (password: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const { colors, space } = useTheme();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  // Never keep a typed password around once the sheet closes.
  useEffect(() => {
    if (!visible) {
      setPassword('');
      setConfirm('');
      setError(null);
      setTouched(false);
      setWorking(false);
    }
  }, [visible]);

  const problem = mode === 'set' ? backupPasswordProblem(password) : password ? null : 'Enter the password.';
  const mismatch = mode === 'set' && confirm.length > 0 && confirm !== password ? 'The two passwords differ.' : null;
  const ready = !problem && !mismatch && (mode === 'unlock' || confirm === password);

  async function submit() {
    setTouched(true);
    if (!ready || working) return;
    // The keyboard would otherwise cover the progress state below.
    Keyboard.dismiss();
    setWorking(true);
    setError(null);
    try {
      const ok = await onSubmit(password);
      if (!ok) setError(mode === 'unlock' ? 'That is not the password for this file.' : 'Could not save the password.');
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setWorking(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={working ? () => undefined : onClose}
      title={mode === 'set' ? 'Backup password' : 'Enter backup password'}
      icon="key-outline"
      iconColor={colors.accent}
      footer={
        <GradientButton
          label={working ? 'Securing…' : mode === 'set' ? 'Save password' : 'Unlock'}
          onPress={() => void submit()}
          disabled={working || (touched && !ready)}
        />
      }
    >
      {working ? (
        // The whole body becomes the progress state, so it cannot be missed
        // or mistaken for a sheet that ignored the tap.
        <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xl }}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text variant="body" style={{ textAlign: 'center' }}>
            {mode === 'set' ? 'Securing your password…' : 'Checking the password…'}
          </Text>
          <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
            Keep Dayly open until this finishes.
          </Text>
        </View>
      ) : (
      <View style={{ gap: space.md }}>
        <Text tone="muted">
          {reason ??
            (mode === 'set'
              ? 'Every backup and sync file is encrypted with this password before it leaves your phone. Google, or anyone who gets the file, sees only scrambled data.'
              : 'This file is encrypted. Enter the backup password it was made with.')}
        </Text>

        <Field
          label={mode === 'set' ? 'New password' : 'Password'}
          value={password}
          onChangeText={setPassword}
          secure={mode === 'set' ? 'newPassword' : 'password'}
          autoFocus
          error={touched ? problem : null}
          clearable={false}
        />
        {mode === 'set' ? (
          <Field
            label="Type it again"
            value={confirm}
            onChangeText={setConfirm}
            secure="newPassword"
            error={mismatch ?? (touched && confirm !== password ? 'The two passwords differ.' : null)}
            clearable={false}
          />
        ) : null}

        {mode === 'set' ? (
          <Row gap={space.sm} style={{ alignItems: 'flex-start' }}>
            <Ionicons name="warning-outline" size={18} color={colors.pending} />
            <Text variant="caption" tone="muted" style={{ flex: 1 }}>
              Write it down or keep it in a password manager. If it is forgotten, encrypted backups cannot be
              opened — by anyone, including us. Family phones that share your Drive folder need the same password.
            </Text>
          </Row>
        ) : null}

        {error ? (
          <Text variant="caption" style={{ color: colors.danger }}>
            {error}
          </Text>
        ) : null}
      </View>
      )}
    </BottomSheet>
  );
}
