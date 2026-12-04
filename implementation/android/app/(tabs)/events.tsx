import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { NIGHTLIFEZ_TOKENS, type EventQueryInput, type PulseEvent } from "@nightlifez/shared";
import { NativeEventCard, NativeTopBar } from "../../src/components/NativeDiscovery";
import { useNativeSession } from "../../src/lib/session";

export default function EventsTabScreen() {
  const params = useLocalSearchParams<{ category?: string }>();
  const { client, configError, selectedCity, setSelectedCity } = useNativeSession();
  const [category, setCategory] = useState<string>(params.category || "all");
  const [sortBy, setSortBy] = useState<"featured" | "price_asc">("featured");
  const [events, setEvents] = useState<PulseEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEvents = useCallback(async () => {
    if (configError) {
      setError(configError);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await client.getEvents({
        city: selectedCity,
        category: category as EventQueryInput["category"],
        sort: sortBy
      });
      setEvents(res.events ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load events");
    } finally {
      setLoading(false);
    }
  }, [client, selectedCity, category, sortBy, configError]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  return (
    <View style={styles.root}>
      <NativeTopBar selectedCity={selectedCity} onSelectCity={(slug) => void setSelectedCity(slug)} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Live Events</Text>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {["all", "concerts", "festivals", "comedy", "music", "parties"].map((c) => (
            <Pressable
              key={c}
              onPress={() => setCategory(c)}
              style={[styles.chip, category === c && styles.chipActive]}
            >
              <Text style={[styles.chipText, category === c && styles.chipTextActive]}>
                {c === "all" ? "All Events" : c.charAt(0).toUpperCase() + c.slice(1)}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.sortRow}>
          <Pressable
            onPress={() => setSortBy("featured")}
            style={[styles.sortPill, sortBy === "featured" && styles.sortPillActive]}
          >
            <Text style={styles.sortText}>Relevance</Text>
          </Pressable>
          <Pressable
            onPress={() => setSortBy("price_asc")}
            style={[styles.sortPill, sortBy === "price_asc" && styles.sortPillActive]}
          >
            <Text style={styles.sortText}>Price: Low to High</Text>
          </Pressable>
        </View>

        {loading ? <ActivityIndicator color={NIGHTLIFEZ_TOKENS.colors.primary} /> : null}
        {error ? (
          <View style={styles.stateBox}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void loadEvents()}>
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        ) : null}

        {!loading && !error && events.length === 0 ? (
          <View style={styles.stateBox}>
            <Text style={styles.emptyText}>No live events matched this filter.</Text>
          </View>
        ) : null}

        <View style={styles.list}>
          {events.map((evt) => (
            <NativeEventCard key={evt.id} event={evt} />
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: NIGHTLIFEZ_TOKENS.colors.surfaceMuted },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  title: { fontSize: 22, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  chips: { gap: 8 },
  chip: {
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7
  },
  chipActive: {
    borderColor: NIGHTLIFEZ_TOKENS.colors.primary,
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primary
  },
  chipText: { fontSize: 12, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink },
  chipTextActive: { color: "#FFFFFF" },
  sortRow: { flexDirection: "row", gap: 8 },
  sortPill: {
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6
  },
  sortPillActive: {
    borderColor: NIGHTLIFEZ_TOKENS.colors.primary,
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primarySoft
  },
  sortText: { fontSize: 11, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink },
  stateBox: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 16,
    alignItems: "center",
    gap: 6
  },
  errorText: { fontSize: 12, fontWeight: "700", color: "#DC2626" },
  retryText: { fontSize: 12, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.primary },
  emptyText: { fontSize: 12, color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  list: { gap: 12 }
});
