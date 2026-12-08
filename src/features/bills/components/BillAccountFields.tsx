import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Field } from '~/shared/components/forms';
import { Label, Row, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useAppActions, useAppSelector } from '~/store/useAppStore';

/**
 * Which house a bill account belongs to, and what to call it.
 *
 * Unlike `HousePicker` this asks even with ONE house: naming the account is
 * how a second house comes into being ("+ Another house"), and a single home
 * shown as already picked costs nothing — the user only reads it.
 */
export function BillAccountFields({
  houseId,
  onHouse,
  nickname,
  onNickname,
  nicknamePlaceholder,
}: {
  houseId: string | null;
  onHouse: (houseId: string | null) => void;
  nickname: string;
  onNickname: (text: string) => void;
  nicknamePlaceholder: string;
}) {
  const { colors, radius, space } = useTheme();
  const houses = useAppSelector((s) => s.houses);
  const { addHouse } = useAppActions();
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');

  const live = houses.filter((h) => !h.archivedAt);

  const chip = (key: string, label: string, icon: keyof typeof Ionicons.glyphMap, on: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingVertical: 8,
        paddingHorizontal: space.md,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: on ? colors.accent : colors.hairline,
        backgroundColor: on ? colors.accentSoft : colors.surface,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Ionicons name={icon} size={14} color={on ? colors.accentInk : colors.inkSecondary} />
      <Text variant="small" color={on ? colors.accentInk : colors.ink} style={{ fontWeight: on ? '700' : '500' }}>
        {label}
      </Text>
    </Pressable>
  );

  const saveNew = () => {
    const name = newName.trim();
    if (!name) {
      setAdding(false);
      return;
    }
    const house = addHouse({ name });
    onHouse(house.id);
    setNewName('');
    setAdding(false);
  };

  return (
    <View style={{ gap: space.md }}>
      <View style={{ gap: space.sm }}>
        <Label>WHICH HOUSE IS IT FOR?</Label>
        <Row style={{ flexWrap: 'wrap', gap: space.sm }}>
          {live.map((house) =>
            chip(house.id, house.name, house.isPrimary ? 'home' : 'home-outline', houseId === house.id, () =>
              onHouse(houseId === house.id ? null : house.id),
            ),
          )}
          {chip('none', 'Not a house bill', 'remove-circle-outline', houseId === null, () => onHouse(null))}
          {adding ? null : chip('add', 'Another house', 'add', false, () => setAdding(true))}
        </Row>
        {adding ? (
          <Row style={{ gap: space.sm, alignItems: 'center' }}>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              placeholder="e.g. Parents' house, Kandy annexe"
              placeholderTextColor={colors.inkMuted}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={saveNew}
              style={{
                flex: 1,
                color: colors.ink,
                fontSize: 15,
                paddingVertical: 10,
                paddingHorizontal: space.md,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: colors.hairline,
                backgroundColor: colors.surface,
              }}
            />
            <Pressable onPress={saveNew} hitSlop={8} accessibilityRole="button" accessibilityLabel="Add this house">
              <Text variant="small" color={colors.accent} style={{ fontWeight: '700' }}>
                Add
              </Text>
            </Pressable>
          </Row>
        ) : null}
        <Text variant="caption" tone="muted">
          Its payments are counted under this house from now on.
        </Text>
      </View>

      <Field label="NICKNAME" value={nickname} onChangeText={onNickname} placeholder={nicknamePlaceholder} maxLength={40} />
    </View>
  );
}
