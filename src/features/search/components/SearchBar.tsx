import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect } from 'react';
import { Pressable } from 'react-native';
import { Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import type { SearchScope } from '../logic/globalSearch';
import { preloadSearchIndex } from './useSearchIndex';

/**
 * THE search box. Not an input: a tap opens the one Search screen, which
 * searches everything. A page that wants search (Collections, …) shows this
 * same bar with its `scopes`, so Search opens showing only that page's
 * kinds — there is no second search engine or results list per page. Pages
 * keep only their own filters (chips), never their own text search.
 */
export function SearchBar({
  scopes,
  query,
  placeholder = 'Search anything — bills, documents, SMS…',
}: {
  /**
   * The page's context: Search opens showing ONLY these kinds (one kind =
   * no chips, its own title), with a way out to search everything.
   */
  scopes?: readonly SearchScope[];
  /** Open Search with this already typed. */
  query?: string;
  placeholder?: string;
} = {}) {
  const { colors, radius, space } = useTheme();
  const router = useRouter();

  // Warm Search's data while the page sits idle, so opening it is instant.
  useEffect(preloadSearchIndex, []);

  return (
    <Pressable
      onPress={() =>
        router.push({
          pathname: '/search',
          params: {
            ...(scopes?.length ? { only: scopes.join(',') } : {}),
            ...(query ? { q: query } : {}),
          },
        })
      }
      accessibilityRole="search"
      accessibilityLabel={placeholder}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        borderRadius: radius.pill,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.hairline,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Ionicons name="search" size={18} color={colors.inkSecondary} />
      <Text variant="body" color={colors.inkFaint} style={{ fontSize: 15, flex: 1 }} numberOfLines={1}>
        {placeholder}
      </Text>
    </Pressable>
  );
}
