import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Divider, Glyph, Row, Surface, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { TERMS, type TermsSection } from '~/features/terms/logic/terms';

/**
 * The terms as one card of short rows: an icon, a title, one sentence.
 * The detail sits behind "More" on each row, so the page reads in seconds
 * and nothing is hidden from someone who wants it.
 */
export function TermsContent({ compact = false }: { compact?: boolean }) {
  return (
    <Surface padded={false} style={{ overflow: 'hidden' }}>
      {TERMS.map((section, index) => (
        <View key={section.key}>
          {index > 0 ? <Divider /> : null}
          <TermRow section={section} compact={compact} />
        </View>
      ))}
    </Surface>
  );
}

/**
 * `compact` (the welcome screen): tighter rows, the sentence on one line —
 * the whole sentence and the detail open on tap.
 */
function TermRow({ section, compact }: { section: TermsSection; compact: boolean }) {
  const { colors, space } = useTheme();
  const [open, setOpen] = useState(false);
  const icon = section.icon as keyof typeof Ionicons.glyphMap;
  const tile = compact ? 34 : 42;
  // The colours Settings gives the same subjects.
  const color =
    { advice: colors.pending, care: colors.completed, use: colors.inkSecondary }[section.key] ?? colors.accent;

  return (
    <Pressable
      onPress={() => setOpen((v) => !v)}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: space.md,
        padding: compact ? space.md : space.lg,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <Glyph icon={icon} color={color} size={tile} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{section.title}</Text>
        <Text variant={compact ? 'caption' : 'small'} tone="secondary" numberOfLines={compact && !open ? 1 : undefined}>
          {section.summary}
        </Text>
        {open ? (
          <View style={{ gap: 6, marginTop: 4 }}>
            {section.points.map((point, index) => (
              <Row key={index} gap={space.sm} style={{ alignItems: 'flex-start' }}>
                <Ionicons
                  name="checkmark"
                  size={14}
                  color={color}
                  style={{ marginTop: 2 }}
                />
                <Text variant="small" style={{ flex: 1 }}>
                  {point}
                </Text>
              </Row>
            ))}
          </View>
        ) : null}
      </View>
      <Ionicons
        name={open ? 'chevron-up' : 'chevron-down'}
        size={16}
        color={colors.inkMuted}
        style={{ marginTop: 2 }}
      />
    </Pressable>
  );
}
