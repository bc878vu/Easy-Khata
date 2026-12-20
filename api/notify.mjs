// Easy Khata — push notify endpoint (Vercel serverless function).
// To deliver a notification even when the app is closed:
//  1. The sender (who saved the record) calls this endpoint.
//  2. The function checks the sender's Supabase JWT, then verifies
//     that a record was just created between the sender and the recipient (last 5 min).
//  3. Then it reads the recipient's push subscriptions (with the service-role key)
//     and sends the notification:
//       - rows with fcm_token  -> Firebase Cloud Messaging (Admin SDK, data-only
//         message; firebase-messaging-sw.js shows it, even when the app is closed)
//       - rows with endpoint   -> web-push (VAPID) — the older path, kept as fallback
//     Expired subs (410 / unregistered FCM token) are deleted.
// v199: kind "remind" mode — the profile bell. No txn, no recent-record
// check: the sender reminds the recipient about their balance. The
// function first inserts the in-app khata_notifications row (service-role
// key — the client-side insert is RLS-blocked) with anti-spam (an unread
// remind from this sender already exists -> already_sent), then sends
// the push through the same shared path.
//
// Env vars (Vercel dashboard, never in the repo):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...),
//   FIREBASE_SERVICE_ACCOUNT (the full service-account JSON string — secret!)
import webpush from "web-push";
import admin from "firebase-admin";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || "mailto:a.m.a63425@gmail.com",
  process.env.VAPID_PUBLIC_KEY || "",
  process.env.VAPID_PRIVATE_KEY || ""
);

// Firebase Admin SDK — lazy init from the service-account JSON in the env var.
// Never put the service-account key in the repo. If the env var is missing
// the FCM rows are skipped (fcmSkipped) and the VAPID path still works.
let fcmApp = null;
let fcmInitTried = false;
function getFcmMessaging() {
  if (fcmApp) return fcmApp;
  if (fcmInitTried) return null;
  fcmInitTried = true;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    const sa = JSON.parse(raw);
    if (!sa || sa.type !== "service_account" || !sa.project_id || !sa.client_email || !sa.private_key) return null;
    fcmApp = admin.initializeApp({ credential: admin.credential.cert(sa) }, "easy-khata-notify");
    return fcmApp.messaging();
  } catch (e) {
    return null;
  }
}

function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

// v75: per-transaction dedupe — aik record par aik hi push. Vercel functions
// stateless hote hain, is liye ye Map sirf warm instance ke andar kaam karta
// hai; is ke saath txnId-pin (neeche) mil kar abuse ko chand duplicate tak
// mehdood kar deta hai. Map kabhi barhta nahi — purani entries 5 min baad
// saaf ho jati hain (sweep har call par).
const seenNotify = new Map();
function alreadyNotified(key) {
  const now = Date.now();
  for (const [k, t] of seenNotify) { if (now - t > 5 * 60 * 1000) seenNotify.delete(k); }
  if (seenNotify.has(key)) return true;
  seenNotify.set(key, now);
  return false;
}

