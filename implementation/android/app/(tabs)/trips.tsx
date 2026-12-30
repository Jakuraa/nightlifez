import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { formatInr, NIGHTLIFEZ_TOKENS, type TripListing } from "@nightlifez/shared";
import { NativeTopBar } from "../../src/components/NativeDiscovery";
import { useNativeSession } from "../../src/lib/session";

export default function TripsTabScreen() {
  const { apiBaseUrl, configError, selectedCity, setSelectedCity } = useNativeSession();
  const [trips, setTrips] = useState<TripListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTrips = useCallback(async () => {
    if (configError || !apiBaseUrl) {
      setError(configError ?? "API base URL is not configured.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const qs = selectedCity && selectedCity !== "all" ? `?city=${encodeURIComponent(selectedCity)}` : "";
      const res = await fetch(`${apiBaseUrl}/api/trips${qs}`);
      if (!res.ok) {
        throw new Error(`Could not load trips (${res.status}).`);
      }
      const data = (await res.json()) as { trips?: TripListing[] };
      setTrips(data.trips ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load trips.");
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, configError, selectedCity]);

  useEffect(() => {
    void loadTrips();
  }, [loadTrips]);

  return (
    <View style={styles.root}>
      <NativeTopBar selectedCity={selectedCity} onSelectCity={(slug) => void setSelectedCity(slug)} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Curated Trips</Text>
        <Text style={styles.subtitle}>
          Group getaways, festival shuttles &amp; weekend escapes.
        </Text>

        {loading ? (
          <View style={styles.stateBox}>
            <ActivityIndicator color={NIGHTLIFEZ_TOKENS.colors.primary} />
            <Text style={styles.stateText}>Loading trips...</Text>
          </View>
        ) : error ? (
          <View style={styles.stateBox}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void loadTrips()} style={styles.retryBtn}>
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        ) : trips.length === 0 ? (
          <View style={styles.stateBox}>
            <Text style={styles.emptyTitle}>No trips departing from this city yet</Text>
            <Text style={styles.stateText}>Switch to All Cities to see upcoming getaways.</Text>
            {selectedCity !== "all" ? (
              <Pressable onPress={() => void setSelectedCity("all")} style={styles.retryBtn}>
                <Text style={styles.retryText}>Show All Cities</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <View style={styles.list}>
            {trips.map((trip) => (
              <View key={trip.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle}>{trip.title}</Text>
                  <Text style={styles.price}>{formatInr(trip.priceInr)}</Text>
                </View>
                <Text style={styles.meta}>
                  {trip.destination} · {trip.departureLabel}
                </Text>
                <Text style={styles.seats}>
                  {trip.remainingSeats > 0 ? `${trip.remainingSeats} seats left` : "Sold out"}
                  {trip.advanceInr > 0 ? ` · Advance ${formatInr(trip.advanceInr)}` : ""}
                </Text>
                <Text style={styles.desc} numberOfLines={3}>
                  {trip.summary}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    if (apiBaseUrl) {
                      void Linking.openURL(`${apiBaseUrl}/trips`);
                    }
                  }}
                  style={styles.ctaBtn}
                >
                  <Text style={styles.ctaText}>View Trip Details</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: NIGHTLIFEZ_TOKENS.colors.surface },
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  title: { fontSize: 22, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  subtitle: { fontSize: 13, color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  list: { gap: 12 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    backgroundColor: "#FFFFFF",
    padding: 16,
    gap: 6
  },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  price: { fontSize: 15, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.primary },
  meta: { fontSize: 12, fontWeight: "600", color: NIGHTLIFEZ_TOKENS.colors.ink },
  seats: { fontSize: 12, fontWeight: "600", color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  desc: { fontSize: 13, color: NIGHTLIFEZ_TOKENS.colors.inkMuted, lineHeight: 18 },
  ctaBtn: {
    marginTop: 4,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primary,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16
  },
  ctaText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  stateBox: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    backgroundColor: "#FFFFFF",
    padding: 20,
    alignItems: "center",
    gap: 8
  },
  emptyTitle: { fontSize: 15, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink, textAlign: "center" },
  stateText: { fontSize: 13, color: NIGHTLIFEZ_TOKENS.colors.inkMuted, textAlign: "center" },
  errorText: { fontSize: 13, fontWeight: "600", color: "#DC2626", textAlign: "center" },
  retryBtn: {
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primary,
    paddingHorizontal: 20,
    justifyContent: "center"
  },
  retryText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 }
});
