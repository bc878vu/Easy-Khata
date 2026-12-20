// Easy Khata — update-announcement endpoint (v197).
// Boss order 2026-12-03 09:23 PKT: "JB b koi app ma new updation ay to har
// user KO notifications jay ye new update ai ha app update kry" — whenever
// a new app update ships, EVERY user gets a push notification about it.
//
// Triggered MANUALLY by the agent after a release is live-verified (never
// auto on deploy — an update is announced only once it is proven live).
// Same secret gate as /api/remind-cron (x-cron-secret == REMIND_CRON_SECRET).
// One push per subscribed user (FCM token rows + VAPID rows) + one in-app
// notification row (kind "announce") so the notice stays visible even if
// the push was missed. Tap opens "/" — the latest web app. APK users get
// the same push; the new APK file itself is still shared by Boss
// separately (a push cannot install an APK).
//
// Idempotency: before sending to a user, their recent announce rows are
// checked — if this exact version was already announced to them, they are
// skipped. A double trigger never double-notifies anyone.
// dryRun: true validates everything and sends/writes nothing.
//
// Env vars (Vercel dashboard, never in the repo):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, REMIND_CRON_SECRET,
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...),
//   FIREBASE_SERVICE_ACCOUNT (full service-account JSON string — secret!
//   Without it, FCM token rows are skipped (fcmSkipped) and only the
//   VAPID web-push path works, exactly like /api/notify.)
//
// NOTE: web-push / firebase-admin are imported LAZILY (inside the send
// helpers), so importing this module never needs those packages — the
// pure helpers below stay testable without them.

// ---- Pure helpers (exported for tests; no I/O here) ----

// One short push for a new app version. v195 pattern: every push carries
// its own send time (sentAt, ms epoch) so the notification shows WHEN it
// was sent. nowMs is injectable for tests; when omitted Date.now() is used.
export function buildAnnounceMessage(version, nowMs) {
  var v = String(version || "").trim();
  var tagId = v.replace(/[^A-Za-z0-9_-]/g, "-");
  return {
    title: "Easy Khata update",
    body: "Nayi update aa gayi hai (" + v + ") — app update karein",
    url: "/",
    tag: "easy-khata-update-" + tagId,
    sentAt: (typeof nowMs === "number" && nowMs > 0) ? nowMs : Date.now()
  };
}

// ---- Senders (lazy imports; injectable for tests) ----

let _webpush = null, _webpushTried = false;
async function getWebpush() {
  if (_webpush) return _webpush;
  if (_webpushTried) return null;
  _webpushTried = true;
  try {
    var mod = await import("web-push");
    var wp = mod && mod.default ? mod.default : mod;
    wp.setVapidDetails(
      process.env.VAPID_SUBJECT || "mailto:a.m.a63425@gmail.com",
      process.env.VAPID_PUBLIC_KEY || "",
      process.env.VAPID_PRIVATE_KEY || ""
    );
    _webpush = wp;
    return wp;
  } catch (e) { return null; }
}

let _fcm = null, _fcmTried = false;
async function getFcmMessaging() {
  if (_fcm) return _fcm;
  if (_fcmTried) return null;
  _fcmTried = true;
  var raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    var adminMod = await import("firebase-admin");
    var admin = adminMod && adminMod.default ? adminMod.default : adminMod;
    var sa = JSON.parse(raw);
    if (!sa || sa.type !== "service_account" || !sa.project_id || !sa.client_email || !sa.private_key) return null;
    var app = admin.initializeApp({ credential: admin.credential.cert(sa) }, "easy-khata-announce-update");
    _fcm = app.messaging();
    return _fcm;
  } catch (e) { return null; }
}

function defaultSenders() {
  return {
    sendVapid: async function (sub, payload) {
      var wp = await getWebpush();
      if (!wp) { var e = new Error("web-push unavailable"); e.code = "vapid_unavailable"; throw e; }
      await wp.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload,
        { TTL: 86400, urgency: "high" } // v223: band app ko foran jagao
      );
    },
    sendFcm: async function (token, data) {
      var messaging = await getFcmMessaging();
      if (!messaging) { var e = new Error("FCM unavailable"); e.code = "fcm_unavailable"; throw e; }
      // v223: HIGH priority — normal priority data message band app ko
      // wake nahi karta, notification defer/gayab ho jata tha.
      await messaging.send({
        token: token, data: data,
        android: { priority: "high", ttl: 86400000 },
        webpush: { headers: { Urgency: "high", TTL: "86400" } }
      });
    }
  };
}

function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

