/**
 * Cloudflare Cron Trigger -> the existing Next.js sweep route (/api/cron/expire-holds).
 *
 * The scheduled event calls the OpenNext fetch handler directly (same Worker, same env and
 * execution context), with `Authorization: Bearer <CRON_SECRET>` exactly as Vercel Cron does.
 * The route releases expired holds, runs the WhatsApp checkout sweep and settles/retries PDF
 * pass deliveries. Any failure is logged (never with the secret) and thrown, so Cloudflare
 * records the invocation as failed instead of a stuck pass going unnoticed.
 *
 * No Workers types or Next imports: plain node --test loads this file.
 */
export const CRON_SWEEP_PATH = "/api/cron/expire-holds";
/** Never resolved over the network: the request goes straight into the fetch handler. */
export const CRON_INTERNAL_ORIGIN = "https://scheduled.nightlifez.internal";

export type WorkerFetch = (request: Request, env: unknown, ctx: unknown) => Promise<Response>;

export interface CronLog {
  info: (line: string) => void;
  error: (line: string) => void;
}

export interface ScheduledInfo {
  cron?: string;
  scheduledTime?: number;
}

export interface CronSweepResult {
  ok: true;
  released?: unknown;
  passDelivery: unknown;
  whatsappCheckout: unknown;
  ms?: number;
}

function redact(text: string, secret: string): string {
  return secret ? text.split(secret).join("[redacted]") : text;
}

export async function runScheduledCron(
  fetchHandler: WorkerFetch,
  env: Record<string, unknown>,
  ctx: unknown,
  info: ScheduledInfo = {},
  log: CronLog = { info: (l) => console.log(l), error: (l) => console.error(l) }
): Promise<CronSweepResult> {
  const secret = typeof env.CRON_SECRET === "string" ? env.CRON_SECRET.trim() : "";
  const base = { cron: info.cron ?? null, scheduledTime: info.scheduledTime ?? null };
  const fail = (reason: string, extra: Record<string, unknown> = {}): never => {
    log.error(redact(JSON.stringify({ event: "cron.scheduled_failed", ...base, reason, ...extra }), secret));
    throw new Error(`Scheduled sweep failed: ${redact(reason, secret)}`);
  };

  // Same rule as the route (cronAuth.ts): an unset or short secret would only produce a 401.
  if (secret.length < 16) fail("CRON_SECRET is not set (or shorter than 16 characters) for this Worker");

  const started = Date.now();
  let response: Response;
  try {
    response = await fetchHandler(
      new Request(`${CRON_INTERNAL_ORIGIN}${CRON_SWEEP_PATH}`, {
        method: "GET",
        headers: { authorization: `Bearer ${secret}`, "user-agent": "nightlifez-cloudflare-cron" }
      }),
      env,
      ctx
    );
  } catch (err) {
    return fail(`sweep request threw: ${err instanceof Error ? err.message : String(err)}`);
  }

  const text = await response.text().catch(() => "");
  if (!response.ok) fail(`sweep route returned HTTP ${response.status}`, { status: response.status, body: text.slice(0, 500) });

  let body: Partial<CronSweepResult> | null = null;
  try {
    body = JSON.parse(text) as Partial<CronSweepResult>;
  } catch {
    body = null;
  }
  if (!body || body.ok !== true) fail("sweep route did not return { ok: true }", { body: text.slice(0, 500) });
  // The route logs and swallows a failing sweep (null) so Vercel Cron keeps running the rest;
  // here a failed sweep fails the invocation, so it shows up in Cloudflare's cron history.
  const failed = (["whatsappCheckout", "passDelivery"] as const).filter((k) => body![k] === null || body![k] === undefined);
  if (failed.length) fail(`sweep step failed: ${failed.join(", ")} (see the route's logs)`, { body: text.slice(0, 500) });

  log.info(
    JSON.stringify({
      event: "cron.scheduled_ok",
      ...base,
      ms: Date.now() - started,
      released: body!.released ?? null,
      passDelivery: body!.passDelivery,
      whatsappCheckout: body!.whatsappCheckout
    })
  );
  return body as CronSweepResult;
}
