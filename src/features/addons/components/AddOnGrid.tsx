import React from 'react';
import { View } from 'react-native';
import { DragGrid } from '~/shared/components/DragGrid';
import { Glyph, Text } from '~/shared/components/ui';
import type { MiniApp } from '~/shared/lib/miniApps';

/*
 * Three across, not four: the home screen only switches to the grid at three
 * add-ons, and wider cells let names like "Periods & best days" breathe.
 */
const COLUMNS = 3;
/*
 * One row's stride: 10 top + 52 icon + 8 gap + two 15pt name lines + 8 bottom.
 * Sized for TWO name lines so "Periods & best days" never touches the row
 * below; a one-line name just gets more air underneath.
 */
const CELL_HEIGHT = 108;

/**
 * The home screen's enabled add-ons as an iPhone-style icon grid.
 *
 * Three to a row, icon over a short name — a row per add-on with its whole
 * description pushed the board below the fold once a few were switched on.
 * Hold to arrange; see `DragGrid`.
 */
export function AddOnGrid({
  apps,
  editing,
  onEditingChange,
  onOpen,
  onReorder,
}: {
  apps: MiniApp[];
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onOpen: (app: MiniApp) => void;
  onReorder: (orderedIds: string[]) => void;
}) {
  return (
    <DragGrid
      items={apps}
      columns={COLUMNS}
      cellHeight={CELL_HEIGHT}
      editing={editing}
      onEditingChange={onEditingChange}
      onPress={onOpen}
      onReorder={onReorder}
      accessibilityLabel={(app) => `Open ${app.name}`}
      renderCell={(app) => (
        <View style={{ alignItems: 'center', paddingTop: 10, gap: 8, paddingHorizontal: 6 }}>
          <Glyph icon={app.icon} color={app.color} size={52} />
          <Text variant="caption" numberOfLines={2} style={{ textAlign: 'center', fontWeight: '600', lineHeight: 15 }}>
            {app.name}
          </Text>
        </View>
      )}
    />
  );
}
