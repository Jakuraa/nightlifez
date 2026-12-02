import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import {
  DISCOVERY_CATEGORIES,
  formatInr,
  getMinTierPrice,
  NIGHTLIFEZ_TOKENS,
  type PulseEvent
} from "@nightlifez/shared";
import { NativeEventCard, NativeTopBar } from "../../src/components/NativeDiscovery";
import { useNativeSession } from "../../src/lib/session";

export default function ForYouScreen() {
  const router = useRouter();
  const { client, configError, selectedCity, setSelectedCity } = useNativeSession();
  const [events, setEvents] = useState<PulseEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadFeed = useCallback(async () => {
    if (configError) {
      setError(configError);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await client.getEvents({ city: selectedCity });
      setEvents(res.events ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load live events");
    } finally {
      setLoading(false);
    }
  }, [client, selectedCity, configError]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const featured = events.filter((e) => e.isFeatured);
  const heroEvent = featured[0] ?? events[0] ?? null;
  const trending = events.filter((e) => e.id !== heroEvent?.id);

  return (
    <View style={styles.root}>
      <NativeTopBar selectedCity={selectedCity} onSelectCity={(slug) => void setSelectedCity(slug)} />

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {loading ? (
          <View style={styles.stateCard}>
            <ActivityIndicator color={NIGHTLIFEZ_TOKENS.colors.primary} />
            <Text style={styles.stateText}>Loading live events...</Text>
          </View>
        ) : error ? (
          <View style={styles.stateCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void loadFeed()} style={styles.retryBtn}>
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        ) : events.length === 0 ? (
          <View style={styles.stateCard}>
            <Text style={styles.sectionHeading}>No events found for this location</Text>
            <Pressable onPress={() => void setSelectedCity("all")} style={styles.retryBtn}>
              <Text style={styles.retryText}>Show All India</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {heroEvent ? (
              <Pressable
                onPress={() => router.push(`/events/${heroEvent.slug}`)}
                style={styles.heroCard}
              >
                <View style={[styles.heroArt, { backgroundColor: heroEvent.accentColor }]}>
                  <Text style={styles.heroBadge}>FEATURED · {heroEvent.category.toUpperCase()}</Text>
                  <Text style={styles.heroTitle}>{heroEvent.title}</Text>
                  <Text style={styles.heroMeta}>{heroEvent.dateLabel}</Text>
                  <Text style={styles.heroVenue}>{heroEvent.venueName}</Text>
                  <View style={styles.heroFooter}>
                    <Text style={styles.heroPrice}>
                      {formatInr(getMinTierPrice(heroEvent.tiers))} onwards
                    </Text>
                    <View style={styles.heroBtn}>
                      <Text style={styles.heroBtnText}>Book tickets</Text>
                    </View>
                  </View>
                </View>
              </Pressable>
            ) : null}

            <Text style={styles.sectionHeading}>Featured Experiences</Text>
            <FlatList
              horizontal
              showsHorizontalScrollIndicator={false}
              data={featured.length > 0 ? featured : events}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.rail}
              renderItem={({ item }) => <NativeEventCard event={item} width={264} />}
            />

            {trending.length > 0 ? (
              <>
                <Text style={styles.sectionHeading}>Trending Near You</Text>
                <View style={styles.stackList}>
                  {trending.slice(0, 4).map((evt) => (
                    <NativeEventCard key={evt.id} event={evt} />
                  ))}
                </View>
              </>
            ) : null}
          </>
        )}

        <Text style={styles.sectionHeading}>Discover by Category</Text>
        <View style={styles.catGrid}>
          {DISCOVERY_CATEGORIES.map((cat) => (
            <Pressable
              key={cat.key}
              onPress={() => router.push(`/events?category=${encodeURIComponent(cat.key)}` as never)}
              style={styles.catTile}
            >
              <View style={[styles.catIcon, { backgroundColor: cat.color }]}>
                <Text style={styles.catIconText}>{cat.label.slice(0, 2).toUpperCase()}</Text>
              </View>
              <Text style={styles.catLabel}>{cat.label}</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: NIGHTLIFEZ_TOKENS.colors.surfaceMuted },
  container: { flex: 1 },
  content: { padding: 16, gap: 16, paddingBottom: 32 },
  stateCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 20,
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border
  },
  stateText: { fontSize: 13, color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  errorText: { fontSize: 13, fontWeight: "700", color: "#DC2626", textAlign: "center" },
  retryBtn: {
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primary,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8
  },
  retryText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  heroCard: { borderRadius: 22, overflow: "hidden" },
  heroArt: { padding: 20, gap: 8 },
  heroBadge: { color: "#E9D5FF", fontSize: 11, fontWeight: "800" },
  heroTitle: { color: "#FFFFFF", fontSize: 22, fontWeight: "800" },
  heroMeta: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  heroVenue: { color: "rgba(255,255,255,0.8)", fontSize: 12 },
  heroFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 8
  },
  heroPrice: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  heroBtn: {
    backgroundColor: "#111319",
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8
  },
  heroBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  sectionHeading: { fontSize: 18, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  rail: { gap: 12 },
  stackList: { gap: 12 },
  catGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  catTile: {
    width: "31%",
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 12,
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border
  },
  catIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  catIconText: { color: "#FFFFFF", fontSize: 11, fontWeight: "800" },
  catLabel: { fontSize: 11, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink }
});
