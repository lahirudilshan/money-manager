import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { Text } from '~/shared/components/ui';
import type { LearningSms } from '~/store/smsSlice';
import type { UserAnswer } from '~/features/sms/logic/userTeach';
import { TeachSmsSheet } from './TeachSmsSheet';

const COPY: Record<LearningSms['status'], { title: string; body: string }> = {
  reading: {
    title: 'Reading a new message format…',
    body: 'Smart Detect is learning how your bank words this. It turns into a transaction here in a moment.',
  },
  unread: {
    title: "Couldn't read this message",
    body: 'Tell Dayly what it is — it learns, and reads the next one like it by itself.',
  },
  cut: {
    title: 'Message arrived cut short',
    body: 'Your Shortcut sent only part of it, so it cannot be read.',
  },
};

/**
 * A bank message Smart Detect has but cannot read yet — sits in the Smart
 * Detect section beside the drafts, so a message being learned is never
 * simply missing from the dashboard.
 */
export function LearningSmsCard({
  item,
  onDismiss,
  onRetry,
  onTeach,
}: {
  item: LearningSms;
  onDismiss: () => void;
  onRetry: () => void;
  /** The user's answer to "what is this message?" — see TeachSmsSheet. */
  onTeach?: (answer: UserAnswer) => void;
}) {
  const [teaching, setTeaching] = useState(false);
  const { colors, space, radius } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const copy = COPY[item.status];
  const reading = item.status === 'reading';

  return (
    <View
      style={{
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.hairline,
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}
    >
      <Pressable
        onPress={() => setExpanded((value) => !value)}
        accessibilityRole="button"
        accessibilityLabel={`${copy.title} ${copy.body} Tap to ${expanded ? 'hide' : 'show'} the message.`}
        style={({ pressed }) => ({
          padding: space.md,
          gap: space.sm,
          backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
        })}
      >
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: radius.sm,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.accentSoft,
            }}
          >
            {reading ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons
                name={item.status === 'cut' ? 'cut-outline' : 'help-circle-outline'}
                size={17}
                color={colors.accent}
              />
            )}
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text variant="bodyStrong">{copy.title}</Text>
            <Text variant="caption" tone="muted">
              {copy.body}
            </Text>
          </View>
        </View>
        <Text
          variant="caption"
          tone="muted"
          numberOfLines={expanded ? undefined : 2}
          style={{
            padding: space.sm,
            borderRadius: radius.sm,
            backgroundColor: colors.surfaceSunken,
          }}
        >
          {item.raw}
        </Text>
      </Pressable>

      <View style={{ flexDirection: 'row', gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.md }}>
        <Action label="Not money" icon="close" onPress={onDismiss} />
        {item.status === 'unread' && onTeach ? (
          <Action label="Tell Dayly what it is" icon="school-outline" primary onPress={() => setTeaching(true)} />
        ) : item.status === 'unread' ? (
          <Action label="Try again" icon="refresh" primary onPress={onRetry} />
        ) : null}
      </View>
      {onTeach ? (
        <TeachSmsSheet
          raw={item.raw}
          visible={teaching}
          onClose={() => setTeaching(false)}
          onTeach={onTeach}
        />
      ) : null}
    </View>
  );
}

function Action({
  label,
  icon,
  primary,
  onPress,
}: {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  primary?: boolean;
  onPress: () => void;
}) {
  const { colors, space, radius } = useTheme();
  const tint = primary ? colors.accent : colors.inkMuted;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingVertical: space.sm,
        borderRadius: radius.md,
        backgroundColor: primary ? colors.accentSoft : pressed ? colors.surfaceSunken : 'transparent',
        borderWidth: primary ? 0 : 1,
        borderColor: colors.hairline,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Ionicons name={icon} size={15} color={tint} />
      <Text variant="small" color={tint} style={{ fontWeight: '700' }}>
        {label}
      </Text>
    </Pressable>
  );
}
