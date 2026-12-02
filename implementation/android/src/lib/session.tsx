import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  NIGHTLIFEZClient,
  type AuthSessionView,
  type BookingRecord,
  type OtpRequestResult,
  type OtpVerifyResult,
  type PlatformNotification,
  type UserAccount
} from "@nightlifez/shared";
import { resolveAndroidEnvironmentConfig } from "./config";

const TOKEN_KEY = "nlz_native_auth_token_v1";
const LOCAL_BOOKINGS_KEY = "nlz_native_local_bookings_v1";
const SAVED_SLUGS_KEY = "nlz_native_saved_slugs_v1";
const API_BASE_KEY = "nlz_native_api_base_v1";
const CITY_KEY = "nlz_native_city_slug_v1";

function getBuildEnvConfig() {
  const isDev = typeof __DEV__ !== "undefined" ? __DEV__ : process.env.NODE_ENV !== "production";
  const extraApiUrl =
    typeof Constants?.expoConfig?.extra?.apiUrl === "string"
      ? Constants.expoConfig.extra.apiUrl
      : undefined;
  return resolveAndroidEnvironmentConfig({
    expoPublicApiUrl: process.env.EXPO_PUBLIC_API_URL,
    extraApiUrl,
    isDev,
    enableQaTools: process.env.EXPO_PUBLIC_ENABLE_QA_TOOLS
  });
}

interface NativeSessionContextValue {
  client: NIGHTLIFEZClient;
  apiBaseUrl: string;
  configError: string | null;
  qaToolsEnabled: boolean;
  setApiBaseUrl: (url: string) => Promise<void>;
  selectedCity: string;
  setSelectedCity: (slug: string) => Promise<void>;
  session: AuthSessionView;
  localBookings: BookingRecord[];
  savedEventSlugs: string[];
  notifications: PlatformNotification[];
  requestOtp: (phone: string, countryCode?: string) => Promise<OtpRequestResult>;
  resendOtp: (challengeId: string) => Promise<OtpRequestResult>;
  verifyOtp: (challengeId: string, code: string) => Promise<OtpVerifyResult>;
  updateProfile: (input: {
    fullName?: string;
    email?: string | null;
    preferredCitySlug?: string;
    favoriteCategories?: string[];
  }) => Promise<UserAccount>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, fullName: string) => Promise<void>;
  signOut: () => Promise<void>;
  toggleSavedEvent: (slug: string) => Promise<void>;
  recordBooking: (booking: BookingRecord) => Promise<void>;
  cancelRemoteBooking: (id: string) => Promise<BookingRecord>;
}

const NativeSessionContext = createContext<NativeSessionContextValue | null>(null);

