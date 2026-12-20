// Easy Khata — independent auto-reminder cron endpoint (v194).
// Boss order 2026-12-02: "auto reminder ko more independent intelligent
// kro, khud hi notification jaye." — the reminder must go out by itself,
// even when the app is closed. Until v192 the reminder only ran on app
// open (maybeAutoRemind in app.js): a popup for the owner + a push attempt
// to the other person that never arrived (/api/notify needs a recent txn
// and a txnId; maybeAutoRemind passes null, so the server answers 400).
// v194 (Boss order 2 Dec 19:30 PKT: "Aisy aik sath message na jay. Har
// user ka alag alag reminder ho."): every person gets their OWN push +
// their OWN in-app row — never one combined message for all balances.
//
// This endpoint is the independent half: a scheduled job (Supabase pg_cron
// + pg_net, see easy-khata-remind-v193.sql) calls it once a day, and it
// sends a REAL push to the OWNER about their own outstanding balances.
// It never pushes to the other person — only the owner is reminded.
//
// How it works:
//  1. pg_cron POSTs here with header x-cron-secret (must equal the
//     REMIND_CRON_SECRET Vercel env var). No user JWT needed.
//  2. For every user who has a push subscription (khata_push_subs):
//       - skip when their server pref says off (khata_remind_prefs;
//         no row = ON, the same default as the in-app toggle).
//       - compute nets from khata_transactions (same maths as the
//         client's personStats: given - taken; + means they owe me).
//       - pick who is due: net != 0 and no reminder sent recently
//         (khata_remind_log.next_due_at). Sort by |net| biggest first,
//         oldest last activity first; take at most 3 — the rest wait
//         for the next day, so the same person is never nagged daily.
//       - send one short Roman Urdu push PER PERSON (v194 — never one
//         combined message; each person gets their own notification
//         with its own tag, so they stack instead of replacing each
//         other) via FCM token rows + VAPID rows, same senders as
//         /api/notify, with a deep link to /?view=notifs, and store
//         one in-app notification row per person for the owner.
//       - only the persons actually included get a new cooldown
//         (1-3 random days, same cadence as the client popup).
//  3. If nothing was delivered to a user, their cooldown is NOT
//     advanced — the next day retries instead of silently skipping.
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

const DAY_MS = 24 * 3600 * 1000;
const MAX_LINES = 3;

// ---- Pure helpers (exported for tests; no I/O here) ----

