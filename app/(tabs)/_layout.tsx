import { Tabs } from 'expo-router';
import React from 'react';
import { AreaLock } from '~/shared/components/AppLockGate';
import { TabBar } from '~/shared/components/TabBar';

/**
 * The tab bar floats above the content (see TabBar), so screens add their own
 * bottom padding via `TAB_BAR_CLEARANCE` rather than reserving layout space
 * here.
 */
export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      // Tabs are judged one by one: Settings can be locked while Home is not.
      screenLayout={({ route, children }) => (
        <AreaLock routeName={route.name}>{children}</AreaLock>
      )}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="transactions" options={{ title: 'Activity' }} />
      <Tabs.Screen name="list" options={{ title: 'Budget' }} />
      <Tabs.Screen name="cards" options={{ title: 'Accounts' }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
      {/*
        Loans are liabilities: reached from Accounts (and Home), the way money
        apps file them under accounts, rather than taking a dock slot.
      */}
      <Tabs.Screen name="loans" options={{ href: null }} />
      {/*
        Income is a managed screen reached from the dashboard and settings, not
        a primary destination — kept as a route but pulled off the dock.
      */}
      <Tabs.Screen name="income" options={{ href: null }} />
    </Tabs>
  );
}
