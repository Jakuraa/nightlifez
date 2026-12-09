import assert from "node:assert/strict";
import test from "node:test";
import { classifyHost, isAllowedHost } from "../src/lib/hostRouting.ts";
import { isDeviceLabEnabled } from "../src/lib/labGate.ts";
import { getTrustedClientIp } from "../src/lib/rateLimit.ts";
import { isHostedDeployment, isProductionRuntime } from "../src/lib/runtimeEnv.ts";

test("isHostedDeployment and isProductionRuntime handle Netlify, Render, and Railway cleanly", () => {
  const keys = [
    "VERCEL",
    "VERCEL_ENV",
    "NETLIFY",
    "CONTEXT",
    "RENDER",
    "RAILWAY_ENVIRONMENT",
    "CF_PAGES",
    "NIGHTLIFEZ_ENV",
    "NIGHTLIFEZ_DEMO_MODE",
    "NIGHTLIFEZ_ALLOW_NONPROD_MODE",
    "NODE_ENV"
  ] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const envMut = process.env as Record<string, string | undefined>;

  try {
    for (const k of keys) delete envMut[k];
    assert.equal(isHostedDeployment(), false);

    envMut.NETLIFY = "true";
    envMut.CONTEXT = "production";
    envMut.NODE_ENV = "production";
    assert.equal(isHostedDeployment(), true);
    assert.equal(isProductionRuntime(), true);

    envMut.CONTEXT = "deploy-preview";
    assert.equal(isProductionRuntime(), false);

    delete envMut.NETLIFY;
    delete envMut.CONTEXT;
    envMut.RENDER = "true";
    assert.equal(isHostedDeployment(), true);
    assert.equal(isProductionRuntime(), true);

    delete envMut.RENDER;
    envMut.RAILWAY_ENVIRONMENT = "production";
    assert.equal(isHostedDeployment(), true);
    assert.equal(isProductionRuntime(), true);
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete envMut[k];
      else envMut[k] = saved[k];
    }
  }
});

test("isDeviceLabEnabled respects Netlify CONTEXT production vs preview", () => {
  assert.equal(isDeviceLabEnabled({ NETLIFY: "true", CONTEXT: "production", NODE_ENV: "production" }), false);
  assert.equal(isDeviceLabEnabled({ NETLIFY: "true", CONTEXT: "deploy-preview", NODE_ENV: "production" }), true);
  assert.equal(isDeviceLabEnabled({ NETLIFY: "true", CONTEXT: "branch-deploy", NODE_ENV: "production" }), true);
});

test("hostRouting accepts preview domains for supported zero-cost hosts while preserving surface classification", () => {
  for (const host of [
    "nightlifez-recovery.netlify.app",
    "nightlifez-app.onrender.com",
    "nightlifez-web.up.railway.app",
    "nightlifez.example.workers.dev"
  ]) {
    assert.equal(isAllowedHost(host), true, `${host} should be allowed`);
    assert.equal(classifyHost(host), "preview", `${host} should classify as preview`);
  }
  assert.equal(classifyHost("nightlifez.com"), "public");
  assert.equal(classifyHost("www.nightlifez.com"), "public");
  assert.equal(classifyHost("partner.nightlifez.com"), "partner");
  assert.equal(classifyHost("admin.nightlifez.com"), "admin");
  assert.equal(classifyHost("demo.nightlifez.com"), "demo");
});

test("getTrustedClientIp prefers platform-controlled IP headers over spoofable x-forwarded-for", () => {
  const req = new Request("https://nightlifez.com/api/health", {
    headers: {
      "x-forwarded-for": "1.2.3.4",
      "x-nf-client-connection-ip": "203.0.113.42"
    }
  });
  assert.equal(getTrustedClientIp(req), "203.0.113.42");
});