// Shared push delivery (txn mode + v199 remind mode): recipient ki
// subscriptions parho (service-role key) aur FCM/VAPID se bhejo.
// Returns the counts + `subscribed` (false jab recipient ki koi push
// subscription hi na ho — txn mode is par "recipient_not_subscribed"
// deta hai; remind mode phir bhi row-insert ki wajah se "sent" deta hai).
async function deliverPush(recipientId, title, text, tag) {
  // Read the recipient's subscriptions (VAPID rows + FCM token rows).
  let subs = [];
  try {
    const r = await fetch(
      SUPABASE_URL + "/rest/v1/khata_push_subs?select=id,endpoint,p256dh,auth,fcm_token&user_id=eq." + encodeURIComponent(recipientId),
      { headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY } }
    );
    if (r.ok) subs = await r.json();
  } catch (e) { subs = []; }
  if (!subs.length) return { sent: 0, failed: 0, expired: 0, fcmSent: 0, fcmFailed: 0, fcmSkipped: 0, subscribed: false };

  const deleteSub = async (id) => {
    try {
      await fetch(SUPABASE_URL + "/rest/v1/khata_push_subs?id=eq." + encodeURIComponent(id), {
        method: "DELETE",
        headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY }
      });
    } catch (err) { /* ignore */ }
  };

  // v195: send time (ms epoch) rides with the payload so every
  // notification shows WHEN it was sent. FCM data values are strings only.
  const sentAt = Date.now();
  // v224: har notification ka apna tag — pehle sab ka tag "easy-khata" tha,
  // is liye doosri notification pehli ko REPLACE kar deti thi aur pehla
  // record band app par nazar hi nahi aata tha. Ab tag per-record hai.
  const notifTag = tag || "easy-khata";
  const payload = JSON.stringify({ title: title, body: text, url: "/?view=notifs", tag: notifTag, sentAt: sentAt });
  // FCM data payload — strings only; the background handler shows the notification.
  const fcmData = { title: title, body: text, url: "/?view=notifs", tag: notifTag, sentAt: String(sentAt) };
  const messaging = getFcmMessaging();
  let sent = 0, failed = 0, expired = 0, fcmSent = 0, fcmFailed = 0, fcmSkipped = 0;
  await Promise.all(subs.map(async (s) => {
    // FCM token rows go through Firebase (closed-app delivery).
    if (s.fcm_token) {
      if (!messaging) { fcmSkipped++; return; }
      try {
        // v223: HIGH priority — data-only message normal priority par band/
        // killed app ko wake nahi karta (Redmi battery saver defer kar deta
        // hai), is liye app band ho to notification nahi aata tha. webpush
        // Urgency high web FCM tokens ke liye bhi wahi kaam karti hai.
        await messaging.send({
          token: s.fcm_token, data: fcmData,
          android: { priority: "high", ttl: 86400000 },
          webpush: { headers: { Urgency: "high", TTL: "86400" } }
        });
        fcmSent++; sent++;
      } catch (e) {
        const code = (e && e.code) || "";
        // v224: invalid-argument par token delete NAHI — ye code payload ki
        // ghalti par bhi aata hai, sahi token mit jata tha.
        if (code === "messaging/registration-token-not-registered" ||
            code === "messaging/invalid-registration-token") {
          expired++; await deleteSub(s.id);
        } else {
          fcmFailed++; failed++;
        }
      }
      return;
    }
    // VAPID web-push rows (older path, kept as fallback).
    if (!s.endpoint) { failed++; return; }
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 86400, urgency: "high" } // v223: band app ko foran jagao
      );
      sent++;
    } catch (e) {
      failed++;
      if (e && (e.statusCode === 410 || e.statusCode === 404)) { // v224: 404 bhi dead sub hai
        expired++;
        await deleteSub(s.id);
      }
    }
  }));
  return { sent: sent, failed: failed, expired: expired, fcmSent: fcmSent, fcmFailed: fcmFailed, fcmSkipped: fcmSkipped, subscribed: true };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  if (!SUPABASE_URL || !SERVICE_KEY) return json(res, 500, { error: "server_not_configured" });

  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return json(res, 401, { error: "missing_token" });

  let sender = null;
  try {
    const r = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + token }
    });
    if (!r.ok) return json(res, 401, { error: "bad_token" });
    sender = await r.json();
  } catch (e) {
    return json(res, 502, { error: "auth_check_failed" });
  }
  if (!sender || !sender.id) return json(res, 401, { error: "bad_token" });

  let body = {};
  try { body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {}); } catch (e) { body = {}; }
  const recipientId = String(body.recipientId || "");
  const title = String(body.title || "Easy Khata").slice(0, 80);
  const text = String(body.body || "A new record arrived.").slice(0, 200);
  // v75: txnId — jis record par push bheja ja raha hai. Dedupe + pinned
  // recent-record check ke liye zaroori hai (aik record → aik push).
  const txnId = String(body.txnId || "");
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  // recipientId is interpolated into a PostgREST filter expression below.
  // Accept only canonical UUID-shaped auth user IDs to prevent filter injection.
  if (!uuidRe.test(recipientId) || recipientId === sender.id) {
    return json(res, 400, { error: "bad_recipient" });
  }
  // v199: kind "remind" — dost ki profile wali ghanti. Is mein na txnId
  // hota hai na recent record: sender sirf recipient ko balance yaad
  // dilata hai. JWT + recipient checks upar wale hi lagte hain. Row
  // service-role key se insert hoti hai (client-side insert RLS rokta
  // hai — v198 ka bug), phir wahi push path chalta hai (band-app FCM
  // bhi — v198 mein triggerPush(null txn) hamesha 400 deta tha).
  if (String(body.kind || "") === "remind") {
    // Anti-spam: is sender ki unread yaad-dihani pehle se ho to dobara na bhejo.
    let hasUnread = false;
    try {
      const r = await fetch(
        SUPABASE_URL + "/rest/v1/khata_notifications?select=id&user_id=eq." + encodeURIComponent(recipientId) + "&actor_id=eq." + encodeURIComponent(sender.id) + "&kind=eq.remind&is_read=eq.false&limit=1",
        { headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY } }
      );
      if (r.ok) { const rows = await r.json(); hasUnread = Array.isArray(rows) && rows.length > 0; }
    } catch (e) { hasUnread = false; }
    if (hasUnread) return json(res, 200, { sent: 0, reason: "already_sent" });
    // In-app row (service-role key — RLS block nahi karta). remind-cron
    // wahi shape insert karta hai (user_id, actor_id, kind, title, body).
    let inserted = false;
    try {
      const r = await fetch(SUPABASE_URL + "/rest/v1/khata_notifications", {
        method: "POST",
        headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ user_id: recipientId, actor_id: sender.id, kind: "remind", title: title, body: text })
      });
      inserted = r.ok;
    } catch (e) { inserted = false; }
    if (!inserted) return json(res, 500, { error: "insert_failed" });
    const out = await deliverPush(recipientId, title, text, "easy-khata-remind-" + sender.id);
    return json(res, 200, { sent: out.sent, failed: out.failed, expired: out.expired, fcmSent: out.fcmSent, fcmFailed: out.fcmFailed, fcmSkipped: out.fcmSkipped, reason: "sent" });
  }
  if (!uuidRe.test(txnId)) return json(res, 400, { error: "bad_txn" });

  // Verify: YEHI record abhi (last 5 min) sender ne banaya ho aur
  // recipient us ka aik fareeq ho. Pehle sender ka fareeq hona bhi
  // zaroori tha — admin kisi aur ke liye record banaye to woh fareeq
  // nahi hota aur check fail ho jata tha (admin-add notifications isi
  // liye kabhi nahi gayi theen). Abuse ab bhi band hai: sirf apne banaye
  // hue record par, sirf us ke fareeq ko, 5 min ke andar.
  // v224: window 5 min se 7 din — offline record outbox se ghanton/dinon
  // baad sync hota hai aur us ka created_at asal (purana) waqt hota hai,
  // is liye 5-min check par band-app notification kabhi nahi jata tha.
  // Spam ab bhi band hai: neeche check hai ke is record ki notification
  // pehle se bani ho to dobara push nahi jayega.
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const q = new URLSearchParams({
    select: "id",
    id: "eq." + txnId,
    created_at: "gte." + since,
    created_by: "eq." + sender.id,
    or: "(payer_id.eq." + recipientId + ",receiver_id.eq." + recipientId + ")",
    limit: "1"
  });
  let recent = false;
  try {
    const r = await fetch(SUPABASE_URL + "/rest/v1/khata_transactions?" + q.toString(), {
      headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY }
    });
    if (r.ok) { const rows = await r.json(); recent = Array.isArray(rows) && rows.length > 0; }
  } catch (e) { recent = false; }
  if (!recent) return json(res, 403, { error: "no_recent_record" });
  // v224: is record ki in-app notification pehle se hai to push dobara
  // nahi (7-din window mein purane record par baar baar push rokne ke liye).
  try {
    const r = await fetch(
      SUPABASE_URL + "/rest/v1/khata_notifications?select=id&txn_id=eq." + encodeURIComponent(txnId) + "&user_id=eq." + encodeURIComponent(recipientId) + "&limit=1",
      { headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY } }
    );
    if (r.ok) { const rows = await r.json(); if (Array.isArray(rows) && rows.length) return json(res, 200, { sent: 0, reason: "already_notified" }); }
  } catch (e) { /* check fail ho to push phir bhi bhejo */ }
  // Dedupe sirf tab mark karo jab record verify ho gaya ho — warna aik
  // ghalat/early call asli retry ko bhi rok deta.
  if (alreadyNotified(sender.id + ":" + txnId)) return json(res, 200, { sent: 0, reason: "already_notified" });

  // v200: in-app row bhi server se — client-side insert (sendNotif) RLS
  // rokta tha, is liye record-save ki in-app notification kabhi nahi
  // banti thi. Row fail ho to bhi push bhejo — push asal delivery hai.
  const kindAllowed = ["record", "settle", "admin"];
  const rowKind = kindAllowed.indexOf(String(body.kind || "")) !== -1 ? String(body.kind) : "record";
  let rowInserted = false;
  try {
    const r = await fetch(SUPABASE_URL + "/rest/v1/khata_notifications", {
      method: "POST",
      headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: recipientId, actor_id: sender.id, txn_id: txnId, kind: rowKind, title: title, body: text })
    });
    rowInserted = r.ok;
  } catch (e) { rowInserted = false; }

  // Push bhejo (shared helper — v199 remind mode bhi yahi use karta hai).
  const out = await deliverPush(recipientId, title, text, "easy-khata-" + txnId);
  if (!out.subscribed) return json(res, 200, { sent: 0, reason: "recipient_not_subscribed", rowInserted: rowInserted });
  return json(res, 200, { sent: out.sent, failed: out.failed, expired: out.expired, fcmSent: out.fcmSent, fcmFailed: out.fcmFailed, fcmSkipped: out.fcmSkipped, rowInserted: rowInserted });
}
