import { useLocalSearchParams, useScrollToTop } from 'expo-router';
import React, { useMemo, useRef } from 'react';
import { ScrollView } from 'react-native';
import { TransactionExplorer } from '~/features/transactions/components/TransactionExplorer';
import { stateFromParams, type ExploreParams } from '~/features/transactions/logic/explore';
import { useTabBarClearance } from '~/shared/components/TabBar';

/**
 * The Activity tab: every transaction, filterable. Other screens open it
 * already narrowed (`/transactions?cats=…&accts=…&from=…&to=…&type=…`); a new
 * set of params remounts the explorer with them.
 */
export default function TransactionsTab() {
  const scrollRef = useRef<ScrollView>(null);
  useScrollToTop(scrollRef);
  const clearance = useTabBarClearance();
  const params = useLocalSearchParams<ExploreParams & Record<string, string>>();
  const key = JSON.stringify([params.range, params.from, params.to, params.cats, params.lines, params.accts, params.type, params.min, params.max]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const initial = useMemo(() => stateFromParams(params), [key]);
  return <TransactionExplorer key={key} initial={initial} scrollRef={scrollRef} bottomPadding={clearance} />;
}
