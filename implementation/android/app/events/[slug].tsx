import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { formatInr, getMinTierPrice, NIGHTLIFEZ_TOKENS, type PulseEvent } from "@nightlifez/shared";
import { useNativeSession } from "../../src/lib/session";

export default function EventDetailScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const { client, configError, savedEventSlugs, toggleSavedEvent } = useNativeSession();
  const [event, setEvent] = useState<PulseEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadDetail() {
    if (!slug) return;
    if (configError) {
      setError(configError);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await client.getEventBySlug(slug);
      setEvent(res.event);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load event details");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDetail();
  }, [slug, client, configError]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={NIGHTLIFEZ_TOKENS.colors.primary} />
        <Text style={styles.metaDark}>Loading event details...</Text>
      </View>
    );
  }

  if (error || !event) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>{error ?? "Event not found."}</Text>
        <Pressable onPress={() => void loadDetail()} style={styles.bookButton}>
          <Text style={styles.bookButtonText}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  const minPrice = getMinTierPrice(event.tiers);
  const isSaved = savedEventSlugs.includes(event.slug);

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={[styles.hero, { backgroundColor: event.accentColor }]}>
          <Text style={styles.phaseBadge}>{event.activePhase.replace("_", " ")}</Text>
          <Text style={styles.title}>{event.title}</Text>
          <Text style={styles.meta}>{event.dateLabel}</Text>
          <Text style={styles.meta}>{event.venueName}</Text>
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
            <Pressable
              onPress={() => router.push(`/venues/${event.venueSlug}`)}
              style={{ borderWidth: 1, borderColor: "rgba(255,255,255,0.4)", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 }}
            >
              <Text style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "700" }}>Venue Guide →</Text>
            </Pressable>
            <Pressable
              onPress={() => void toggleSavedEvent(event.slug)}
              style={{ backgroundColor: isSaved ? "#111319" : "rgba(255,255,255,0.18)", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 }}
            >
              <Text style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "700" }}>{isSaved ? "Saved ✓" : "Save Event"}</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>About</Text>
          <Text style={styles.body}>{event.summary}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Sales Timeline</Text>
          {event.salesTimeline.map((step) => (
            <View key={step.label} style={styles.timelineRow}>
              <Text style={styles.timelineLabel}>{step.label}</Text>
              <Text style={styles.timelineState}>{step.state.toUpperCase()}</Text>
            </View>
          ))}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Offers</Text>
          {event.offers.map((offer) => (
            <View key={offer.id} style={styles.offerCard}>
              <Text style={styles.offerTitle}>
                {offer.title} ({offer.code})
              </Text>
              <Text style={styles.offerDesc}>{offer.description}</Text>
            </View>
          ))}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Facilities & Policies</Text>
          {event.facilities.map((fac) => (
            <Text key={fac} style={styles.bullet}>
              • {fac}
            </Text>
          ))}
          {event.policies.map((pol) => (
            <Text key={pol} style={styles.bullet}>
              • {pol}
            </Text>
          ))}
        </View>
      </ScrollView>

      <View style={styles.stickyBar}>
        <View>
          <Text style={styles.stickyPrice}>{formatInr(minPrice)} onwards</Text>
          <Text style={styles.stickyOffers}>{event.offers.length} offers available</Text>
        </View>
        <Pressable
          onPress={() => router.push(`/events/${event.slug}/book`)}
          style={styles.bookButton}
        >
          <Text style={styles.bookButtonText}>Book tickets</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24, gap: 10 },
  metaDark: { fontSize: 13, color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  errorText: { fontSize: 13, fontWeight: "700", color: "#DC2626", textAlign: "center" },
  container: { flex: 1, backgroundColor: NIGHTLIFEZ_TOKENS.colors.surfaceMuted },
  scroll: { paddingBottom: 90 },
  hero: { padding: 20, gap: 6 },
  phaseBadge: { color: "#E0E7FF", fontSize: 11, fontWeight: "700" },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "800" },
  meta: { color: "#F3F4F6", fontSize: 13 },
  section: {
    marginHorizontal: 16,
    marginTop: 14,
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    gap: 8
  },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink },
  body: { fontSize: 13, color: NIGHTLIFEZ_TOKENS.colors.inkMuted, lineHeight: 19 },
  timelineRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
  timelineLabel: { fontSize: 13, fontWeight: "600", color: NIGHTLIFEZ_TOKENS.colors.ink },
  timelineState: { fontSize: 11, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.primary },
  offerCard: {
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primarySoft,
    borderRadius: 10,
    padding: 10
  },
  offerTitle: { fontSize: 13, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.primary },
  offerDesc: { fontSize: 12, color: NIGHTLIFEZ_TOKENS.colors.inkMuted, marginTop: 2 },
  bullet: { fontSize: 13, color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  stickyBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderTopWidth: 1,
    borderTopColor: NIGHTLIFEZ_TOKENS.colors.border,
    paddingHorizontal: 16,
    paddingVertical: 12
  },
  stickyPrice: { fontSize: 17, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  stickyOffers: { fontSize: 11, color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  bookButton: {
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.ink,
    borderRadius: 999,
    paddingHorizontal: 20,
    paddingVertical: 11
  },
  bookButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" }
});
