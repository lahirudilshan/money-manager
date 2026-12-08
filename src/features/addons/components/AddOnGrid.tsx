import React from 'react';
import { View } from 'react-native';
import { DragGrid } from '~/shared/components/DragGrid';
import { Glyph, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import type { MiniApp } from '~/shared/lib/miniApps';

/*
 * Four across, like the home screen's quick-action row above it, so the
 * section stays compact and the board stays near the fold.
 */
const COLUMNS = 4;
const ICON = 44;
/*
 * One row's stride: sm 8 top + 44 icon + xs+2 6 gap + two 14pt name lines + sm 8 bottom.
 * Sized for TWO name lines so "Periods & best days" never touches the row below.
 */
const CELL_HEIGHT = 94;

/**
 * The home screen's enabled add-ons as an iPhone-style icon grid.
 *
 * Four to a row, icon over a short name — a row per add-on with its whole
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
  const { space } = useTheme();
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
        <View style={{ alignItems: 'center', paddingTop: space.sm, gap: space.xs + 2, paddingHorizontal: space.xs }}>
          <Glyph icon={app.icon} color={app.color} size={ICON} />
          <Text variant="caption" tone="secondary" numberOfLines={2} style={{ textAlign: 'center', fontWeight: '600', lineHeight: 14, fontSize: 11 }}>
            {app.name}
          </Text>
        </View>
      )}
    />
  );
}
