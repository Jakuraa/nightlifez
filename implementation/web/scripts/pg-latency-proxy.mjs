#!/usr/bin/env node
/**
 * TCP proxy that adds a fixed one-way delay to every chunk in both directions, preserving
 * order. Used to reproduce production's function→database round trip (~220 ms from iad1)
 * against a local Postgres, so query round-trip savings show up as real milliseconds.
 *
 *   node scripts/pg-latency-proxy.mjs --listen 6543 --target 127.0.0.1:5432 --delay 110
 *
 * Local measurement tooling only; it never connects anywhere but the target you give it.
 */
import net from "node:net";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, all) => (cur.startsWith("--") ? [...acc, [cur.slice(2), all[i + 1]]] : acc), [])
);
const listenPort = Number(args.listen ?? 6543);
const [targetHost, targetPort] = String(args.target ?? "127.0.0.1:5432").split(":");
const delayMs = Number(args.delay ?? 110);
if (!["127.0.0.1", "localhost"].includes(targetHost)) throw new Error("target must be local");

/** Writes chunks to `dest` no earlier than delayMs after they arrived, in arrival order. */
function delayedPipe(src, dest) {
  let last = 0;
  src.on("data", (chunk) => {
    const due = Math.max(Date.now() + delayMs, last);
    last = due;
    setTimeout(() => {
      if (!dest.destroyed) dest.write(chunk);
    }, due - Date.now());
  });
  src.on("end", () => setTimeout(() => dest.end(), Math.max(0, last - Date.now()) + 1));
  src.on("error", () => dest.destroy());
}

net
  .createServer((client) => {
    const upstream = net.connect(Number(targetPort), targetHost);
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    delayedPipe(client, upstream);
    delayedPipe(upstream, client);
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  })
  .listen(listenPort, "127.0.0.1", () => {
    console.log(`pg-latency-proxy 127.0.0.1:${listenPort} → ${targetHost}:${targetPort}, +${delayMs} ms each way`);
  });
