import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { formatInr, NIGHTLIFEZ_TOKENS, type MembershipPlan } from "@nightlifez/shared";
import { NativeTopBar } from "../../src/components/NativeDiscovery";
import { useNativeSession } from "../../src/lib/session";

export default function ExclusiveTabScreen() {
  const { apiBaseUrl, configError, selectedCity, setSelectedCity } = useNativeSession();
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPlans = useCallback(async () => {
    if (configError || !apiBaseUrl) {
      setError(configError ?? "API base URL is not configured.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiBaseUrl}/api/exclusive-access`);
      if (!res.ok) {
        throw new Error(`Could not load Exclusive Access plans (${res.status}).`);
      }
      const data = (await res.json()) as { plans?: MembershipPlan[] };
      setPlans(data.plans ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Exclusive Access plans.");
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, configError]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  return (
    <View style={styles.root}>
      <NativeTopBar selectedCity={selectedCity} onSelectCity={(slug) => void setSelectedCity(slug)} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Exclusive Access</Text>
        <Text style={styles.subtitle}>
          Member passes, curated drops &amp; private community perks.
        </Text>

        {loading ? (
          <View style={styles.stateBox}>
            <ActivityIndicator color={NIGHTLIFEZ_TOKENS.colors.primary} />
            <Text style={styles.stateText}>Loading plans...</Text>
          </View>
        ) : error ? (
          <View style={styles.stateBox}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void loadPlans()} style={styles.retryBtn}>
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        ) : plans.length === 0 ? (
          <View style={styles.stateBox}>
            <Text style={styles.emptyTitle}>No Exclusive Access plans right now</Text>
            <Text style={styles.stateText}>Check back soon for new member drops.</Text>
          </View>
        ) : (
          <View style={styles.list}>
            {plans.map((plan) => (
              <View key={plan.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle}>{plan.name}</Text>
                  <Text style={styles.price}>{formatInr(plan.priceInr)}</Text>
                </View>
                <Text style={styles.meta}>
                  {plan.durationDays} days{plan.organizationName ? ` · ${plan.organizationName}` : ""}
                </Text>
                <Text style={styles.desc} numberOfLines={3}>
                  {plan.description}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    if (apiBaseUrl) {
                      void Linking.openURL(`${apiBaseUrl}/exclusive-access/join/${encodeURIComponent(plan.id)}`);
                    }
                  }}
                  style={styles.ctaBtn}
                >
                  <Text style={styles.ctaText}>View Plan</Text>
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
    gap: 8
  },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  price: { fontSize: 15, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.primary },
  meta: { fontSize: 12, fontWeight: "600", color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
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
  emptyTitle: { fontSize: 15, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink },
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
