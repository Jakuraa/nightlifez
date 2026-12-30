import { Tabs } from "expo-router";
import { NIGHTLIFEZ_TOKENS } from "@nightlifez/shared";

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: NIGHTLIFEZ_TOKENS.colors.primary,
        tabBarInactiveTintColor: NIGHTLIFEZ_TOKENS.colors.inkMuted,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: "700"
        },
        tabBarItemStyle: {
          minHeight: 44
        },
        tabBarStyle: {
          backgroundColor: "#FFFFFF",
          borderTopColor: NIGHTLIFEZ_TOKENS.colors.border
        },
        headerShown: false
      }}
    >
      <Tabs.Screen name="index" options={{ title: "For You" }} />
      <Tabs.Screen name="events" options={{ title: "Events" }} />
      <Tabs.Screen name="trips" options={{ title: "Trips" }} />
      <Tabs.Screen name="exclusive" options={{ title: "Exclusive" }} />
      {/* Legacy vertical screens kept non-routable in the tab bar for deep-link safety. */}
      <Tabs.Screen name="dining" options={{ href: null }} />
      <Tabs.Screen name="movies" options={{ href: null }} />
      <Tabs.Screen name="play" options={{ href: null }} />
    </Tabs>
  );
}
