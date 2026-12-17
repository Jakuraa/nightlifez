#!/usr/bin/env python3
"""Per-request CPU of the Worker running in LOCAL workerd (`wrangler dev`), macOS only.

Reads the workerd process's own user+system CPU time (proc_pid_rusage) before and after a batch
of identical requests, subtracts the idle CPU measured over the same wall time, and divides by the
batch size. This is a workerd-runtime measurement on this machine: it is NOT Cloudflare's CPU
metric (different hardware, plus local I/O plumbing). Real numbers come from the Cloudflare
dashboard after a deploy.

  python3 scripts/cf-free/measure_cpu.py <base url> <fixture.json> <out.json>
"""
import ctypes, ctypes.util, hashlib, hmac, json, subprocess, sys, time, urllib.request, urllib.error

BASE, FIXTURE, OUT = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
fx = json.load(open(FIXTURE))
libc = ctypes.CDLL(ctypes.util.find_library("c"))


class TB(ctypes.Structure):
    _fields_ = [("numer", ctypes.c_uint32), ("denom", ctypes.c_uint32)]


tb = TB()
libc.mach_timebase_info(ctypes.byref(tb))
buf = (ctypes.c_uint64 * 64)()


def workerd_pids():
    out = subprocess.run(["pgrep", "-f", "workerd serve"], capture_output=True, text=True).stdout.split()
    return [int(p) for p in out]


PIDS = workerd_pids()
assert PIDS, "workerd not running"


def cpu_ms():
    total = 0
    for pid in PIDS:
        # RUSAGE_INFO_V2: uuid (16 bytes = 2 u64), then ri_user_time, ri_system_time (mach units)
        if libc.proc_pid_rusage(pid, 2, ctypes.byref(buf)) != 0:
            raise OSError(f"proc_pid_rusage failed for {pid}")
        total += buf[2] + buf[3]
    return total * tb.numer / tb.denom / 1e6


