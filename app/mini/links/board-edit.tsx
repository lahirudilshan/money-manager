import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { ColorPicker, Field, PillSelect } from '~/shared/components/forms';
import { BottomSheet, GradientButton, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { linkBoardRepo } from '~/db/repositories/links';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { BOARD_KINDS, boardKind, suggestKind, type BoardKind } from '~/features/links/logic/boards';

type IconName = keyof typeof Ionicons.glyphMap;


/**
 * Make a collection, or edit one (`?id=`). The kind follows the name until
 * picked ("Ella ideas" → Travel). Dates and plans live in the Trip planner.
 */
export default function LinkBoardForm() {
  const { space } = useTheme();
  const router = useRouter();
  const closeModal = useModalClose();
  const params = useLocalSearchParams<{ id?: string; kind?: string }>();
  const existing = useMemo(() => (params.id ? linkBoardRepo.byId(params.id) : undefined), [params.id]);

  const [name, setName] = useState(existing?.name ?? '');
  const [kindPicked, setKindPicked] = useState<BoardKind | null>(
    (existing?.kind as BoardKind | undefined) ?? (params.kind as BoardKind | undefined) ?? null,
  );
  const [color, setColor] = useState<string | null>(existing?.color ?? null);
  const [note, setNote] = useState(existing?.note ?? '');

  const kindId = kindPicked ?? suggestKind(name) ?? 'general';
  const kind = boardKind(kindId);
  const shownColor = color ?? kind.color;
  const trimmed = name.trim();
  const clash = linkBoardRepo
    .all()
    .find((b) => b.id !== existing?.id && b.name.trim().toLowerCase() === trimmed.toLowerCase());
  const canSave = trimmed.length > 0 && !clash;

  function save() {
    if (!canSave) return;
    const fields = {
      name: trimmed,
      kind: kindId,
      color: shownColor,
      icon: null,
      note: note.trim() || null,
    };
    if (existing) linkBoardRepo.update(existing.id, fields);
    else linkBoardRepo.create(fields);
    closeModal();
  }

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={closeModal}
      title={existing ? 'Edit collection' : 'New collection'}
      icon={kind.icon as IconName}
      iconColor={shownColor}
      footer={
        <GradientButton label={existing ? 'Save collection' : 'Create collection'} icon="checkmark" disabled={!canSave} onPress={save} />
      }
    >
      <Field
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder={kind.placeholder}
        autoFocus={!existing}
        error={clash ? `You already have a collection called ${clash.name}.` : undefined}
      />

      <PillSelect
        label="WHAT IT IS FOR"
        options={BOARD_KINDS.map((k) => ({ key: k.id, label: k.label, icon: k.icon as IconName }))}
        selectedKey={kindId}
        onSelect={(key) => setKindPicked(key as BoardKind)}
      />
      <Text variant="caption" tone="muted" style={{ marginTop: -space.sm, paddingHorizontal: space.xs }}>
        {!kindPicked && suggestKind(name) ? `Picked from the name. ${kind.hint}.` : `${kind.hint}.`}
      </Text>

      <ColorPicker label="Colour" value={shownColor} suggested={!color} onChange={setColor} />

      <Field label="Note" value={note} onChangeText={setNote} placeholder="Not set" multiline />

    </BottomSheet>
  );
}