function sbFetch(url, key, opts) {
  var headers = { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" };
  if (opts && opts.prefer) headers.Prefer = opts.prefer;
  return fetch(url, {
    method: (opts && opts.method) || "GET",
    headers: headers,
    body: opts && opts.body ? JSON.stringify(opts.body) : undefined
  });
}

async function sbGet(base, key, path) {
  try {
    var r = await sbFetch(base + "/rest/v1/" + path, key, {});
    if (!r.ok) return [];
    var j = await r.json();
    return Array.isArray(j) ? j : [];
  } catch (e) { return []; }
}

function parseBody(raw) {
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  if (typeof raw === "string") {
    try { return JSON.parse(raw) || {}; } catch (e) { return {}; }
  }
  return {};
}

export default async function handler(req, res, senders) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  var secret = process.env.REMIND_CRON_SECRET || "";
  var url = process.env.SUPABASE_URL || "";
  var key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!secret || !url || !key) return json(res, 500, { error: "server_not_configured" });
  var headers = req.headers || {};
  var given = headers["x-cron-secret"] || headers["X-Cron-Secret"] || "";
  if (given !== secret) return json(res, 401, { error: "bad_cron_secret" });
  senders = senders || defaultSenders();

  var body = parseBody(req.body);
  var version = String((body && body.version) || "").trim();
  if (!version || version.length > 32) return json(res, 400, { error: "missing_version" });
  var dryRun = !!(body && body.dryRun);
  var nowMs = Date.now();
  var nowIso = new Date(nowMs).toISOString();
  var msg = buildAnnounceMessage(version, nowMs);

  var subs = await sbGet(url, key,
    "khata_push_subs?select=id,user_id,endpoint,p256dh,auth,fcm_token&limit=1000");
  var userIds = [];
  var seenUsers = {};
  subs.forEach(function (s) {
    if (s.user_id && !seenUsers[s.user_id]) { seenUsers[s.user_id] = true; userIds.push(s.user_id); }
  });

  var summary = [];
  var totalSent = 0, totalUsers = 0, totalWould = 0;
  for (var ui = 0; ui < userIds.length; ui++) {
    var userId = userIds[ui];
    var userSubs = subs.filter(function (s) { return s.user_id === userId; });
    // Idempotency: this exact version already announced to this user?
    // Recent announce rows are compared in code (no filter-escaping risk
    // from the parens / em-dash in the body). A row is written only when
    // a push was actually delivered, so a failed send retries next time.
    var prior = await sbGet(url, key,
      "khata_notifications?select=id,body&user_id=eq." + encodeURIComponent(userId) +
      "&kind=eq.announce&order=created_at.desc&limit=5");
    var done = false;
    for (var pi = 0; pi < prior.length; pi++) {
      if (prior[pi] && prior[pi].body === msg.body) { done = true; break; }
    }
    if (done) { summary.push({ user: userId, sent: 0, reason: "already_announced" }); continue; }
    if (dryRun) { totalWould++; summary.push({ user: userId, sent: 0, reason: "would_send", subs: userSubs.length }); continue; }
    // v195: each push carries its own send time (ms epoch) so the
    // notification shows WHEN it was sent, not just title + body.
    var payload = JSON.stringify({ title: msg.title, body: msg.body, url: msg.url, tag: msg.tag, sentAt: msg.sentAt });
    var fcmData = { title: msg.title, body: msg.body, url: msg.url, tag: msg.tag, sentAt: String(msg.sentAt) };
    var pSent = 0, pFailed = 0, pExpired = 0, pFcmSent = 0, pFcmSkipped = 0;
    var deletedSubs = {};
    var deleteSub = async function (id) {
      if (!id || deletedSubs[id]) return;
      deletedSubs[id] = true;
      try {
        await sbFetch(url + "/rest/v1/khata_push_subs?id=eq." + encodeURIComponent(id), key, { method: "DELETE" });
      } catch (e) { /* ignore */ }
    };
    await Promise.all(userSubs.map(async function (s) {
      if (!s || deletedSubs[s.id]) return;
      if (s.fcm_token) {
        try {
          await senders.sendFcm(s.fcm_token, fcmData);
          pFcmSent++; pSent++;
        } catch (e) {
          var code = (e && e.code) || "";
          if (code === "fcm_unavailable") { pFcmSkipped++; }
          else if (code === "messaging/registration-token-not-registered" ||
              code === "messaging/invalid-registration-token" ||
              code === "messaging/invalid-argument") {
            pExpired++; await deleteSub(s.id);
          } else { pFailed++; }
        }
        return;
      }
      if (!s.endpoint) { pFailed++; return; }
      try {
        await senders.sendVapid(s, payload);
        pSent++;
      } catch (e) {
        pFailed++;
        // 410 = subscription gone, delete it (v191 pattern). A missing
        // VAPID setup is a server problem, never a reason to delete.
        if (e && e.statusCode === 410) {
          pExpired++; await deleteSub(s.id);
        }
      }
    }));
    if (pSent > 0) {
      // One in-app row for this user too, so the push deep-links to a
      // visible notice (kind "announce", own icon in notifKindMeta).
      try {
        await sbFetch(url + "/rest/v1/khata_notifications", key, {
          method: "POST", prefer: "return=minimal",
          body: { user_id: userId, actor_id: userId, kind: "announce", title: msg.title, body: msg.body }
        });
      } catch (e) { /* push already sent; in-app row is a bonus */ }
      totalUsers++;
    }
    totalSent += pSent;
    summary.push({ user: userId, sent: pSent, failed: pFailed, expired: pExpired, fcmSent: pFcmSent, fcmSkipped: pFcmSkipped, reason: pSent > 0 ? "sent" : "send_failed" });
  }
  return json(res, 200, { ok: true, version: version, dryRun: dryRun, checked: userIds.length, usersNotified: totalUsers, wouldNotify: totalWould, sent: totalSent, at: nowIso, summary: summary });
}
