import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  findLocationBySlug,
  formatInr,
  getMinTierPrice,
  NIGHTLIFEZ_TOKENS,
  type City,
  type LocationDirectoryResponse,
  type PulseEvent
} from "@nightlifez/shared";
import { useNativeSession } from "../lib/session";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

interface NativeTopBarProps {
  selectedCity: string;
  onSelectCity: (slug: string) => void;
}

export function NativeTopBar({ selectedCity, onSelectCity }: NativeTopBarProps) {
  const router = useRouter();
  const { client, configError } = useNativeSession();
  const [cityModalOpen, setCityModalOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeLetter, setActiveLetter] = useState("");
  const [directory, setDirectory] = useState<LocationDirectoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cityObj =
    directory?.items.find((c) => c.slug === selectedCity) ??
    directory?.popular.find((c) => c.slug === selectedCity) ??
    findLocationBySlug(selectedCity);
  const parentCity = cityObj?.parentSlug ? findLocationBySlug(cityObj.parentSlug) : null;
  const cityLabel = selectedCity === "all" ? "All Cities" : cityObj?.name ?? selectedCity;
  const locality =
    selectedCity === "all"
      ? "India · Pan-city"
      : parentCity
      ? `${parentCity.name} · ${cityObj?.state ?? ""}`
      : cityObj?.locality ?? cityObj?.state ?? "";

  async function loadLocations(q: string, letter: string) {
    if (configError) {
      setError(configError);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await client.getLocations({
        q: q.trim() || undefined,
        letter: letter || undefined,
        country: "IN",
        limit: 90
      });
      setDirectory(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load India location directory");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!cityModalOpen) return;
    const handle = setTimeout(() => {
      void loadLocations(search, activeLetter);
    }, search.trim() ? 180 : 0);
    return () => clearTimeout(handle);
  }, [cityModalOpen, search, activeLetter]);

  function selectItem(item: City | null) {
    onSelectCity(item ? item.slug : "all");
    setCityModalOpen(false);
  }

  return (
    <SafeAreaView edges={["top"]} style={styles.safeTop}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Select city"
          onPress={() => setCityModalOpen(true)}
          style={styles.cityTrigger}
        >
          <View style={styles.brandDot}>
            <Text style={styles.brandDotText}>N</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.cityTitle} numberOfLines={1}>
              {cityLabel} ▾
            </Text>
            <Text style={styles.citySub} numberOfLines={1}>
              {locality}
            </Text>
          </View>
        </Pressable>

        <View style={styles.topActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search"
            onPress={() => router.push("/search")}
            style={styles.iconPill}
          >
            <Text style={styles.iconPillText}>Search</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tickets Wallet"
            onPress={() => router.push("/bookings")}
            style={styles.iconPill}
          >
            <Text style={styles.iconPillText}>Tickets</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Account"
            onPress={() => router.push("/account")}
            style={styles.avatarBtn}
          >
            <Text style={styles.avatarText}>U</Text>
          </Pressable>
        </View>
      </View>

      <Modal
        visible={cityModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setCityModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select Location</Text>
              <Pressable onPress={() => setCityModalOpen(false)}>
                <Text style={styles.modalClose}>Close</Text>
              </Pressable>
            </View>

            <TextInput
              value={search}
              onChangeText={(txt) => {
                setSearch(txt);
                if (txt.trim()) setActiveLetter("");
              }}
              placeholder="Search city, town or locality across India"
              style={styles.searchInput}
            />

            <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: 8, paddingBottom: 16 }}>
              <Text style={styles.groupHeading}>Popular Cities</Text>
              <Pressable
                onPress={() => selectItem(null)}
                style={[styles.cityOption, selectedCity === "all" && styles.cityOptionActive]}
              >
                <Text style={styles.cityOptionTitle}>All Cities</Text>
                <Text style={styles.cityOptionSub}>Pan-India Discovery</Text>
              </Pressable>

              <View style={styles.popularGrid}>
                {(directory?.popular ?? []).slice(0, 14).map((c) => (
                  <Pressable
                    key={c.slug}
                    onPress={() => selectItem(c)}
                    style={[styles.popularTile, selectedCity === c.slug && styles.cityOptionActive]}
                  >
                    <Text style={styles.cityOptionTitle} numberOfLines={1}>
                      {c.name}
                    </Text>
                    <Text style={styles.cityOptionSub} numberOfLines={1}>
                      {c.locality ?? c.state}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.groupHeading}>
                All Cities &amp; Localities ({directory?.totalCount ?? 0})
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.azRow}>
                <Pressable
                  onPress={() => setActiveLetter("")}
                  style={[styles.azChip, activeLetter === "" && styles.azChipActive]}
                >
                  <Text style={[styles.azText, activeLetter === "" && styles.azTextActive]}>All</Text>
                </Pressable>
                {ALPHABET.map((ltr) => (
                  <Pressable
                    key={ltr}
                    onPress={() => setActiveLetter(activeLetter === ltr ? "" : ltr)}
                    style={[styles.azChip, activeLetter === ltr && styles.azChipActive]}
                  >
                    <Text style={[styles.azText, activeLetter === ltr && styles.azTextActive]}>{ltr}</Text>
                  </Pressable>
                ))}
              </ScrollView>

              {loading ? <ActivityIndicator color={NIGHTLIFEZ_TOKENS.colors.primary} /> : null}
              {error ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{error}</Text>
                  <Pressable onPress={() => void loadLocations(search, activeLetter)}>
                    <Text style={styles.modalClose}>Retry</Text>
                  </Pressable>
                </View>
              ) : null}

              {!loading && !error && (directory?.items.length ?? 0) === 0 ? (
                <Text style={styles.cityOptionSub}>No matching locations found.</Text>
              ) : null}

              {(directory?.items ?? []).map((c) => {
                const p = c.parentSlug ? findLocationBySlug(c.parentSlug) : null;
                const sub = p
                  ? `${p.name} · ${c.state}`
                  : c.district && c.district !== c.name
                  ? `${c.district}, ${c.state}`
                  : c.state;
                return (
                  <Pressable
                    key={c.slug}
                    onPress={() => selectItem(c)}
                    style={[styles.cityOption, selectedCity === c.slug && styles.cityOptionActive]}
                  >
                    <Text style={styles.cityOptionTitle}>{c.name}</Text>
                    <Text style={styles.cityOptionSub}>{sub}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

export function NativeEventCard({
  event,
  width
}: {
  event: PulseEvent;
  width?: number;
}) {
  const router = useRouter();
  const minPrice = getMinTierPrice(event.tiers);
  const topOffer = event.offers[0];

  return (
    <Pressable
      onPress={() => router.push(`/events/${event.slug}`)}
      style={[styles.eventCard, width ? { width } : undefined]}
    >
      <View style={[styles.posterArea, { backgroundColor: event.accentColor }]}>
        <View style={styles.posterTopRow}>
          <View style={styles.badgeDark}>
            <Text style={styles.badgeText}>{event.category.toUpperCase()}</Text>
          </View>
          <View style={styles.badgePrimary}>
            <Text style={styles.badgeText}>{event.activePhase.replace("_", " ")}</Text>
          </View>
        </View>
        <View style={styles.posterDecorCircle} />
        <Text style={styles.posterHeadline} numberOfLines={2}>
          {event.title}
        </Text>
      </View>

      <View style={styles.cardBody}>
        <Text style={styles.cardDate}>{event.dateLabel}</Text>
        <Text style={styles.cardTitle} numberOfLines={2}>
          {event.title}
        </Text>
        <Text style={styles.cardVenue} numberOfLines={1}>
          {event.venueName}
        </Text>
        {topOffer ? (
          <View style={styles.offerChip}>
            <Text style={styles.offerChipText} numberOfLines={1}>
              {topOffer.title} · {topOffer.code}
            </Text>
          </View>
        ) : null}
        <View style={styles.cardFooter}>
          <Text style={styles.priceText}>{formatInr(minPrice)} onwards</Text>
          <Text style={styles.bookLink}>Book →</Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeTop: {
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: NIGHTLIFEZ_TOKENS.colors.border
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10
  },
  cityTrigger: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  brandDot: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primary,
    alignItems: "center",
    justifyContent: "center"
  },
  brandDotText: { color: "#FFFFFF", fontWeight: "800", fontSize: 15 },
  cityTitle: { fontSize: 14, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  citySub: { fontSize: 11, color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  topActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconPill: {
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.surfaceMuted,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6
  },
  iconPillText: { fontSize: 11, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink },
  avatarBtn: {
    width: 30,
    height: 30,
    borderRadius: 999,
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primarySoft,
    alignItems: "center",
    justifyContent: "center"
  },
  avatarText: { fontSize: 12, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.primary },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.45)" },
  modalSheet: {
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    gap: 10
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center"
  },
  modalTitle: { fontSize: 17, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  modalClose: { fontSize: 13, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.primary },
  searchInput: {
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.surfaceMuted,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13
  },
  groupHeading: {
    fontSize: 11,
    fontWeight: "800",
    color: NIGHTLIFEZ_TOKENS.colors.inkMuted,
    textTransform: "uppercase",
    marginTop: 4
  },
  popularGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  popularTile: {
    width: "48%",
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border
  },
  azRow: { gap: 6, paddingVertical: 4 },
  azChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.surfaceMuted
  },
  azChipActive: { backgroundColor: NIGHTLIFEZ_TOKENS.colors.primary },
  azText: { fontSize: 11, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink },
  azTextActive: { color: "#FFFFFF" },
  cityOption: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border
  },
  cityOptionActive: {
    borderColor: NIGHTLIFEZ_TOKENS.colors.primary,
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primarySoft
  },
  cityOptionTitle: { fontSize: 14, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.ink },
  cityOptionSub: { fontSize: 11, color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  errorBox: { padding: 10, borderRadius: 10, backgroundColor: "#FEF2F2", gap: 4 },
  errorText: { fontSize: 12, fontWeight: "700", color: "#DC2626" },
  eventCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: NIGHTLIFEZ_TOKENS.colors.border,
    overflow: "hidden"
  },
  posterArea: {
    height: 128,
    padding: 14,
    justifyContent: "space-between",
    overflow: "hidden"
  },
  posterTopRow: { flexDirection: "row", justifyContent: "space-between" },
  badgeDark: {
    backgroundColor: "rgba(0,0,0,0.4)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999
  },
  badgePrimary: {
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primary,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999
  },
  badgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "800" },
  posterDecorCircle: {
    position: "absolute",
    right: -18,
    bottom: -24,
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: "rgba(255,255,255,0.14)"
  },
  posterHeadline: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  cardBody: { padding: 14, gap: 4 },
  cardDate: { fontSize: 11, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.primary },
  cardTitle: { fontSize: 16, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  cardVenue: { fontSize: 12, color: NIGHTLIFEZ_TOKENS.colors.inkMuted },
  offerChip: {
    alignSelf: "flex-start",
    backgroundColor: NIGHTLIFEZ_TOKENS.colors.primarySoft,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginTop: 2
  },
  offerChipText: { fontSize: 11, fontWeight: "700", color: NIGHTLIFEZ_TOKENS.colors.primary },
  cardFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 6,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: NIGHTLIFEZ_TOKENS.colors.border
  },
  priceText: { fontSize: 14, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.ink },
  bookLink: { fontSize: 12, fontWeight: "800", color: NIGHTLIFEZ_TOKENS.colors.primary }
});