// "Rs 1,185" — same shape as the client's fmtRs (en-US grouping,
// no decimals for whole rupees, up to 2 decimals otherwise).
export function formatRs(minor) {
  var v = Math.round(Number(minor) || 0) / 100;
  return "Rs " + v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

// Nets per counterparty from raw transactions. Same maths as the client's
// personStats: given (I paid them) minus taken (they paid me); net > 0
// means they owe me, net < 0 means I owe them. Amounts in paisa (minor)
// so the sums never drift on floats. lastActivityMs = latest txn date.
export function computeNets(txns, userId) {
  var byId = {};
  (txns || []).forEach(function (t) {
    var other = null, dir = 0;
    if (t.payer_id === userId && t.receiver_id !== userId) { other = t.receiver_id; dir = 1; }
    else if (t.receiver_id === userId && t.payer_id !== userId) { other = t.payer_id; dir = -1; }
    if (!other) return;
    var minor = Math.round(Number(t.amount || 0) * 100);
    var rec = byId[other] || (byId[other] = { id: other, netMinor: 0, lastActivityMs: 0 });
    rec.netMinor += dir * minor;
    var at = Date.parse(t.created_at || t.txn_date || "") || 0;
    if (at > rec.lastActivityMs) rec.lastActivityMs = at;
  });
  return Object.keys(byId).map(function (k) { return byId[k]; });
}

// One popup line, same wording as the client's autoRemindMyLine.
export function remindLineFor(name, netMinor) {
  var amt = formatRs(Math.abs(netMinor));
  if (netMinor > 0) return name + " se " + amt + " lene hain";
  return name + " ko " + amt + " dene hain";
}

// Smart pick: due = nonzero net + cooldown expired (or never reminded).
// Biggest |net| first, oldest last activity first; at most MAX_LINES.
// nextLog: only the included persons get a new 1-3 day cooldown, so a
// second run the same day finds nobody due (no duplicate push), and the
// persons left out rotate in on the next day once the top ones cool down.
// rand: 0..1 (injectable for tests; defaults to Math.random).
export function selectRemindTargets(nets, log, nowMs, rand) {
  var due = [];
  (nets || []).forEach(function (n) {
    if (!n || !n.netMinor) return;
    var rec = (log && log[n.id]) || {};
    // nextDue may be a ms number (handler converts DB rows) or an ISO
    // string (tests / raw rows) — parse both, never Number("2026-...").
    var raw = rec.nextDueMs != null ? rec.nextDueMs : rec.next_due_at;
    var nextDue = typeof raw === "number" ? raw : (Date.parse(raw || "") || 0);
    if (nextDue && nowMs < nextDue) return;
    due.push(n);
  });
  due.sort(function (a, b) {
    var d = Math.abs(b.netMinor) - Math.abs(a.netMinor);
    if (d) return d;
    return (a.lastActivityMs || 0) - (b.lastActivityMs || 0);
  });
  var targets = due.slice(0, MAX_LINES);
  var nextLog = {};
  targets.forEach(function (t) {
    var gapDays = 1 + (rand == null ? Math.random() : rand) * 2;
    nextLog[t.id] = {
      lastSentMs: nowMs,
      nextDueMs: nowMs + Math.round(gapDays * DAY_MS)
    };
  });
  return { targets: targets, nextLog: nextLog };
}

// One short push PER PERSON (v194 — Boss order 2 Dec 19:30 PKT: "Aisy aik
// sath message na jay. Har user ka alag alag reminder ho."): title +
// that person's own line only, never a combined list. The tag is unique
// per person — both service workers showNotification with the tag, and a
// shared tag would REPLACE the earlier notification instead of stacking,
// so one bundled tag would still show as a single notification.
// v195: each push also carries its own send time (sentAt, ms epoch) so
// the notification shows WHEN it was sent. nowMs is injectable for
// tests; when omitted the send time is Date.now().
export function buildRemindMessage(target, names, nowMs) {
  var line = remindLineFor(names[target.id] || "aik dost", target.netMinor);
  var tagId = String(target.id || "").replace(/[^A-Za-z0-9_-]/g, "-");
  return {
    title: "Balance reminder",
    body: line,
    url: "/?view=notifs",
    tag: "easy-khata-remind-" + tagId,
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
    var app = admin.initializeApp({ credential: admin.credential.cert(sa) }, "easy-khata-remind-cron");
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

export default async function handler(req, res, senders) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  var secret = process.env.REMIND_CRON_SECRET || "";
  var url = process.env.SUPABASE_URL || "";
  var key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!secret || !url || !key) return json(res, 500, { error: "server_not_configured" });
  var given = req.headers["x-cron-secret"] || req.headers["X-Cron-Secret"] || "";
  if (given !== secret) return json(res, 401, { error: "bad_cron_secret" });
  senders = senders || defaultSenders();

  var nowMs = Date.now();
  var nowIso = new Date(nowMs).toISOString();
  var subs = await sbGet(url, key,
    "khata_push_subs?select=id,user_id,endpoint,p256dh,auth,fcm_token&limit=1000");
  var userIds = [];
  var seenUsers = {};
  subs.forEach(function (s) {
    if (s.user_id && !seenUsers[s.user_id]) { seenUsers[s.user_id] = true; userIds.push(s.user_id); }
  });

  var summary = [];
  var totalSent = 0, totalUsers = 0;
  for (var ui = 0; ui < userIds.length; ui++) {
    var userId = userIds[ui];
    var userSubs = subs.filter(function (s) { return s.user_id === userId; });
    // Pref: no row = ON (same default as the in-app toggle).
    var prefs = await sbGet(url, key,
      "khata_remind_prefs?select=enabled&user_id=eq." + encodeURIComponent(userId) + "&limit=1");
    if (prefs.length && prefs[0].enabled === false) {
      summary.push({ user: userId, sent: 0, reason: "pref_off" });
      continue;
    }
    var txns = await sbGet(url, key,
      "khata_transactions?select=payer_id,receiver_id,amount,txn_date,created_at" +
      "&or=(payer_id.eq." + encodeURIComponent(userId) + ",receiver_id.eq." + encodeURIComponent(userId) + ")" +
      "&order=created_at.desc&limit=5000");
    var nets = computeNets(txns, userId);
    if (!nets.length) { summary.push({ user: userId, sent: 0, reason: "no_balances" }); continue; }
    var logRows = await sbGet(url, key,
      "khata_remind_log?select=person_id,next_due_at&user_id=eq." + encodeURIComponent(userId) + "&limit=1000");
    var log = {};
    logRows.forEach(function (r) {
      log[r.person_id] = { nextDueMs: Date.parse(r.next_due_at || "") || 0 };
    });
    var picked = selectRemindTargets(nets, log, nowMs);
    if (!picked.targets.length) { summary.push({ user: userId, sent: 0, reason: "none_due" }); continue; }
    // Names: real profiles first, then the owner's own manual contacts.
    var profiles = await sbGet(url, key, "khata_profiles?select=id,name&limit=1000");
    var contacts = await sbGet(url, key,
      "khata_contacts?select=id,name,linked_profile_id&owner_id=eq." + encodeURIComponent(userId) + "&limit=1000");
    var names = {};
    profiles.forEach(function (p) { if (p.id && p.name) names[p.id] = p.name; });
    contacts.forEach(function (c) {
      if (c.name && c.id && !names[c.id]) names[c.id] = c.name;
      if (c.name && c.linked_profile_id && !names[c.linked_profile_id]) names[c.linked_profile_id] = c.name;
    });
    // v194: ONE push + ONE in-app row PER PERSON — never a combined
    // message (Boss order 2 Dec 19:30 PKT: "Aisy aik sath message na
    // jay. Har user ka alag alag reminder ho."). Each person gets
    // their own notification (unique tag, so they stack instead of
    // replacing each other) and their own cooldown, advanced only
    // when THAT person's push was actually delivered.
    var personResults = [];
    var userSent = 0, userFailed = 0, userExpired = 0, userFcmSent = 0, userFcmSkipped = 0;
    var deletedSubs = {};
    var deleteSub = async function (id) {
      if (deletedSubs[id]) return;
      deletedSubs[id] = true;
      try {
        await sbFetch(url + "/rest/v1/khata_push_subs?id=eq." + encodeURIComponent(id), key, { method: "DELETE" });
      } catch (e) { /* ignore */ }
    };
    for (var ti = 0; ti < picked.targets.length; ti++) {
      var target = picked.targets[ti];
      // v195: each person's push carries its own send time (ms epoch)
      // so the notification shows WHEN it was sent, not just title + body.
      var msg = buildRemindMessage(target, names, Date.now());
      var payload = JSON.stringify({ title: msg.title, body: msg.body, url: msg.url, tag: msg.tag, sentAt: msg.sentAt });
      var fcmData = { title: msg.title, body: msg.body, url: msg.url, tag: msg.tag, sentAt: String(msg.sentAt) };
      var pSent = 0, pFailed = 0, pExpired = 0, pFcmSent = 0, pFcmSkipped = 0;
      await Promise.all(userSubs.map(async function (s) {
        if (deletedSubs[s.id]) return;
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
      userSent += pSent; userFailed += pFailed; userExpired += pExpired;
      userFcmSent += pFcmSent; userFcmSkipped += pFcmSkipped;
      if (pSent > 0) {
        // Cooldown ONLY for this person (not the other targets).
        var rec = picked.nextLog[target.id];
        try {
          await sbFetch(url + "/rest/v1/khata_remind_log?on_conflict=user_id,person_id", key, {
            method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
            body: [{
              user_id: userId,
              person_id: target.id,
              last_sent_at: new Date(rec.lastSentMs).toISOString(),
              next_due_at: new Date(rec.nextDueMs).toISOString(),
              last_net_minor: target.netMinor
            }]
          });
        } catch (e) { /* cooldown is best-effort; the push already went out */ }
        // One in-app row for THIS person too, so the push deep-links
        // to a visible reminder (title singular, body one line only).
        try {
          await sbFetch(url + "/rest/v1/khata_notifications", key, {
            method: "POST", prefer: "return=minimal",
            body: { user_id: userId, actor_id: userId, kind: "remind", title: msg.title, body: msg.body }
          });
        } catch (e) { /* push already sent; in-app row is a bonus */ }
      }
      personResults.push({ id: target.id, sent: pSent, failed: pFailed, expired: pExpired });
    }
    if (userSent > 0) totalUsers++;
    totalSent += userSent;
    summary.push({ user: userId, sent: userSent, failed: userFailed, expired: userExpired, fcmSent: userFcmSent, fcmSkipped: userFcmSkipped, reason: userSent > 0 ? "sent" : "send_failed", persons: personResults });
  }
  return json(res, 200, { ok: true, checked: userIds.length, usersNotified: totalUsers, sent: totalSent, at: nowIso, summary: summary });
}
