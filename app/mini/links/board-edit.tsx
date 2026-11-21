import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { ColorPicker, Field, PillSelect } from '~/shared/components/forms';
import { BottomSheet, GradientButton, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { linkBoardRepo } from '~/db/repositories/links';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { BOARD_KINDS, boardKind, childrenOf, parentChoices, parentOf, sortBoards, suggestKind, type BoardKind } from '~/features/links/logic/boards';

type IconName = keyof typeof Ionicons.glyphMap;


const TOP = '__top__';

/**
 * Make a collection, or edit one (`?id=`). The kind follows the name until
 * picked ("Ella ideas" → Travel). `?parent=` starts it inside that one, as a
 * sub-collection — taking the parent's kind and colour. Only one level: a
 * collection that holds sub-collections stays at the top. Dates and plans
 * live in the Trip planner.
 */
export default function LinkBoardForm() {
  const { space } = useTheme();
  const router = useRouter();
  const closeModal = useModalClose();
  const params = useLocalSearchParams<{ id?: string; kind?: string; parent?: string }>();
  const existing = useMemo(() => (params.id ? linkBoardRepo.byId(params.id) : undefined), [params.id]);
  const allBoards = useMemo(() => linkBoardRepo.all(), []);
  const choices = useMemo(() => sortBoards(parentChoices(allBoards, existing?.id ?? null)), [allBoards, existing]);
  const holds = existing ? childrenOf(allBoards, existing.id).length : 0;
  const [parentId, setParentId] = useState<string | null>(() => {
    const start = existing ? (parentOf(existing, allBoards)?.id ?? null) : (params.parent ?? null);
    return start && choices.some((b) => b.id === start) ? start : null;
  });
  const parent = choices.find((b) => b.id === parentId);

  const [name, setName] = useState(existing?.name ?? '');
  const startParent = !existing && params.parent ? allBoards.find((b) => b.id === params.parent) : undefined;
  const [kindPicked, setKindPicked] = useState<BoardKind | null>(
    (existing?.kind as BoardKind | undefined) ??
      (params.kind as BoardKind | undefined) ??
      (startParent?.kind as BoardKind | undefined) ??
      null,
  );
  const [color, setColor] = useState<string | null>(existing?.color ?? startParent?.color ?? null);
  const [note, setNote] = useState(existing?.note ?? '');

  const kindId = kindPicked ?? suggestKind(name) ?? 'general';
  const kind = boardKind(kindId);
  const shownColor = color ?? kind.color;
  const trimmed = name.trim();
  // Names are unique among siblings: "Travel › Food" and "Food" can both exist.
  const clash = allBoards.find(
    (b) =>
      b.id !== existing?.id &&
      (parentOf(b, allBoards)?.id ?? null) === parentId &&
      b.name.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  const canSave = trimmed.length > 0 && !clash;

  function save() {
    if (!canSave) return;
    const fields = {
      name: trimmed,
      kind: kindId,
      color: shownColor,
      icon: null,
      note: note.trim() || null,
      parentId: holds > 0 ? null : parentId,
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
      title={existing ? 'Edit collection' : parentId ? 'New sub-collection' : 'New collection'}
      eyebrow={parent ? `Inside ${parent.name}` : undefined}
      icon={kind.icon as IconName}
      iconColor={shownColor}
      footer={
        <GradientButton label={existing ? 'Save collection' : parentId ? 'Create sub-collection' : 'Create collection'} icon="checkmark" disabled={!canSave} onPress={save} />
      }
    >
      <Field
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder={kind.placeholder}
        autoFocus={!existing}
        clearable
        maxLength={40}
        error={
          clash ? `${parent ? `${parent.name} already has` : 'You already have'} a collection called ${clash.name}.` : undefined
        }
      />

      {holds > 0 ? (
        <Text variant="caption" tone="secondary" style={{ paddingHorizontal: space.xs }}>
          {`Holds ${holds} ${holds === 1 ? 'sub-collection' : 'sub-collections'}, so it stays at the top level.`}
        </Text>
      ) : choices.length > 0 ? (
        <PillSelect
          label="INSIDE"
          options={[
            { key: TOP, label: 'Top level', icon: 'albums-outline' as IconName },
            ...choices.map((b) => ({ key: b.id, label: b.name, icon: (b.icon ?? boardKind(b.kind).icon) as IconName })),
          ]}
          selectedKey={parentId ?? TOP}
          onSelect={(key) => setParentId(key === TOP ? null : key)}
        />
      ) : null}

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

      <Field label="Note" value={note} onChangeText={setNote} placeholder="Not set" multiline clearable />

    </BottomSheet>
  );
}
