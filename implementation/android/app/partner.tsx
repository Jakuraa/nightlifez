import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { formatInr, hasPermission, isPlatformRole, NIGHTLIFEZ_TOKENS } from "@nightlifez/shared";
import { useNativeSession } from "../src/lib/session";

export default function AndroidPartnerWorkspaceScreen() {
  const router = useRouter();
  const { client, session, configError } = useNativeSession();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orgData, setOrgData] = useState<Awaited<ReturnType<typeof client.getOrganiserOverview>> | null>(null);
  const [venueData, setVenueData] = useState<Awaited<ReturnType<typeof client.getVenuePortal>> | null>(null);
  const [promoterData, setPromoterData] = useState<Awaited<ReturnType<typeof client.getPromoterPortal>> | null>(null);

  const canOrganiser = hasPermission(session.assignments, "org:read");
  const canVenue = hasPermission(session.assignments, "venue:read");
  const canPromoter = hasPermission(session.assignments, "promoter:portal:read");
  const hasPlatformRole = session.roles.some((r) => isPlatformRole(r));

  async function loadWorkspaces() {
    if (!session.user) return;
    if (configError) {
      setError(configError);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [orgRes, venueRes, promoRes] = await Promise.all([
        canOrganiser ? client.getOrganiserOverview().catch(() => null) : Promise.resolve(null),
        canVenue ? client.getVenuePortal().catch(() => null) : Promise.resolve(null),
        canPromoter ? client.getPromoterPortal().catch(() => null) : Promise.resolve(null)
      ]);
      setOrgData(orgRes);
      setVenueData(venueRes);
      setPromoterData(promoRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load partner workspace");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadWorkspaces();
  }, [session.user?.id, canOrganiser, canVenue, canPromoter]);

  if (!session.user) {
    return (
      <View style={styles.centerCard}>
        <Text style={styles.title}>Partner Sign-In Required</Text>
        <Text style={styles.meta}>
          Sign in with your Organizer, Organizer Admin, Event Manager, Venue Manager, or Promoter account.
        </Text>
        <Pressable onPress={() => router.push("/account")} style={styles.primaryBtn}>
          <Text style={styles.primaryBtnText}>Go to Account Sign-In</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Partner &amp; Operations Hub</Text>
      <Text style={styles.meta}>Active Roles: {session.roles.join(" · ")}</Text>

      {hasPlatformRole ? (
        <View style={styles.webOnlyBanner}>
          <Text style={styles.webOnlyTitle}>Super Admin &amp; Platform Governance is Web-Only</Text>
          <Text style={styles.meta}>
            Platform role assignments, feature flags, refunds, and financial settlements are operated on admin.nightlifez.com.
          </Text>
        </View>
      ) : null}

      {loading ? <ActivityIndicator color={NIGHTLIFEZ_TOKENS.colors.primary} /> : null}
      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      {orgData ? (
        <View style={styles.card}>
          <Text style={styles.badge}>ORGANIZER &amp; EVENT OPERATIONS</Text>
          <Text style={styles.sectionTitle}>
            Organizations ({orgData.organizations.length}) · Events ({orgData.events.length})
          </Text>
          {orgData.organizations.map((o) => (
            <View key={o.id} style={styles.rowBox}>
              <Text style={styles.rowTitle}>{o.name}</Text>
              <Text style={styles.meta}>
                {o.citySlug} · {o.approvalStatus}
              </Text>
            </View>
          ))}
          <Text style={styles.subLabel}>Recent Bookings ({orgData.bookings.length})</Text>
          {orgData.bookings.slice(0, 5).map((b) => (
            <View key={b.id} style={styles.rowBox}>
              <Text style={styles.rowTitle}>
                {b.referenceCode} · {b.eventTitle}
              </Text>
              <Text style={styles.meta}>
                {formatInr(b.totalInr)} · {b.status}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {venueData ? (
        <View style={styles.card}>
          <Text style={styles.badge}>VENUE MANAGER PORTAL</Text>
          <Text style={styles.sectionTitle}>Assigned Venues ({venueData.venues.length})</Text>
          {venueData.venues.map((v) => (
            <Pressable
              key={v.slug}
              onPress={() => router.push(`/venues/${v.slug}`)}
              style={styles.rowBox}
            >
              <Text style={styles.rowTitle}>{v.name}</Text>
              <Text style={styles.meta}>{v.openStatusLabel}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {promoterData ? (
        <View style={styles.card}>
          <Text style={styles.badge}>PROMOTER PARTNER PORTAL (PII-PROTECTED)</Text>
          <Text style={styles.sectionTitle}>
            Referral Profiles ({promoterData.promoters.length}) · Links ({promoterData.links.length})
          </Text>
          {promoterData.promoters.map((p) => (
            <View key={p.id} style={styles.rowBox}>
              <Text style={styles.rowTitle}>
                {p.name} · Code: {p.referralCode}
              </Text>
              <Text style={styles.meta}>
                Available Commission: {formatInr(p.availableCommissionInr ?? 0)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {!loading && !orgData && !venueData && !promoterData ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>No Partner Workspace Assigned</Text>
          <Text style={styles.meta}>
            This account currently holds attendee or gate-staff access. Use Discover Events or Staff Scanner.
          </Text>
        </View>
      ) : null}

      <Pressable onPress={() => void loadWorkspaces()} style={styles.secondaryBtn}>
        <Text style={styles.secondaryBtnText}>Refresh Live Data</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: NIGHTLIFEZ_TOKENS.colors.surfaceMuted },
  content: { padding: 16, gap: 14, paddingBottom: 36 },
  centerCard: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24, gap: 12 },
  title: { fontSize: 20, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  meta: { fontSize: 12, color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    gap: 10
  },
  badge: { fontSize: 10, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.primary },
  sectionTitle: { fontSize: 16, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  subLabel: { fontSize: 12, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink, marginTop: 4 },
  rowBox: {
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.surfaceMuted,
    borderRadius: 10,
    padding: 10,
    gap: 2
  },
  rowTitle: { fontSize: 13, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink },
  webOnlyBanner: {
    backgroundColor: "#EEF2FF",
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.primary,
    gap: 4
  },
  webOnlyTitle: { fontSize: 13, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.primary },
  primaryBtn: {
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primary,
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 12
  },
  primaryBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center"
  },
  secondaryBtnText: { fontSize: 13, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink },
  errorText: { fontSize: 12, fontWeight: "700", color: "#DC2626" }
});
