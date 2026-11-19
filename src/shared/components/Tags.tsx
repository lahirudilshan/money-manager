/**
 * Tag chips and the tag editor, shared by Documents and Collections.
 *
 * The editor's model: tags FOLLOW the suggestions (generated from the text
 * the user is typing) until the user removes or adds one by hand; from then
 * on `manual` holds the list, and "Reset to suggested" hands it back.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Label, Row, Text } from '~/shared/components/ui';
import { parseTags } from '~/shared/lib/tags';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** One tag. `onPress` filters by it; `onRemove` shows an ×; `suggested` shows a +. */
export function TagChip({
  tag,
  onPress,
  onRemove,
  suggested = false,
  selected = false,
}: {
  tag: string;
  onPress?: () => void;
  onRemove?: () => void;
  suggested?: boolean;
  selected?: boolean;
}) {
  const { colors, radius, space } = useTheme();
  const background = selected ? colors.accent : suggested ? 'transparent' : colors.accentSoft;
  const ink = selected ? colors.inkInverse : colors.accentInk;

  return (
    <Pressable
      onPress={onPress ?? onRemove}
      disabled={!onPress && !onRemove}
      accessibilityRole="button"
      accessibilityLabel={onRemove ? `Remove tag ${tag}` : suggested ? `Add tag ${tag}` : `Tag ${tag}`}
      hitSlop={4}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: space.sm + 2,
        paddingVertical: 5,
        borderRadius: radius.pill,
        backgroundColor: background,
        borderWidth: 1,
        borderColor: suggested ? colors.hairlineStrong : 'transparent',
        borderStyle: suggested ? 'dashed' : 'solid',
      })}
    >
      {suggested ? <Ionicons name="add" size={13} color={colors.inkSecondary} /> : null}
      <Text
        variant="caption"
        color={suggested ? colors.inkSecondary : ink}
        style={{ fontWeight: '700' }}
      >
        {`#${tag}`}
      </Text>
      {onRemove ? <Ionicons name="close" size={13} color={ink} /> : null}
    </Pressable>
  );
}

/**
 * Editable tags. `manual` null = automatic: the shown tags are the
 * suggestions. Any edit calls `onChange` with the full list.
 */
export function TagEditor({
  suggestions,
  manual,
  onChange,
  hint = 'Suggested from your text',
}: {
  suggestions: readonly string[];
  manual: string[] | null;
  onChange: (tags: string[] | null) => void;
  hint?: string;
}) {
  const { colors, radius, space } = useTheme();
  const [draft, setDraft] = useState('');
  const tags = manual ?? [...suggestions];
  const extra = suggestions.filter((t) => !tags.includes(t));

  function add(raw: string) {
    const added = parseTags(raw);
    setDraft('');
    if (added.length === 0) return;
    onChange([...tags, ...added.filter((t) => !tags.includes(t))]);
  }

  return (
    <View style={{ gap: space.sm }}>
      <Row justify="space-between" align="center">
        <Label>TAGS</Label>
        {manual === null && tags.length > 0 ? (
          <Row gap={4}>
            <Ionicons name="sparkles-outline" size={12} color={colors.accent} />
            <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700' }}>
              {hint}
            </Text>
          </Row>
        ) : manual !== null ? (
          <Pressable onPress={() => onChange(null)} hitSlop={8} accessibilityRole="button">
            <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
              Reset to suggested
            </Text>
          </Pressable>
        ) : null}
      </Row>

      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: space.xs + 2,
          padding: space.sm,
          minHeight: 48,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surface,
        }}
      >
        {tags.map((tag) => (
          <TagChip key={tag} tag={tag} onRemove={() => onChange(tags.filter((t) => t !== tag))} />
        ))}
        <TextInput
          value={draft}
          onChangeText={(text) => (/[,\s]$/.test(text) ? add(text) : setDraft(text))}
          onSubmitEditing={() => add(draft)}
          placeholder={tags.length === 0 ? 'Add tags — type and press space' : 'Add tag'}
          placeholderTextColor={colors.inkFaint}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          blurOnSubmit={false}
          accessibilityLabel="Add a tag"
          style={{ flexGrow: 1, minWidth: 90, paddingVertical: 6, paddingHorizontal: 4, fontSize: 15, color: colors.ink }}
        />
      </View>

      {extra.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs + 2 }}>
          {extra.map((tag) => (
            <TagChip key={tag} tag={tag} suggested onPress={() => onChange([...tags, tag])} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