export function NativeSessionProvider({ children }: { children: ReactNode }) {
  const envConfig = useMemo(() => getBuildEnvConfig(), []);
  const [apiBaseUrl, setApiBaseState] = useState(envConfig.apiBaseUrl);
  const [selectedCity, setSelectedCityState] = useState("all");
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [session, setSession] = useState<AuthSessionView>({
    user: null,
    assignments: [],
    roles: []
  });
  const [localBookings, setLocalBookings] = useState<BookingRecord[]>([]);
  const [savedEventSlugs, setSavedEventSlugs] = useState<string[]>([]);
  const [notifications, setNotifications] = useState<PlatformNotification[]>([]);

  const client = useMemo(() => {
    const c = new NIGHTLIFEZClient(apiBaseUrl);
    c.setAuthToken(authToken);
    return c;
  }, [apiBaseUrl, authToken]);

  useEffect(() => {
    (async () => {
      try {
        const [storedUrl, storedToken, storedBookings, storedSaved, storedCity] = await Promise.all([
          AsyncStorage.getItem(API_BASE_KEY),
          AsyncStorage.getItem(TOKEN_KEY),
          AsyncStorage.getItem(LOCAL_BOOKINGS_KEY),
          AsyncStorage.getItem(SAVED_SLUGS_KEY),
          AsyncStorage.getItem(CITY_KEY)
        ]);
        const effectiveBaseUrl =
          envConfig.qaToolsEnabled && storedUrl ? storedUrl : envConfig.apiBaseUrl;
        if (envConfig.qaToolsEnabled && storedUrl) {
          setApiBaseState(storedUrl);
        }
        if (storedCity) setSelectedCityState(storedCity);
        if (storedBookings) setLocalBookings(JSON.parse(storedBookings) as BookingRecord[]);
        if (storedSaved) setSavedEventSlugs(JSON.parse(storedSaved) as string[]);
        if (storedToken && effectiveBaseUrl) {
          setAuthToken(storedToken);
          const tempClient = new NIGHTLIFEZClient(effectiveBaseUrl);
          tempClient.setAuthToken(storedToken);
          const me = await tempClient.getSession();
          setSession(me);
          const notifs = await tempClient.getNotifications().catch(() => ({ notifications: [] }));
          setNotifications(notifs.notifications);
        }
      } catch {
        // Session restoration failed; user remains signed out
      }
    })();
  }, [envConfig.apiBaseUrl, envConfig.qaToolsEnabled]);

  function assertApiConfigured() {
    if (envConfig.configError || !apiBaseUrl) {
      throw new Error(envConfig.configError ?? "API base URL is not configured.");
    }
  }

  async function setApiBaseUrl(url: string) {
    if (!envConfig.qaToolsEnabled) {
      throw new Error("API endpoint overrides are disabled in release builds.");
    }
    const clean = url.trim().replace(/\/+$/, "") || envConfig.apiBaseUrl;
    setApiBaseState(clean);
    await AsyncStorage.setItem(API_BASE_KEY, clean);
  }

  async function setSelectedCity(slug: string) {
    const clean = slug.trim() || "all";
    setSelectedCityState(clean);
    await AsyncStorage.setItem(CITY_KEY, clean);
  }

  async function requestOtp(phone: string, countryCode: string = "+91"): Promise<OtpRequestResult> {
    assertApiConfigured();
    return client.requestOtp({ phone, countryCode, purpose: "LOGIN" });
  }

  async function resendOtp(challengeId: string): Promise<OtpRequestResult> {
    assertApiConfigured();
    return client.resendOtp(challengeId);
  }

  async function verifyOtp(challengeId: string, code: string): Promise<OtpVerifyResult> {
    assertApiConfigured();
    const res = await client.verifyOtp({ challengeId, code });
    setAuthToken(res.token);
    client.setAuthToken(res.token);
    await AsyncStorage.setItem(TOKEN_KEY, res.token);
    setSession({
      user: res.user,
      assignments: res.assignments,
      roles: res.roles,
      workspaces: res.workspaces,
      defaultWorkspacePath: res.defaultWorkspacePath
    });
    const notifs = await client.getNotifications().catch(() => ({ notifications: [] }));
    setNotifications(notifs.notifications);
    return res;
  }

  async function updateProfile(input: {
    fullName?: string;
    email?: string | null;
    preferredCitySlug?: string;
    favoriteCategories?: string[];
  }): Promise<UserAccount> {
    assertApiConfigured();
    const res = await client.updateProfile(input);
    setSession((prev) => ({ ...prev, user: res.user }));
    return res.user;
  }

  async function signIn(email: string, password: string) {
    assertApiConfigured();
    const res = await client.signIn(email, password);
    setAuthToken(res.token);
    client.setAuthToken(res.token);
    await AsyncStorage.setItem(TOKEN_KEY, res.token);
    setSession({
      user: res.user,
      assignments: res.assignments,
      roles: res.roles,
      workspaces: res.workspaces,
      defaultWorkspacePath: res.defaultWorkspacePath
    });
    const notifs = await client.getNotifications().catch(() => ({ notifications: [] }));
    setNotifications(notifs.notifications);
  }

  async function signUp(email: string, password: string, fullName: string) {
    assertApiConfigured();
    const res = await client.signUp({ email, password, fullName });
    setAuthToken(res.token);
    client.setAuthToken(res.token);
    await AsyncStorage.setItem(TOKEN_KEY, res.token);
    setSession({ user: res.user, assignments: res.assignments, roles: res.roles });
  }

  async function signOut() {
    try {
      if (apiBaseUrl) await client.signOut();
    } catch {
      // Ignore network error during signout
    }
    setAuthToken(null);
    client.setAuthToken(null);
    await AsyncStorage.removeItem(TOKEN_KEY);
    setSession({ user: null, assignments: [], roles: [] });
    setNotifications([]);
  }

  async function toggleSavedEvent(slug: string) {
    const exists = savedEventSlugs.includes(slug);
    const next = exists ? savedEventSlugs.filter((s) => s !== slug) : [slug, ...savedEventSlugs];
    setSavedEventSlugs(next);
    await AsyncStorage.setItem(SAVED_SLUGS_KEY, JSON.stringify(next));
  }

  async function recordBooking(booking: BookingRecord) {
    const next = [booking, ...localBookings.filter((b) => b.id !== booking.id)];
    setLocalBookings(next);
    await AsyncStorage.setItem(LOCAL_BOOKINGS_KEY, JSON.stringify(next));
  }

  async function cancelRemoteBooking(id: string): Promise<BookingRecord> {
    assertApiConfigured();
    const res = await client.cancelBooking(id);
    const next = localBookings.map((b) => (b.id === id ? res.booking : b));
    setLocalBookings(next);
    await AsyncStorage.setItem(LOCAL_BOOKINGS_KEY, JSON.stringify(next));
    return res.booking;
  }

  return (
    <NativeSessionContext.Provider
      value={{
        client,
        apiBaseUrl,
        configError: envConfig.configError,
        qaToolsEnabled: envConfig.qaToolsEnabled,
        setApiBaseUrl,
        selectedCity,
        setSelectedCity,
        session,
        localBookings,
        savedEventSlugs,
        notifications,
        requestOtp,
        resendOtp,
        verifyOtp,
        updateProfile,
        signIn,
        signUp,
        signOut,
        toggleSavedEvent,
        recordBooking,
        cancelRemoteBooking
      }}
    >
      {children}
    </NativeSessionContext.Provider>
  );
}

export function useNativeSession() {
  const ctx = useContext(NativeSessionContext);
  if (!ctx) {
    throw new Error("useNativeSession must be used within NativeSessionProvider");
  }
  return ctx;
}
