export interface AndroidEnvironmentConfig {
  apiBaseUrl: string;
  isReleaseBuild: boolean;
  qaToolsEnabled: boolean;
  configError: string | null;
}

const PREVIEW_OR_DEV_HOSTS = new Set(["localhost", "127.0.0.1", "10.0.2.2"]);

export function isDisallowedReleaseApiUrl(urlStr: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return "EXPO_PUBLIC_API_URL is not a valid URL.";
  }

  if (parsed.protocol !== "https:") {
    return "Release builds require an HTTPS EXPO_PUBLIC_API_URL.";
  }

  const host = parsed.hostname.toLowerCase();
  if (PREVIEW_OR_DEV_HOSTS.has(host) || host.endsWith(".localhost")) {
    return "Release builds cannot target localhost or emulator loopback hosts.";
  }

  if (host.includes("-git-") && host.endsWith(".vercel.app")) {
    return "Release builds cannot point to a Vercel git preview deployment URL.";
  }

  return null;
}

export function resolveAndroidEnvironmentConfig(params: {
  expoPublicApiUrl?: string;
  extraApiUrl?: string;
  isDev: boolean;
  enableQaTools?: string;
}): AndroidEnvironmentConfig {
  const raw = (params.expoPublicApiUrl || params.extraApiUrl || "").trim().replace(/\/+$/, "");

  if (!params.isDev) {
    if (!raw) {
      return {
        apiBaseUrl: "",
        isReleaseBuild: true,
        qaToolsEnabled: false,
        configError: "Release build misconfigured: EXPO_PUBLIC_API_URL must be explicitly set."
      };
    }
    const invalidReason = isDisallowedReleaseApiUrl(raw);
    if (invalidReason) {
      return {
        apiBaseUrl: "",
        isReleaseBuild: true,
        qaToolsEnabled: false,
        configError: `Release build blocked: ${invalidReason}`
      };
    }
    return {
      apiBaseUrl: raw,
      isReleaseBuild: true,
      qaToolsEnabled: false,
      configError: null
    };
  }

  // Development / local QA mode
  const devUrl = raw || "http://10.0.2.2:3000";
  return {
    apiBaseUrl: devUrl,
    isReleaseBuild: false,
    qaToolsEnabled: params.enableQaTools !== "false",
    configError: null
  };
}
