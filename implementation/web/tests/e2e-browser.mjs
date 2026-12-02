import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright";

export async function launchPortableChromium() {
  const args = ["--host-resolver-rules=MAP *.localhost 127.0.0.1"];
  const envPath = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim();
  if (envPath) {
    return chromium.launch({ executablePath: envPath, headless: true, args });
  }
  try {
    return await chromium.launch({ headless: true, args });
  } catch (err) {
    // Local developer fallback on macOS if `npx playwright install chromium` wasn't run yet
    const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    if (process.platform === "darwin" && fs.existsSync(macChrome)) {
      return chromium.launch({ executablePath: macChrome, headless: true, args });
    }
    throw err;
  }
}

export async function launchOptionalCrossBrowser(kind) {
  const engine = kind === "firefox" ? firefox : webkit;
  try {
    return await engine.launch({ headless: true });
  } catch {
    const cacheDir =
      process.platform === "darwin"
        ? path.join(os.homedir(), "Library", "Caches", "ms-playwright")
        : path.join(os.homedir(), ".cache", "ms-playwright");
    if (fs.existsSync(cacheDir)) {
      const dirs = fs.readdirSync(cacheDir).filter((d) => d.startsWith(`${kind}-`));
      for (const dir of dirs) {
        const candidate =
          kind === "firefox"
            ? path.join(cacheDir, dir, "firefox", "Nightly.app", "Contents", "MacOS", "firefox")
            : path.join(cacheDir, dir, "Playwright.app", "Contents", "MacOS", "Playwright");
        if (fs.existsSync(candidate)) {
          let candidateBrowser = null;
          try {
            candidateBrowser = await engine.launch({ executablePath: candidate, headless: true });
            const testCtx = await candidateBrowser.newContext();
            await testCtx.close();
            return candidateBrowser;
          } catch {
            await candidateBrowser?.close().catch(() => {});
            // Incompatible cache revision; continue checking
          }
        }
      }
    }
    return null;
  }
}
