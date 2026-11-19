import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * The frame for a share-sheet intake route (`/save-link`, `/save-file`).
 *
 * Those routes are plain stack screens — often the FIRST screen, opened cold
 * from the share extension — not modals. A route sheet drawn inside one has no
 * iOS page-sheet inset, so without this it runs under the notch and the home
 * indicator.
 */
export function IntakeContainer({ loading = false, children }: { loading?: boolean; children?: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.canvas }}>
      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={colors.inkMuted} />
        </View>
      ) : (
        children
      )}
    </SafeAreaView>
  );
}