def req(method, path, body=None, headers=None):
    data = body.encode() if isinstance(body, str) else body
    r = urllib.request.Request(BASE + path, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            return resp.status, resp.headers, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def idle_rate(seconds=3.0):
    a = cpu_ms(); time.sleep(seconds); b = cpu_ms()
    return (b - a) / seconds  # ms CPU per wall second


results = []


def measure(name, fn, n=15, warm=2):
    cold_t0 = cpu_ms(); st = fn(); cold = cpu_ms() - cold_t0
    for _ in range(warm - 1):
        fn()
    idle = idle_rate(1.5)
    t0, w0 = cpu_ms(), time.time()
    statuses = []
    for _ in range(n):
        statuses.append(fn())
    t1, w1 = cpu_ms(), time.time()
    per = max(0.0, ((t1 - t0) - idle * (w1 - w0)) / n)
    row = {"route": name, "first_request_ms": round(cold, 1), "warm_ms_per_request": round(per, 1), "n": n,
           "statuses": sorted(set(statuses)), "over_10ms": per > 10}
    results.append(row)
    flag = "OVER" if per > 10 else "ok  "
    print(f"{flag} {name:58s} warm {per:6.1f} ms  first {cold:7.1f} ms  status {sorted(set(statuses))}", flush=True)
    return row


def cookie_from(headers):
    for k, v in headers.items():
        if k.lower() == "set-cookie" and v.startswith("nlz_session="):
            return v.split(";")[0]
    for v in headers.get_all("Set-Cookie") or []:
        if v.startswith("nlz_") and "session" in v.split("=")[0]:
            return v.split(";")[0]
    return None


def signin(email):
    s, h, b = req("POST", "/api/auth/signin", json.dumps({"email": email, "password": fx["password"]}),
                  {"content-type": "application/json"})
    cookies = [c.split(";")[0] for c in (h.get_all("Set-Cookie") or [])]
    return s, "; ".join(cookies)


# Public pages and APIs
for p in ["/", "/events", f"/events/{fx['eventSlug']}", f"/events/{fx['eventSlug']}/book", "/api/health", "/api/events", "/api/locations"]:
    measure(f"GET {p}", lambda p=p: req("GET", p)[0])

# Organiser sign-in (scrypt): measured as its own batch, fewer iterations.
measure("POST /api/auth/signin (organiser, scrypt verify)", lambda: signin(fx["organiser"])[0], n=6)
_, org_cookie = signin(fx["organiser"])
_, admin_cookie = signin(fx["admin"])
H = {"cookie": org_cookie}
A = {"cookie": admin_cookie}
measure("GET /api/auth/me (session check)", lambda: req("GET", "/api/auth/me", headers=H)[0])
measure("GET /organiser (page)", lambda: req("GET", "/organiser", headers=H)[0])
measure("GET /organiser/payments page", lambda: req("GET", "/organiser/payments", headers=H)[0], n=8)
measure("GET /api/organiser/payment-inbox", lambda: req("GET", f"/api/organiser/payment-inbox?organizationId={fx['orgId']}", headers=H)[0])
measure("GET /admin (page)", lambda: req("GET", "/admin", headers=A)[0], n=8)
measure("GET /api/admin/overview", lambda: req("GET", "/api/admin/overview", headers=A)[0])

# QR scanning: first scan of each ticket (only 2 exist), then the duplicate path.
scan_body = lambda tok: json.dumps({"eventId": fx["eventId"], "ticketCodeOrToken": tok, "deviceId": "cpu"})
SH = {**H, "content-type": "application/json", "origin": BASE}
toks = list(fx["tickets"])
first = []
for tok in toks:
    a = cpu_ms(); s, _, body = req("POST", "/api/staff/scan", scan_body(tok), SH); first.append((cpu_ms() - a, s, json.loads(body or b"{}").get("result")))
print(f"     POST /api/staff/scan first scans: {[(round(c,1), s, r) for c, s, r in first]}", flush=True)
results.append({"route": "POST /api/staff/scan (first scan, VALID)", "samples_ms": [round(c, 1) for c, _, _ in first], "results": [r for _, _, r in first]})
measure("POST /api/staff/scan (duplicate, ALREADY_USED)", lambda: req("POST", "/api/staff/scan", scan_body(toks[0]), SH)[0])

# Pass PDF (2 tickets)
measure("GET /api/bookings/:id/passes/pdf (2-ticket PDF)", lambda: req("GET", f"/api/bookings/{fx['bookingId']}/passes/pdf", headers=H)[0], n=8)

# WhatsApp webhook
measure("GET /api/webhooks/whatsapp (challenge)", lambda: req("GET", "/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=cpu-verify-token&hub.challenge=42")[0])
ctr = [0]


def signed_post():
    ctr[0] += 1
    payload = json.dumps({"object": "whatsapp_business_account", "entry": [{"id": "1", "changes": [{"field": "messages", "value": {
        "messaging_product": "whatsapp", "metadata": {"phone_number_id": "100000000000001"},
        "contacts": [{"wa_id": "919800011199", "profile": {"name": "CPU"}}],
        "messages": [{"from": "919800011199", "id": f"wamid.cpu{time.time_ns()}{ctr[0]}", "timestamp": str(int(time.time())), "type": "text", "text": {"body": "hi"}}]}}]}]})
    sig = "sha256=" + hmac.new(b"cpu-assessment-app-secret", payload.encode(), hashlib.sha256).hexdigest()
    return req("POST", "/api/webhooks/whatsapp", payload, {"content-type": "application/json", "x-hub-signature-256": sig})[0]


measure("POST /api/webhooks/whatsapp (signed inbound message)", signed_post)

# Cron recovery sweep (same work the */5 scheduled() runs)
measure("GET /api/cron/expire-holds (authorised sweep)", lambda: req("GET", "/api/cron/expire-holds", headers={"authorization": "Bearer cpu-assessment-cron-secret-0123456789abcdef"})[0], n=8)

json.dump({"base": BASE, "pids": PIDS, "results": results}, open(OUT, "w"), indent=2)
print(f"\nwritten {OUT}")
