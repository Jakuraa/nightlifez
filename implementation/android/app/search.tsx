import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { NIGHTLIFEZ_TOKENS, type PulseEvent } from "@nightlifez/shared";
import { NativeEventCard } from "../src/components/NativeDiscovery";
import { useNativeSession } from "../src/lib/session";

export default function AndroidSearchScreen() {
  const { client, configError, selectedCity } = useNativeSession();
  const [query, setQuery] = useState("");
  const [events, setEvents] = useState<PulseEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (configError) {
      setError(configError);
      return;
    }
    const handle = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await client.getEvents({
          q: query.trim() || undefined,
          city: selectedCity
        });
        setEvents(res.events ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Search failed");
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => clearTimeout(handle);
  }, [client, query, selectedCity, configError]);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search live events, venues, or genres..."
        style={styles.input}
      />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {["Solstice", "Coimbatore", "Comedy", "Mumbai", "Goa"].map((term) => (
          <Pressable key={term} onPress={() => setQuery(term)} style={styles.chip}>
            <Text style={styles.chipText}>{term}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {loading ? <ActivityIndicator color={NIGHTLIFEZ_TOKENS.colors.primary} /> : null}
      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      {!loading && !error && events.length === 0 ? (
        <Text style={styles.emptyText}>No live events matched "{query}".</Text>
      ) : null}

      {events.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.heading}>Events ({events.length})</Text>
          {events.map((evt) => (
            <NativeEventCard key={evt.id} event={evt} />
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: NIGHTLIFEZ_TOKENS.colors.surfaceMuted },
  content: { padding: 16, gap: 14, paddingBottom: 32 },
  input: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14
  },
  chips: { gap: 8 },
  chip: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6
  },
  chipText: { fontSize: 12, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink },
  section: { gap: 10 },
  heading: { fontSize: 16, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  errorText: { fontSize: 12, fontWeight: "700", color: "#DC2626" },
  emptyText: { fontSize: 12, color: NIGHTLIFEZ_TOKENS.colors.inkMuted }
});
