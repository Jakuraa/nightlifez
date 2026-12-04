import fs from "node:fs";
import { chromium } from "playwright";

export async function launchPortableChromium() {
  const envPath = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim();
  if (envPath) {
    return chromium.launch({ executablePath: envPath, headless: true });
  }
  try {
    return await chromium.launch({ headless: true });
  } catch (err) {
    // Local developer fallback on macOS if `npx playwright install chromium` wasn't run yet
    const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    if (process.platform === "darwin" && fs.existsSync(macChrome)) {
      return chromium.launch({ executablePath: macChrome, headless: true });
    }
    throw err;
  }
}
