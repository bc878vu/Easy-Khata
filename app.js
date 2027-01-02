/* Easy Khata — food money ledger.
   Vanilla JS + Supabase (GoTrue auth + PostgREST), the proven pattern
   from Diesel Converter. No framework, no eval. */
(function () {
  "use strict";
  var cfg = window.EASY_KHATA_CONFIG || {};
  var API = cfg.SUPABASE_URL;
  var ANON = cfg.SUPABASE_ANON_KEY;
  var SESSION_KEY = "easykhata_auth";
  var ADMIN_EMAIL = cfg.ADMIN_EMAIL || "";
  var APP_URL = "https://easy-khata-asad2327s-projects.vercel.app";
  // v21: share messages mein ab DIRECT app URL — is.gd short link se WhatsApp
  // par koi preview nahi banta tha aur user ke phone par link kaam bhi nahi kar
  // raha tha; direct URL + index.html ke OG tags se ab preview card banta hai.
  var APP_SHORT_URL = APP_URL;

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function todayLocal() {
    var d = new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function dateToISO(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function parseISODate(iso) {
    var p = String(iso || "").split("-");
    if (p.length !== 3) return null;
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    return isNaN(d.getTime()) ? null : d;
  }
  // v87: recurring — agla occurrence STRICTLY after fromISO (aaj ki date
  // bhi agle period mein jati hai, taake aaj ka record dobara na bane).
  // monthly: day_value 1-28 (mahine ki tareekh); weekly: ISO weekday 1 Mon..7 Sun.
  function nextRecurringDate(freq, day, fromISO) {
    var from = parseISODate(fromISO) || new Date();
    if (freq === "weekly") {
      var iso = from.getDay() === 0 ? 7 : from.getDay();
      var diff = (day - iso + 7) % 7;
      if (diff === 0) diff = 7;
      return dateToISO(new Date(from.getFullYear(), from.getMonth(), from.getDate() + diff));
    }
    var cand = new Date(from.getFullYear(), from.getMonth(), day);
    if (cand <= from) cand = new Date(from.getFullYear(), from.getMonth() + 1, day);
    return dateToISO(cand);
  }
  // v87: deterministic txn id (rule + due date) — due check dobara chale ya
  // response kho jaye to bhi wahi id banti hai; POST 409 = pehle hi bana hua.
  function hash32(str, seed) {
    var h1 = seed >>> 0, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var s1 = (h2 >>> 0).toString(16), s2 = (h1 >>> 0).toString(16);
    while (s1.length < 8) s1 = "0" + s1;
    while (s2.length < 8) s2 = "0" + s2;
    return s1 + s2;
  }
  function recurringDueId(ruleId, dueISO) {
    var a = hash32(ruleId + "|" + dueISO, 0xdeadbeef);
    var b = hash32(dueISO + "|" + ruleId, 0x9e3779b9);
    return a.slice(0, 8) + "-" + a.slice(8, 12) + "-5" + a.slice(13, 16) + "-8" + b.slice(0, 3) + "-" + b.slice(3, 15);
  }
  function moneyToMinor(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.round((n + Number.EPSILON) * 100);
  }
  function moneyFromMinor(value) {
    return (Number(value) || 0) / 100;
  }
  // v209: poora rupee — decimal/paisa kabhi save ya dikhaya nahi jata.
  // round-half-up: 100.50 -> 101, 113.34 -> 113, 686.67 -> 687.
  function roundRs(n) {
    var v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.round(v);
  }
  function fmtRs(n) {
    var v = roundRs(moneyFromMinor(moneyToMinor(n)));
    return "Rs " + v.toLocaleString("en-US");
  }
  function fmtDate(iso) {
    if (!iso) return "";
    var p = String(iso).slice(0, 10).split("-");
    if (p.length !== 3) return iso;
    return p[2] + "-" + p[1] + "-" + p[0];
  }
  function fmtDateLong(iso) {
    if (!iso) return "";
    var p = String(iso).slice(0, 10).split("-");
    if (p.length !== 3) return iso;
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return Number(p[2]) + " " + months[Number(p[1]) - 1] + " " + p[0];
  }
  function monthName(iso) {
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    var p = String(iso || "").slice(0, 7).split("-");
    if (p.length < 2) return "";
    return months[Number(p[1]) - 1] + " " + p[0];
  }
  /* Pakistani number to WhatsApp format: 03001234567 -> 923001234567 */
  function normPhone(raw) {
    var d = String(raw || "").replace(/\D/g, "");
    if (d.indexOf("92") === 0 && d.length === 12) return d;
    if (d.charAt(0) === "0" && d.length === 11) return "92" + d.slice(1);
    if (d.length === 10 && d.charAt(0) === "3") return "92" + d;
    return "";
  }
  function waLink(phone, text) {
    return "https://wa.me/" + normPhone(phone) + "?text=" + encodeURIComponent(text);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); resolve(); } catch (e) { reject(e); }
      document.body.removeChild(ta);
    });
  }

  /* ---------- session ---------- */
  var session = null;
  try {
    var stored = window.localStorage.getItem(SESSION_KEY);
    if (stored) session = JSON.parse(stored);
  } catch (e) { session = null; }
  function saveSession(s) {
    var previousId = session && session.user ? session.user.id : "";
    session = s || null;
    var nextId = session && session.user ? session.user.id : "";
    setUserScopedStorage(nextId);
    if (previousId !== nextId) {
      workspaces = []; currentWorkspaceId = ""; profiles = []; txns = []; myContacts = []; hiddenTxnIds = {};
      try { teardownRealtime(); } catch (e) {}
    }
    try {
      if (s) window.localStorage.setItem(SESSION_KEY, JSON.stringify(s));
      else window.localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }
  function myId() {
    // v24: guest mode mein "me" = local guest id — saara render/share/balance
    // code isi par chalta hai, is liye guest ledger bina kisi server call ke
    // wahi UI use karta hai jo logged-in mode mein chalta hai.
    return guestMode ? guestMeId : (session && session.user ? session.user.id : "");
  }
  function isAdmin() {
    return !!ADMIN_EMAIL && session && session.user && session.user.email === ADMIN_EMAIL;
  }
  function myName() {
    if (guestMode) return guestMeName || tr("Aap");
    if (!session || !session.user) return "";
    var m = session.user.user_metadata || {};
    return m.full_name || session.user.email || "";
  }
  function authToken() { return session && session.access_token ? session.access_token : ANON; }

  /* ---------- Supabase helpers ---------- */
  function fetchWithTimeout(url, options, timeoutMs) {
    options = options || {};
    var controller = window.AbortController ? new window.AbortController() : null;
    if (controller) options.signal = controller.signal;
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (controller) { try { controller.abort(); } catch (e) {} }
        if (!settled) { settled = true; reject(new Error("request-timeout")); }
      }, timeoutMs || 12000);
      fetch(url, options).then(function (response) {
        if (settled) return;
        settled = true; clearTimeout(timer); resolve(response);
      }, function (error) {
        if (settled) return;
        settled = true; clearTimeout(timer); reject(error);
      });
    });
  }

  // v136: slow-link budget — user ke link par data rate ~0.15 KB/s hai; 12s
  // mein ek chhota Supabase jawab bhi poora nahi aata (TLS + headers hi
  // ~2-4 KB hain). Retry aur outbox/switch jaise aham calls ko 25s do.
  // v137: auth calls (login/signup/refresh/forgot) bhi isi budget par —
  // 12s par slow link par login hi timeout ho jata tha ("Internet
  // connection nahi mil raha" — user ke 18 Nov 20:56 wale screenshot ka error).
  // v138: auth ko 60s do — user ka link 0.07 KB/s tak gir gaya hai (18 Nov
  // 21:22 screenshot); 25s mein sirf ~1.75 KB aata hai, TLS handshake hi
  // poora nahi hota, is liye v137 ka auto-retry bhi fail ho gaya. 60s mein
  // 0.15 KB/s par ~9 KB aata hai — TLS + auth POST ke liye kaafi. Data path
  // (sb retry/flush/probe) 25s par hi rehta hai — sirf auth 60s par hai.
  var SLOW_TIMEOUT_MS = 25000;
  var AUTH_TIMEOUT_MS = 60000;
  // v139: login screen par version stamp — yahi aik source of truth hai;
  // index.html mein "v139" sirf fallback hai, showAuth() isay set karta hai.
  var APP_VERSION = "v263";
  function authCall(path, body) {
    return fetchWithTimeout(API + "/auth/v1" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": ANON,
        "Authorization": "Bearer " + ANON
      },
      body: JSON.stringify(body || {})
    }, AUTH_TIMEOUT_MS).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; }); });
  }
  // v263: local-only fields (_splitNorm, _crossWorkspace, split_detail)
  // kabhi Supabase table ko na jayein. Optimistic row render hote hi
  // normalizeSplitTxn us par _splitNorm laga deta tha aur wahi object
  // POST body ban kar "Could not find the '_splitNorm' column" error
  // deta tha (Boss screenshot 2 Jan 2027). Har table write (sb),
  // queueOp aur outbox load/save par body saaf hoti hai — purane
  // queued ops bhi flush par khud saaf ho kar save ho jate hain.
  function cleanDbBody(body) {
    if (Array.isArray(body)) return body.map(cleanDbBody);
    if (!body || typeof body !== "object") return body;
    var out = {};
    Object.keys(body).forEach(function (k) {
      if (k.charAt(0) === "_" || k === "split_detail") return;
      out[k] = body[k];
    });
    return out;
  }
  function cleanQueuedOps(ops) {
    (ops || []).forEach(function (o) { if (o && o.body) o.body = cleanDbBody(o.body); });
    return ops;
  }
  function sb(path, opts) {
    opts = opts || {};
    var method = String(opts.method || "GET").toUpperCase();
    // RPC params (p_*) waise ke waise; sirf table insert/update saaf.
    if (method !== "GET" && opts.body && String(path).indexOf("rpc/") !== 0) {
      opts = Object.assign({}, opts, { body: cleanDbBody(opts.body) });
    }
    var headers = {
      "apikey": ANON,
      "Authorization": "Bearer " + authToken(),
      "Content-Type": "application/json"
    };
    if (opts.prefer) headers["Prefer"] = opts.prefer;
    if (opts.range) {
      headers["Range-Unit"] = "items";
      headers["Range"] = opts.range;
    }
    function request(budgetMs) {
      return fetchWithTimeout(API + "/rest/v1/" + path, {
        method: method, headers: headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined
      }, opts.timeoutMs || budgetMs || (navigator.onLine ? 12000 : 6000)).then(function (r) {
        lastNetworkResponseAt = Date.now();
        // v68: server ne jawab de diya = internet maujood hai. Agar badge
        // laga hua tha to abhi hatao (pehle sirf online event ya agle
        // loadAll par hat-ta tha — slow connection par atak jata tha).
        // v136: reason bhi saaf karo (warna badge "Slow internet" par atka rehta).
        if (r.ok) { var wasOffline = offlineMode; offlineMode = false; offlineReason = ""; if (wasOffline) { stopOfflineRecheck(); renderOffline(); } }
        return r.text().then(function (t) {
          var j = null;
          try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
          return { ok: r.ok, status: r.status, body: j, raw: t };
        });
      });
    }
    function wait(ms) { return new Promise(function(resolve){setTimeout(resolve,ms);}); }
    function refreshOnce() {
      if (!session || !session.refresh_token) return Promise.resolve(false);
      return authCall("/token?grant_type=refresh_token",{refresh_token:session.refresh_token}).then(function(res){
        if(!res.ok||!res.body||!res.body.access_token)return false;
        if(!res.body.user&&session.user)res.body.user=session.user;
        saveSession(res.body);
        headers.Authorization="Bearer "+authToken();
        return true;
      });
    }
    function run(authRetried,networkAttempt) {
      // v136: retry ko lamba budget (25s) — pehla attempt 12s par timeout ho
      // to dobara wahi 12s dena slow link par bekaar hai.
      return request(networkAttempt ? SLOW_TIMEOUT_MS : undefined).then(function(res){
        if(res.status===401&&!authRetried&&session&&session.refresh_token){
          return refreshOnce().then(function(ok){return ok?run(true,networkAttempt):res;});
        }
        if(method==="GET"&&(res.status>=500)&&networkAttempt<1){
          return wait(400*(networkAttempt+1)).then(function(){return run(authRetried,networkAttempt+1);});
        }
        return res;
      }).catch(function(err){
        var transient=err&&(err.name==="TypeError"||err.message==="request-timeout"||/failed to fetch|networkerror|network request failed|load failed/i.test(String(err.message||"")));
        if(method==="GET"&&transient&&networkAttempt<1){
          return wait(450*(networkAttempt+1)).then(function(){return run(authRetried,networkAttempt+1);});
        }
        throw err;
      });
    }
    return run(false,0);
  }

  /* ---------- state ---------- */
  var profiles = [];   // Current workspace people only (RLS scoped)
  var workspaces = [];
  var currentWorkspaceId = "";
  var workspaceInviteBusy = false;
  var txns = [];       // {id, payer_id, receiver_id, amount, note, txn_date, created_by, created_at}
  var txnFullSyncAt = 0; // v86: aakhri FULL txn sync (ms) — delta sync ka 24h bound
  var recurringRules = []; // v87: is workspace ke recurring rules (khata_recurring)
  var recurringDueRunning = false; // v87: due check aik waqt mein aik dafa
  // v24.11: per-user hidden records — Delete kabhi real DELETE nahi karta.
  // Har user ke apne hidden ids (khata_txn_hidden table) — sirf us ki apni
  // history se record hat-ta hai, doosre dost ko koi fark nahi parta.
  var hiddenTxnIds = {}; // {txnId: true}
  function visibleTxns() { normalizeSplitTxns(txns); return txns.filter(function (t) { return !hiddenTxnIds[t.id]; }); }
  // Balance ledger is independent from history visibility: hiding a row only
  // removes it from the history UI, never from balances or friend totals.
  function balanceTxns() { return txns; }
  var adminUsers = []; // admin_list_users RPC rows {id, name, email, phone, created_at, blocked, records}
  var adminDeletedIds = {}; // v258: deleted (deactivated) user ids — server marker, list se hamesha bahar
  var adminWorkspaces = [];
  var adminWorkspaceMembers = [];
  var lastMemberRows = []; // v80: members modal ki aakhri fetch (search local filter ke liye)
  var memberSearchQ = "";
  var memberRoleFilter = ""; // v95: members modal role filter (all/owner/admin/accountant/staff/viewer)
  var adminCommunityMemberShown = 20; // v80: admin member list — pehle 20, phir Show more
  var adminUserShown = 20; // v81: admin user list — pehle 20, phir Show more
  var adminCommunityShown = 20; // v81: admin group list — pehle 20, phir Show more
  var adminEditingWorkspace = null;
  var adminCurrentUser = null;
  var adminUserSearchText = "";
  var adminUserStatusFilter = "all";
  var adminUserSortMode = "recent";
  var dbReady = false;
  var authMode = "login";
  var editingId = null;
  var txnSearchText = "";
  var txnFilterPerson = "";
  var txnFromDate = "";
  var txnToDate = "";
  var splitMode = false;
  var addForPersonId = null; // v218: detail se aaya dost — split mein bhi pehle se tick
  var myPhone = "";
  var detailPersonId = null;
  var peopleSearchText = "";

  /* ---------- offline mode + sync (v22) ----------
     Internet na ho to data localStorage mein save hota hai aur app poori
     tarah offline chalti hai; online hote hi outbox sync ho jata hai.
     Admin kaam (RPCs) online-only hain — un ke liye internet chahiye. */
  var offlineMode = false;
  var offlineReason = "";   // v136: "timeout" | "server" | "offline" — badge sach bole
  var lastNetworkResponseAt = 0;
  var syncing = false;       // flushOutbox guard (ek waqt mein aik sync)
  var flushRetryTimer = null; // v136: flush fail ho to 20s baad dobara try karein
  var CACHE_KEY = "easykhata_cache_v1_anonymous";
  var OUTBOX_KEY = "easykhata_outbox_v1_anonymous";
  var ACTIVE_WS_KEY = "easykhata_active_workspace_v1_anonymous";
  function workspaceCacheKey(workspaceId) {
    return CACHE_KEY + "_ws_" + String(workspaceId || "default");
  }
  function setUserScopedStorage(userId) {
    var uid = userId || "anonymous";
    CACHE_KEY = "easykhata_cache_v1_" + uid;
    OUTBOX_KEY = "easykhata_outbox_v1_" + uid;
    ACTIVE_WS_KEY = "easykhata_active_workspace_v1_" + uid;
    if (!userId) return;
    try {
      if (!window.localStorage.getItem(CACHE_KEY)) {
        var legacy = window.localStorage.getItem("easykhata_cache_v1");
        var parsed = legacy ? JSON.parse(legacy) : null;
        if (parsed && Array.isArray(parsed.profiles) && parsed.profiles.some(function (p) { return p.id === userId; })) {
          window.localStorage.setItem(CACHE_KEY, JSON.stringify(parsed));
        }
      }
      if (!window.localStorage.getItem(OUTBOX_KEY)) {
        var oldOps = JSON.parse(window.localStorage.getItem("easykhata_outbox_v1") || "[]");
        if (Array.isArray(oldOps) && oldOps.length) {
          var mine = oldOps.filter(function (o) {
            var b = o && o.body || {};
            return b.created_by === userId || b.owner_id === userId || b.user_id === userId;
          });
          if (mine.length) window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(mine));
        }
      }
    } catch (e) {}
  }
  setUserScopedStorage(session && session.user ? session.user.id : "");

  /* ---------- guest mode (v24) — bina login ke personal manual hisaab ----------
     Data SIRF is device par localStorage (easykhata_guest_v1) mein rehta hai.
     Server ko kabhi kuch nahi bheja jata: na Supabase (na profiles, na
     transactions, na contacts), na /api/notify, na push subscription, na
     realtime channel. Logged-in cache (easykhata_cache_v1) aur outbox
     (easykhata_outbox_v1) se bilkul alag key hai — kabhi mix nahi hoti.
     Guest mode mein NO push, NO multi-device sync, NO admin panel,
     NO realtime, NO cloud backup (jab tak account na banayein). */
  var GUEST_KEY = "easykhata_guest_v1";
  var guestMode = false;
  var guestMeId = "";
  var guestMeName = tr("Aap");
  function loadGuestStore() {
    try {
      var raw = window.localStorage.getItem(GUEST_KEY);
      if (!raw) return null;
      var g = JSON.parse(raw);
      if (!g || typeof g !== "object" || !Array.isArray(g.contacts) || !Array.isArray(g.txns)) return null;
      return g;
    } catch (e) { return null; }
  }
  function saveGuestStore() {
    // Sirf guest mode mein — logged-in cache ko kabhi guest data nahi likhte.
    if (!guestMode) return;
    try {
      window.localStorage.setItem(GUEST_KEY, JSON.stringify({
        me: { id: guestMeId, name: guestMeName },
        contacts: myContacts, txns: txns, hidden: Object.keys(hiddenTxnIds), savedAt: Date.now(),
        recurring: recurringRules, monthlyReportSeen: monthlyReportSeen, monthlyBudget: monthlyBudget, savingsGoal: savingsGoal // v116, v117
      }));
    } catch (e) {}
  }
  function guestHasData() {
    var g = loadGuestStore();
    return !!(g && ((g.contacts && g.contacts.length) || (g.txns && g.txns.length)));
  }
  function loadGuestIntoState() {
    // Guest store -> in-memory state. Logged-in data ko kabhi nahi chhoota:
    // ye sirf guest mode mein chalta hai (loadAll / enterGuestMode se).
    var g = loadGuestStore();
    var hadMeId = !!(g && g.me && g.me.id);
    guestMeId = (g && g.me && g.me.id) || ("guest-" + newUuid());
    guestMeName = (g && g.me && g.me.name) || tr("Aap");
    profiles = [{ id: guestMeId, name: guestMeName, email: "", phone: "" }];
    // v71 PRIVACY PURGE: guest ka har apna record us se jura hota hai
    // (payer ya receiver = guest me). Jo record dono taraf se guest se na
    // jura ho, woh purani leak se account ka record hai (2026-11-08: liveReload
    // ne Business workspace ke records guest view mein daal diye the) — use
    // hamesha ke liye hata do. Aise records se bane contacts (sirf un mein
    // aane wale ids) bhi hata do. Sirf tab jab store mein me.id ho — warna
    // (kharab store) kuch na hatao, taake guest ka apna hisaab kabhi na mite.
    var allTxns = (g && g.txns) || [];
    var keptTxns = allTxns, droppedIds = {}, keptPartyIds = {};
    if (hadMeId) {
      keptTxns = allTxns.filter(function (t) { return t.payer_id === guestMeId || t.receiver_id === guestMeId; });
      allTxns.forEach(function (t) { if (t.payer_id !== guestMeId && t.receiver_id !== guestMeId) { droppedIds[t.payer_id] = true; droppedIds[t.receiver_id] = true; } });
      keptTxns.forEach(function (t) { keptPartyIds[t.payer_id] = true; keptPartyIds[t.receiver_id] = true; });
    }
    var purged = allTxns.length - keptTxns.length;
    txns = keptTxns;
    myContacts = (g && g.contacts ? g.contacts : []).map(function (c) { c.manual = true; return c; })
      .filter(function (c) { return !droppedIds[c.id] || keptPartyIds[c.id]; });
    hiddenTxnIds = {};
    (g && Array.isArray(g.hidden) ? g.hidden : []).forEach(function (id) { if (keptTxns.some(function (t) { return t.id === id; })) hiddenTxnIds[id] = true; });
    // v87: guest recurring rules — sirf woh jin mein guest shamil ho
    // (dono taraf se bahar wala rule purani leak hai, txns ki tarah hatao).
    recurringRules = ((g && g.recurring) || []).filter(function (r) { return r.payer_id === guestMeId || r.receiver_id === guestMeId; });
    monthlyReportSeen = (g && g.monthlyReportSeen) || ""; // v88
    monthlyBudget = (g && g.monthlyBudget != null) ? Number(g.monthlyBudget) : null; // v116: guest monthly budget
    savingsGoal = (g && g.savingsGoal) ? cleanSavingsGoal(g.savingsGoal) : null; // v117: guest bachat goal
    notifs = [];
    dbReady = true;
    offlineMode = false;
    if (purged > 0) saveGuestStore(); // saaf store foran persist karo taake leak dobara na dikhe
  }
  function enterGuestMode() {
    // v71 PRIVACY: guest mode mein account ka session/token/workspace bilkul
    // nahi rehna chahiye. Pehle session wipe karo (saveSession(null) memory +
    // realtime bhi saaf karta hai), phir guest store — warna visibilitychange
    // → liveReload account ka hisaab guest view mein le aata tha.
    saveSession(null);
    currentWorkspaceId = "";
    workspaces = [];
    teardownRealtime();
    stopLiveWatch(); stopMapPolling(); // v155: guest mode mein live tracking kabhi nahi
    guestMode = true;
    loadGuestIntoState();
    wizardDataReady = true; // v208: guest data sync load — wizard check ke liye tayyar
    saveGuestStore(); // pehli dafa: guest id persist ho jaye taake reload par wahi rahe
    showApp();
    renderAll();
    runRecurringDue(); // v87: guest boot par bhi due rules ke local record banein
    maybeMonthlyReport(); // v88: guest boot par bhi pichhle mahine ka report
    maybeShowPinLock(); // v78: PIN set ho to boot par lock screen (v190: pehle — taake yaad-dihani popup lock ke peeche na khule)
    maybeAutoRemind(); // v180: baaqi udhaar ki auto yaad-dihani (guest boot — loadAll yahan nahi chalta; lock khula ho to popup is dafa skip)
  }
  // v24.1: reload par bhi seedha guest mode (saved hisaab ho ya naya) —
  // enterGuestMode() saved store ho to wahi load karta hai, warna naya
  // guest id banata hai. Login screen sirf navbar icon se khulti hai.
  function newUuid() {
    try {
      if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    } catch (e) {}
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      var v = c === "x" ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }
  function loadOutbox() {
    try {
      var raw = window.localStorage.getItem(OUTBOX_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      // v263: purane queued ops ki body bhi yahin saaf — stuck record
      // flush par _splitNorm ke baghair save ho jayega.
      return Array.isArray(arr) ? cleanQueuedOps(arr) : [];
    } catch (e) { return []; }
  }
  function saveOutbox(ops) {
    try {
      window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(cleanQueuedOps(ops || [])));
      renderOffline();
      return true;
    } catch (e) {
      try { console.error("Easy Khata: offline queue could not be saved", e); } catch (e2) {}
      setTxnMsg(tr("Phone mein jagah kam hai. Kuch space khaali karke dobara try karein."), false);
      renderOffline();
      return false;
    }
  }
  function queueOp(op) {
    if (op && op.body) op = Object.assign({}, op, { body: cleanDbBody(op.body) }); // v263
    var ops = loadOutbox();
    // Do not silently cap/drop old ledger operations. Browser storage quota
    // errors are surfaced by saveOutbox and existing queue contents stay intact.
    ops.push(op);
    return saveOutbox(ops);
  }
  function saveCache() {
    if (guestMode || !profiles || !profiles.length || !currentWorkspaceId) return;
    try {
      var fullAt = txnFullSyncAt;
      if (!fullAt) { var prev = loadCache(currentWorkspaceId); if (prev && prev.txnFullSyncAt) fullAt = prev.txnFullSyncAt; }
      var payload = {
        profiles: profiles, txns: txns.filter(function(t){return !t._crossWorkspace;}), contacts: myContacts, notifs: notifs,
        workspaces: workspaces, hidden: Object.keys(hiddenTxnIds), workspaceId: currentWorkspaceId, savedAt: Date.now(), txnFullSyncAt: fullAt || 0,
        recurring: recurringRules, monthlyReportSeen: monthlyReportSeen
      };
      window.localStorage.setItem(workspaceCacheKey(currentWorkspaceId), JSON.stringify(payload));
      window.localStorage.setItem(ACTIVE_WS_KEY, currentWorkspaceId);
      // v75: legacy CACHE_KEY par dobara NAHI likhte — sirf parhte hain
      // (loadCache fallback, one-time migration). Har save par poora payload
      // 3 dafa stringify karna bekaar tha; ab 1 dafa.
    } catch (e) {
      try { console.warn("Easy Khata: workspace cache could not be saved", e); } catch (e2) {}
    }
  }
  function loadCache(workspaceId) {
    try {
      var wanted = workspaceId || window.localStorage.getItem(ACTIVE_WS_KEY) || "";
      var raw = wanted ? window.localStorage.getItem(workspaceCacheKey(wanted)) : null;
      if (!raw) raw = window.localStorage.getItem(CACHE_KEY); // legacy cache migration
      if (!raw) return null;
      var c = JSON.parse(raw);
      if (!c || !Array.isArray(c.profiles) || !Array.isArray(c.txns)) return null;
      if (wanted && c.workspaceId && c.workspaceId !== wanted) return null;
      return c;
    } catch (e) { return null; }
  }
  // Pending insert hata dein (server par kabhi gaya hi nahi) — delete/update op nahi chahiye.
  function removePendingInsert(table, id) {
    var ops = loadOutbox();
    var kept = [], removed = false;
    ops.forEach(function (o) {
      if (o.op === "insert" && o.table === table && o.id === id) removed = true;
      else kept.push(o);
    });
    if (removed) saveOutbox(kept);
    return removed;
  }


  // v86: PIN jaisay multi-step flows mein dialog BLINK na kare — aik hi
  // dialog reuse hota hai (stayOpen): OK par band nahi hota, agla step usi
  // overlay mein content badal deta hai. Overlay steps ke darmiyan kabhi
  // hidden nahi hota, is liye na backdrop jhapakta hai, na keyboard girta
  // hai, na entrance animation dobara chalti hai.
  var appDialogCurrent = null; // khule hue dialog ke listeners (reuse par hatane ke liye)
  function shakeAppDialog() {
    var card = null;
    var a = document.querySelector("#appDialogOverlay .app-dialog");
    var p = document.querySelector("#pinLockOverlay .app-dialog");
    if (a && !$("appDialogOverlay").hidden) card = a;
    else if (p && !$("pinLockOverlay").hidden) card = p;
    else card = a || p;
    if (!card) return;
    card.classList.remove("shake");
    void card.offsetWidth;
    card.classList.add("shake");
    setTimeout(function () { card.classList.remove("shake"); }, 450);
  }
  function appDialog(message,opts){opts=opts||{};return new Promise(function(resolve){var overlay=$("appDialogOverlay"),title=$("appDialogTitle"),body=$("appDialogMessage"),input=$("appDialogInput"),cancel=$("appDialogCancel"),ok=$("appDialogOk");if(!overlay){resolve(opts.mode==="prompt"?null:false);return;}
    // Pichla stayOpen dialog abhi khula ho to us ke listeners hatao (us ka
    // promise pehle hi resolve ho chuka) — overlay band kiye baghair.
    if(appDialogCurrent){var prev=appDialogCurrent;appDialogCurrent=null;cancel.removeEventListener("click",prev.onCancel);ok.removeEventListener("click",prev.onOk);overlay.removeEventListener("click",prev.onBackdrop);document.removeEventListener("keydown",prev.onKey);if(prev.onInput)input.removeEventListener("input",prev.onInput);}
    title.textContent=opts.title||"Easy Khata";body.textContent=String(message||"");input.hidden=opts.mode!=="prompt";input.value=opts.value==null?"":String(opts.value);input.placeholder=opts.placeholder||"";input.type=opts.inputType||"text";input.classList.toggle("pin-masked",!!opts.masked);input.inputMode=opts.inputmode||"";input.maxLength=opts.maxlength?opts.maxlength:524288;
    input.autocomplete=opts.autocomplete||"off";cancel.hidden=opts.mode==="notice";cancel.textContent=opts.cancelText||tr("Cancel");ok.textContent=opts.okText||(opts.mode==="notice"?tr("OK"):opts.mode==="prompt"?tr("Save"):tr("Continue"));overlay.hidden=false;document.body.classList.add("dialog-open");backPush({kind:"appDialog"});var settled=false; // v213: back par dialog band ho (cancel)
    function teardown(){if(!appDialogCurrent)return;var cur=appDialogCurrent;appDialogCurrent=null;cancel.removeEventListener("click",cur.onCancel);ok.removeEventListener("click",cur.onOk);overlay.removeEventListener("click",cur.onBackdrop);document.removeEventListener("keydown",cur.onKey);if(cur.onInput)input.removeEventListener("input",cur.onInput);}
    function finish(value){if(settled)return;settled=true;backRemoveKind("appDialog");overlay.hidden=true;document.body.classList.remove("dialog-open");teardown();resolve(value);}
    function onCancel(){finish(opts.mode==="prompt"?null:false);}
    function onOk(){var v=opts.mode==="prompt"?input.value:true;if(opts.stayOpen){resolve(v);return;}finish(v);}
    function onBackdrop(e){if(e.target===overlay&&opts.dismissible!==false)onCancel();}
    function onKey(e){if(e.key==="Escape"&&opts.dismissible!==false)onCancel();if(e.key==="Enter"&&opts.mode==="prompt"&&document.activeElement===input){e.preventDefault();onOk();}}
    var onInput=null;
    if(opts.autoSubmitLength&&opts.mode==="prompt"){onInput=function(){if((input.value||"").length>=opts.autoSubmitLength)onOk();};input.addEventListener("input",onInput);}
    appDialogCurrent={onOk:onOk,onCancel:onCancel,onBackdrop:onBackdrop,onKey:onKey,onInput:onInput};
    cancel.addEventListener("click",onCancel);ok.addEventListener("click",onOk);overlay.addEventListener("click",onBackdrop);document.addEventListener("keydown",onKey);setTimeout(function(){(opts.mode==="prompt"?input:ok).focus();},30);});}
  function appConfirm(message,opts){return appDialog(message,Object.assign({mode:"confirm",title:tr("Confirm action")},opts||{}));}
  // v240 (Boss order 21 Dec 19:39: "koi b km Krny SE double confirmation
  // lazmi ho"): har DELETE / destructive kaam par DO-step confirmation —
  // pehle aam confirm, phir "Pakka delete? Wapis nahi ayega" wala doosra
  // confirm. Dono steps aik hi dialog mein (stayOpen, blink nahi). Kisi
  // step par Cancel = kaam bilkul nahi hota. Normal add/save par nahi.
  function doubleConfirmSteps(ask, first, second) {
    // Pure flow (extraction-safe): ask(step)->Promise<bool>.
    return Promise.resolve(ask(first)).then(function (ok1) {
      if (!ok1) return false;
      return Promise.resolve(ask(second)).then(function (ok2) { return !!ok2; });
    });
  }
  function appConfirmDouble(message, opts, secondMessage) {
    opts = opts || {};
    var second = secondMessage || tr("Pakka delete karein? Ye wapis nahi ayega.");
    return doubleConfirmSteps(function (step) {
      if (step === 1) return appDialog(message, Object.assign({}, opts, { mode: "confirm", title: opts.title || tr("Confirm action"), stayOpen: true }));
      return appDialog(second, Object.assign({}, opts, { mode: "confirm", title: tr("Pakka delete karein?"), okText: tr("Haan, pakka delete karein"), cancelText: opts.cancelText || tr("Wapas") }));
    }, 1, 2);
  }
  function appPrompt(message,value,opts){return appDialog(message,Object.assign({mode:"prompt",title:tr("Enter details"),value:value},opts||{}));}

  function profileName(id) {
    for (var i = 0; i < profiles.length; i++) {
      if (profiles[i].id === id) return profiles[i].name || profiles[i].email || tr("Unknown");
    }
    for (var j = 0; j < myContacts.length; j++) {
      if (myContacts[j].id === id) return myContacts[j].name || tr("Unknown");
    }
    return id === myId() ? myName() : tr("Naam nahi mila");
  }

  function partyNameMarkup(id) {
    var name = "";
    for (var i = 0; i < profiles.length; i++) {
      if (profiles[i].id === id) { name = profiles[i].name || profiles[i].email || ""; break; }
    }
    if (!name) {
      for (var j = 0; j < myContacts.length; j++) {
        if (myContacts[j].id === id) { name = myContacts[j].name || ""; break; }
      }
    }
    if (!name && id === myId()) name = myName();
    return name ? esc(name) : '<button class="btn-danger" type="button" data-missing-name="' + esc(id) + tr('">Naam set karein</button>');
  }
  async function saveMissingPartyName(id) {
    if (!id || !myId()) return;
    var name = await appPrompt(tr("Is record mein is shakhs ka asal naam likhein:"), "", {title:tr("Contact name")});
    if (name === null) return;
    name = name.trim();
    if (!name) { setTxnMsg(tr("Naam khali nahi ho sakta."), false); return; }
    if (name.length > 80) { setTxnMsg(tr("Naam 80 haroof se chhota rakhein."), false); return; }
    // v154: per-workspace row — naya UUID + linked_profile_id (party id).
    // id = party id wali purani design doosri workspace mein 409 deti thi
    // (khata_contacts.id PRIMARY KEY — wohi bug jo Add-friend mein tha).
    var contact = { id: newUuid(), owner_id: myId(), workspace_id: currentWorkspaceId, name: name, phone: null, linked_profile_id: id, manual: true, created_at: new Date().toISOString() };
    if (guestMode) {
      myContacts = myContacts.filter(function (x) { return x.id !== id && x.linked_profile_id !== id; });
      myContacts.push(contact);
      saveGuestStore();
      renderAll();
      setTxnMsg(tr("Naam save ho gaya — ab har record mein yehi naam nazar aayega."), true);
      return;
    }
    function applyName() {
      myContacts = myContacts.filter(function (x) { return x.id !== id && x.linked_profile_id !== id; });
      myContacts.push(contact);
      saveCache();
      renderAll();
      setTxnMsg(tr("Naam save ho gaya — ab har record mein yehi naam nazar aayega."), true);
    }
    sb("khata_contacts", { method: "POST", prefer: "return=minimal", body: { id: contact.id, owner_id: myId(), workspace_id: currentWorkspaceId, name: name, phone: null, linked_profile_id: id } })
      .then(function (res) {
        if (!res.ok) { setTxnMsg(tr("Naam save nahi hua. Dobara try karein."), false); return; }
        applyName();
      }).catch(function () { setTxnMsg(tr("Naam save nahi hua — internet check karein."), false); });
  }
  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    var a = parts[0].charAt(0);
    var b = parts.length > 1 ? parts[parts.length - 1].charAt(0) : "";
    return (a + b).toUpperCase();
  }
  function fmtTime(ts) {
    try {
      var d = new Date(ts);
      if (isNaN(d.getTime())) return "";
      var h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0");
      var ap = h >= 12 ? "PM" : "AM";
      var hh = h % 12; if (hh === 0) hh = 12;
      return hh + ":" + m + " " + ap;
    } catch (e) { return ""; }
  }
  // v212: peopleMap aik renderAll pass mein 4 dafa chalta tha (renderSummary,
  // renderPeople + 2 aur jagah) — har dafa poore txns par aggregation. Cache
  // SIRF aik synchronous renderAll pass ke andar zinda rehta hai (try/finally
  // mein band hota hai) — is liye kabhi stale balance nahi dikha sakta: pass
  // khatam hote hi cache mita diya jata hai, aur pass ke bahar har call
  // dobara compute karti hai.
  var _pmCache = null, _pmActive = false;
  function peopleMap() {
    if (_pmActive && _pmCache) return _pmCache;
    // Shared per-person totals (given/taken + first/last transaction date).
    var me = myId();
    var map = {};
    profiles.forEach(function (p) {
      // v24.4: avatar_url bhi map karo — warna DOST list mein pic kabhi nahi
      // dikhti (peopleMap avatar_url drop kar deta tha, is liye renderPeople
      // ko hamesha undefined milta tha aur sirf initials dikhte the).
      if (p.id !== me) map[p.id] = { name: p.name || p.email, phone: p.phone || "", avatar_url: p.avatar_url || null, givenMinor: 0, takenMinor: 0, given: 0, taken: 0, net: 0, first: null, last: null };
    });
    myContacts.forEach(function (c) {
      // v154: per-workspace linked row (Add-friend/card add, nayi design) —
      // row ki id aik naya UUID hai, profile linked_profile_id mein hai.
      // Profile ki entry mein merge karo (photo/phone/role barkarar, naam
      // override, friend=true) — bilkul waisa hi jaisa purani id=profile-id
      // rows ke liye neeche hota hai. Profile load na hui ho to bhi profile
      // id ki entry banao taake ledger (profile ids se) is se jur sake.
      var linkId = c.linked_profile_id || null;
      if (linkId) {
        var exL = map[linkId];
        if (exL) {
          if (c.name) exL.name = c.name;
          if (c.credit_limit != null && !isNaN(c.credit_limit)) exL.credit_limit = Number(c.credit_limit);
          exL.friend = true;
        } else {
          map[linkId] = { name: c.name || tr("Unknown"), phone: "", avatar_url: null, givenMinor: 0, takenMinor: 0, given: 0, taken: 0, net: 0, first: null, last: null, friend: true, credit_limit: (c.credit_limit == null ? null : Number(c.credit_limit)) };
        }
        return;
      }
      if (map[c.id]) {
        // v147: contact row jis ki id kisi profile ki id hai (rename ya
        // Add-friend) — profile ka data (photo/phone/role) barkarar rakho,
        // sirf naam override + credit limit lo. "Manual" tag nahi — ye asal
        // app user hai, manual dost nahi. Pehle yahan poora replace hota
        // tha, is liye rename karne par photo/phone gayab ho jate thay.
        var ex = map[c.id];
        if (c.name) ex.name = c.name;
        if (c.credit_limit != null && !isNaN(c.credit_limit)) ex.credit_limit = Number(c.credit_limit);
        ex.friend = true; // v147: contacts mein joda hua (Add-friend / rename)
        return;
      }
      map[c.id] = { name: c.name || tr("Unknown"), phone: c.phone || "", givenMinor: 0, takenMinor: 0, given: 0, taken: 0, net: 0, manual: true, first: null, last: null, credit_limit: (c.credit_limit == null ? null : Number(c.credit_limit)) }; // v115: dukaan credit limit
    });
    function bump(p, d) {
      if (!d) return;
      if (!p.first || d < p.first) p.first = d;
      if (!p.last || d > p.last) p.last = d;
    }
    balanceTxns().forEach(function (t) {
      var a = moneyToMinor(t.amount);
      var d = String(t.txn_date || "");
      if (t.payer_id === me && map[t.receiver_id]) { map[t.receiver_id].givenMinor += a; bump(map[t.receiver_id], d); }
      if (t.receiver_id === me && map[t.payer_id]) { map[t.payer_id].takenMinor += a; bump(map[t.payer_id], d); }
    });
    Object.keys(map).forEach(function (id) {
      map[id].given = moneyFromMinor(map[id].givenMinor);
      map[id].taken = moneyFromMinor(map[id].takenMinor);
      map[id].net = moneyFromMinor(map[id].givenMinor - map[id].takenMinor);
    });
    if (_pmActive) _pmCache = map; // v212: isi renderAll pass ke liye yaad rakho
    return map;
  }
  // v154: is shakhs ki contact row dhoondo — purani rows ki id hi profile
  // id hai, nayi per-workspace rows ki linked_profile_id. Dono chalte hain
  // (purani rows ko chhede baghair). deleteContact / credit limit / card /
  // suggest "already" checks sab yahi helper use karte hain.
  function contactForPerson(personId) {
    var found = null;
    (myContacts || []).forEach(function (c) { if (c.id === personId || c.linked_profile_id === personId) found = c; });
    return found;
  }
  function personTxns(id) {
    // v222: SIRF mere aur is shakhs ke darmiyan wale records (pair filter).
    // Pehle sirf is shakhs ka filter tha, is liye us ke doosron ke saath
    // wale len-den bhi meri history mein dikhte the (Arsal-Toseef Rs 220
    // settlement Boss ko dono ki history mein nazar aaya). Balance
    // (personStats) pehle se pair-only tha — ab history, PDF aur Excel
    // (personReportData isi se banta hai) bhi pair-only hain.
    var me = myId();
    return visibleTxns().filter(function (t) {
      return (t.payer_id === me && t.receiver_id === id) ||
             (t.receiver_id === me && t.payer_id === id);
    });
  }


  /* ---------- v247: split meal detail — har user ke liye clickable ----------
     Boss order 31 Dec 2026: aik khana kai doston mein baanta jaye to
     history ki har entry clickable ho — har user ke paas (sirf banane
     wale ke paas nahi). Click par card popup: saare dost, kitne dost,
     kull raqam, kis ne kitne diye, har aik ka hissa, balance par asar.
     DATA: khata_transactions mein split_detail column nahi hai aur DDL
     access bhi nahi, is liye naye split ki poori detail record ke note
     ke aakhir mein aik marker [[EK-SPLIT:...]] mein mehfooz hoti hai —
     load par parse ho kar t.split_detail ban jati hai aur note saaf
     dikhta hai (history/PDF/Excel/notification kahin marker nahi
     dikhta). Isi liye har participant ko wahi poori detail milti hai.
     Purane records (marker nahi): aik hi waqt/note/category mein bane
     cluster se dost + net derive hota hai; pakka pattern (sab ne
     creator ko dene thay, barabar hisse) ho to kull/hissa bhi pakka
     reconstruct hota hai, warna paid/share "—" aur saaf note ke purane
     record mein ye detail save nahi thi — galat number kabhi nahi.
     PRIVACY: popup sirf tab khulta hai jab kholne wala khud is record
     / split ka hissa ho. */
  var SPLIT_MARKER_RE = /\s*\[\[EK-SPLIT:([A-Za-z0-9+/=_-]+)\]\]\s*$/;
  function splitDetailEncode(detail) {
    try {
      var json = JSON.stringify(detail);
      return btoa(unescape(encodeURIComponent(json))).replace(/\+/g, "-").replace(/\//g, "_");
    } catch (e) { return ""; }
  }
  function splitDetailDecode(code) {
    try {
      var b64 = String(code || "").replace(/-/g, "+").replace(/_/g, "/");
      var d = JSON.parse(decodeURIComponent(escape(atob(b64))));
      if (!d || !Array.isArray(d.people) || d.people.length < 2) return null;
      return d;
    } catch (e) { return null; }
  }
  function normalizeSplitTxn(t) {
    if (!t || t._splitNorm) return t;
    t._splitNorm = true;
    var note = String(t.note || "");
    var m = note.match(SPLIT_MARKER_RE);
    if (m) {
      var d = splitDetailDecode(m[1]);
      if (d) t.split_detail = d;
      t.note = note.replace(SPLIT_MARKER_RE, "").trim();
    }
    return t;
  }
  function normalizeSplitTxns(list) {
    (list || []).forEach(function (t) { normalizeSplitTxn(t); });
    return list;
  }
  // calc = splitMealNets result; ids/names = selected dost (order wahi).
  function buildSplitDetail(creatorId, creatorName, ids, names, calc) {
    var people = [[creatorId, String(creatorName || "").slice(0, 40), Math.round(calc.myPaidMinor / 100), Math.round(calc.myShareMinor / 100)]];
    ids.forEach(function (id, idx) {
      var net = calc.nets[idx] || { paidMinor: 0, shareMinor: 0 };
      people.push([id, String((names && names[idx]) || "").slice(0, 40), Math.round(net.paidMinor / 100), Math.round(net.shareMinor / 100)]);
    });
    return { v: 1, g: newUuid(), total: Math.round(calc.totalMinor / 100), people: people };
  }
  function splitNoteWithDetail(note, detail) {
    var code = splitDetailEncode(detail);
    if (!code) return note;
    return (String(note || "").trim() + " [[EK-SPLIT:" + code + "]]").trim();
  }
  // Detail object -> saaf people list [{id,name,paid,share,net}]
  function splitPeople(detail) {
    return (detail.people || []).map(function (row) {
      var paid = row[2] == null ? null : Number(row[2]);
      var share = row[3] == null ? null : Number(row[3]);
      var net = (paid == null || share == null) ? (row[4] == null ? null : Number(row[4])) : share - paid;
      return { id: row[0], name: row[1] || "", paid: paid, share: share, net: net };
    });
  }
  // Purane record ka cluster: same creator/date/note/category, 120s ke
  // andar, creator har record ki aik taraf, har dost sirf aik dafa.
  function splitClusterRecords(t) {
    var creator = t.created_by;
    if (!creator) return [t];
    var tMs = Date.parse(String(t.created_at || ""));
    var seen = {}, out = [];
    txns.forEach(function (x) {
      normalizeSplitTxn(x);
      if (!x || x.created_by !== creator) return;
      if (String(x.workspace_id || "") !== String(t.workspace_id || "")) return;
      if (String(x.txn_date || "") !== String(t.txn_date || "")) return;
      if (String(x.note || "") !== String(t.note || "")) return;
      if (String(x.category || "") !== String(t.category || "")) return;
      if (x.payer_id !== creator && x.receiver_id !== creator) return;
      var other = x.payer_id === creator ? x.receiver_id : x.payer_id;
      if (!other || other === creator || seen[other]) return;
      var xMs = Date.parse(String(x.created_at || ""));
      if (isFinite(tMs) && isFinite(xMs) && Math.abs(xMs - tMs) > 120000) return;
      seen[other] = true;
      out.push(x);
    });
    return out.length ? out : [t];
  }
  // Click hue record ki poori split detail (ya null = aam record).
  function splitDetailForTxn(t) {
    normalizeSplitTxn(t);
    if (t.split_detail) {
      var gid = t.split_detail.g;
      var recs = txns.filter(function (x) { normalizeSplitTxn(x); return x.split_detail && x.split_detail.g === gid; });
      return { detail: t.split_detail, records: recs.length ? recs : [t], derived: false, exact: true };
    }
    var cluster = splitClusterRecords(t);
    if (cluster.length < 2) return null;
    var creator = t.created_by;
    var people = [[creator, "", null, null, 0]];
    var creatorNet = 0;
    cluster.forEach(function (x) {
      var other = x.payer_id === creator ? x.receiver_id : x.payer_id;
      var amt = Math.round(Number(x.amount) || 0);
      var net = x.payer_id === creator ? amt : -amt; // net>0: dost ko dene hain
      creatorNet -= net;
      people.push([other, "", null, null, net]);
    });
    people[0][4] = creatorNet;
    // Pakka pattern: sab payer=creator, barabar hisse (aakhri par
    // remainder) — tab kull/hissa/paid pakka reconstruct hota hai.
    var exact = false, total = null;
    var amounts = cluster.map(function (x) { return Math.round(Number(x.amount) || 0); }).sort(function (a, b) { return a - b; });
    var n = cluster.length, s0 = amounts[0], last = amounts[n - 1];
    if (cluster.every(function (x) { return x.payer_id === creator; }) && s0 > 0 &&
        amounts.slice(0, n - 1).every(function (a) { return a === s0; }) &&
        last >= s0 && last <= s0 + n) {
      exact = true;
      total = s0 * (n + 1) + (last - s0);
      people[0][2] = total; people[0][3] = s0;
      // Har dost ka hissa us ke apne record jitna (paid 0 tha).
      for (var i = 1; i < people.length; i++) { people[i][2] = 0; people[i][3] = people[i][4]; }
    }
    return { detail: { v: 1, g: "", total: total, people: people }, records: cluster, derived: true, exact: exact };
  }
  function isSplitTxn(t) {
    normalizeSplitTxn(t);
    if (t.split_detail) return true;
    return splitClusterRecords(t).length >= 2;
  }
  function splitBadgeMarkup(t) {
    if (!isSplitTxn(t)) return "";
    return ' <span class="split-badge">👥 ' + esc(tr("Split · tafseel dekhein")) + '</span>';
  }
  var splitDetailOpenId = null;
  function closeSplitDetail() {
    var ov = $("splitDetailOverlay");
    if (ov) ov.hidden = true;
    splitDetailOpenId = null;
    backRemoveKind("splitDetail");
    if (!document.querySelector(".app-dialog-overlay:not([hidden])")) document.body.classList.remove("dialog-open");
  }
  function openSplitDetail(txnId) {
    var t = null;
    txns.forEach(function (x) { if (x.id === txnId) t = x; });
    if (!t) return;
    normalizeSplitTxn(t);
    var me = myId();
    var info = splitDetailForTxn(t);
    var people, total = null, derived = false, exact = true;
    if (info) {
      people = splitPeople(info.detail);
      total = info.detail.total;
      derived = info.derived; exact = info.exact;
    } else {
      // Aam (2 bandon wala) record — phir bhi card popup khulta hai.
      var amt = Math.round(Number(t.amount) || 0);
      people = [
        { id: t.payer_id, name: "", paid: amt, share: null, net: -amt },
        { id: t.receiver_id, name: "", paid: 0, share: null, net: amt }
      ];
      total = amt;
    }
    // Privacy: sirf hissa lene wala hi detail dekh sakta hai.
    var involved = people.some(function (p) { return p.id === me; }) ||
      t.payer_id === me || t.receiver_id === me || t.created_by === me;
    if (!involved) return;
    var ov = $("splitDetailOverlay");
    if (!ov) {
      ov = document.createElement("div");
      ov.id = "splitDetailOverlay";
      ov.className = "app-dialog-overlay split-detail-overlay";
      ov.innerHTML = '<section class="app-dialog card split-detail-card" role="dialog" aria-modal="true" aria-labelledby="splitDetailTitle">' +
        '<button id="splitDetailClose" class="icon-btn split-detail-close" type="button" aria-label="Close">✕</button>' +
        '<div id="splitDetailBody"></div></section>';
      document.body.appendChild(ov);
      ov.addEventListener("click", function (e) { if (e.target === ov) closeSplitDetail(); });
      $("splitDetailClose").addEventListener("click", closeSplitDetail);
    }
    var friends = people.length - 1;
    var rows = people.map(function (p) {
      var name = profileName(p.id);
      if (!name || name === tr("Naam nahi mila")) name = p.name || name;
      var netText, netCls;
      if (p.net == null) { netText = "—"; netCls = ""; }
      else if (p.net > 0) { netText = fmtRs(p.net) + " " + tr("dene hain"); netCls = "neg"; }
      else if (p.net < 0) { netText = fmtRs(-p.net) + " " + tr("lene hain"); netCls = "pos"; }
      else { netText = tr("Barabar ✓"); netCls = "zero"; }
      return '<div class="split-person' + (p.id === me ? " is-me" : "") + '">' +
        '<div class="split-person-head"><strong>' + esc(name) + '</strong>' +
        (p.id === me ? '<span class="split-me-badge">' + esc(tr("Aap")) + '</span>' : '') + '</div>' +
        '<div class="split-person-grid">' +
        '<span>' + esc(tr("Diye")) + '<b>' + (p.paid == null ? "—" : esc(fmtRs(p.paid))) + '</b></span>' +
        '<span>' + esc(tr("Hissa")) + '<b>' + (p.share == null ? "—" : esc(fmtRs(p.share))) + '</b></span>' +
        '<span class="split-net ' + netCls + '">' + esc(tr("Balance par asar")) + '<b>' + esc(netText) + '</b></span>' +
        '</div></div>';
    }).join("");
    var timeStr = fmtTime(t.created_at);
    $("splitDetailBody").innerHTML =
      '<div class="split-detail-mark" aria-hidden="true">👥</div>' +
      '<h2 id="splitDetailTitle">' + esc(info ? tr("Khane ki tafseel") : tr("Record ki tafseel")) + '</h2>' +
      '<p class="split-detail-note">' + esc(t.note || tr("Food")) + (t.category ? ' · ' + esc(tr(cleanCategory(t.category))) : '') + '</p>' +
      '<p class="split-detail-when">' + esc(fmtDateLong(t.txn_date)) + (timeStr ? " · " + esc(timeStr) : "") + '</p>' +
      '<div class="split-detail-summary">' +
      '<span>' + esc(tr("Kull raqam")) + '<b>' + (total == null ? "—" : esc(fmtRs(total))) + '</b></span>' +
      '<span>' + esc(tr("Kull log")) + '<b>' + people.length + '</b></span>' +
      '<span>' + esc(tr("Doston ki tadaad")) + '<b>' + friends + '</b></span>' +
      '</div>' + rows +
      (derived && !exact ? '<p class="split-detail-old">' + esc(tr("Ye purana record hai — us waqt kull raqam aur kis ne kitne diye, ye detail save nahi hoti thi. Upar sirf pakki maloomat hai: dost aur har aik ke balance par asar. Naye split records mein poori detail milegi.")) + '</p>' : '') +
      '<button id="splitDetailOk" class="btn btn-primary btn-block" type="button">' + esc(tr("Theek hai")) + '</button>';
    $("splitDetailOk").addEventListener("click", closeSplitDetail);
    ov.hidden = false;
    document.body.classList.add("dialog-open");
    if (splitDetailOpenId !== txnId) backPush({ kind: "splitDetail" });
    splitDetailOpenId = txnId;
  }
  // History row click: Edit/Delete/photo/missing-name buttons apna kaam
  // karein, baaki poori row par tap = tafseel popup (har user ke liye).
  function splitRowClick(e) {
    if (!e.target.closest) return false;
    if (e.target.closest("[data-edit],[data-del],[data-missing-name],.txn-photo-thumb,button,a,input,select,textarea")) return false;
    var row = e.target.closest("[data-split-open]");
    if (!row) return false;
    openSplitDetail(row.getAttribute("data-split-open"));
    return true;
  }

  /* ---------- settled-history lock ----------
     Jo hisaab settle ho jaye, woh history mein save rehta hai — edit/delete nahi ho sakta.
     Rule: settlement record (note "Settled up" se shuru) hamesha locked.
     Har dost ke liye: un ki LATEST settlement ki date nikalo; us date tak ke (aur us se
     pehle ke) saare records locked history hain. Us date ke BAAD ke records normal hain
     (editable/deletable) — agle settlement tak. Net 0 bina settlement ke lock NAHI karta. */
  var lockedCache = null;
  function isSettlementNote(note) {
    return String(note || "").indexOf("Settled up") === 0;
  }
  function pairKey(a, b) {
    return a < b ? a + "|" + b : b + "|" + a;
  }
  function computeLockedIds() {
    // Per unordered pair: latest settlement DATE + latest created_at among settlements
    // ON that date. A record is locked if dated BEFORE that date, or dated ON it but
    // created at/before the latest settlement on it. A record created AFTER the
    // settlement (same date, later created_at) is new balance, not settled history.
    var latestByPair = {};
    txns.forEach(function (t) {
      if (!isSettlementNote(t.note)) return;
      var d = String(t.txn_date || "");
      var k = pairKey(t.payer_id, t.receiver_id);
      var ca = String(t.created_at || "");
      if (!d) return;
      if (!latestByPair[k] || d > latestByPair[k].date ||
          (d === latestByPair[k].date && ca > latestByPair[k].createdAt))
        latestByPair[k] = { date: d, createdAt: ca };
    });
    var locked = {};
    txns.forEach(function (t) {
      if (isSettlementNote(t.note)) { locked[t.id] = true; return; }
      var latest = latestByPair[pairKey(t.payer_id, t.receiver_id)];
      if (!latest) return;
      var d = String(t.txn_date || "");
      if (d < latest.date) locked[t.id] = true;
      else if (d === latest.date &&
          (!t.created_at || !latest.createdAt || String(t.created_at) <= latest.createdAt))
        locked[t.id] = true;
    });
    return locked;
  }
  function isTxnLocked(t) {
    if (!t) return false;
    if (!lockedCache) lockedCache = computeLockedIds();
    return !!lockedCache[t.id];
  }
  var LOCK_MSG = tr("Ye record locked hai — settled history ko edit/delete nahi kar sakte.");

  /* ---------- Bharosa Score (v151) ----------
     Sirf apne hisaab se — koi bahari rating nahi, koi andaza nahi, koi
     hardcoded value nahi. Har renderAll par txns se dobara compute hota
     hai, is liye hisaab badalte hi score badal jata hai.
     Formula: sirf due_date wale (non-settlement) records gine jate hain.
     - WAQT PAR: record settle hua AUR usay cover karne wala PEHLA
       settlement (us ke baad wala) due date par ya us se pehle hua.
     - LATE: settlement due date ke BAAD hua, ya due date guzar gayi aur
       record abhi tak khula hai (ada nahi hua).
     - Due aane wali hai aur record khula hai: abhi faisla nahi — count nahi.
     Score = round(100 * onTime / (onTime + late)). Koi due history na ho
     to score null — UI mein tr("Naya") dikhta hai, kabhi jhootha number nahi.
     otherId = null → mera apna score (saare dost); warna us dost ke saath
     mera hisaab (doosre ki poori history hum dekh hi nahi sakte — sirf
     apna hisaab us ke saath). */
  function bharosaStats(otherId) {
    var me = myId();
    var today = todayLocal();
    var onTime = 0, late = 0;
    // Per pair: settlement records (date + created_at), tareekh ke hisaab se sort.
    var settlements = {};
    visibleTxns().forEach(function (t) {
      if (!isSettlementNote(t.note)) return;
      if (t.payer_id !== me && t.receiver_id !== me) return;
      var k = pairKey(t.payer_id, t.receiver_id);
      (settlements[k] = settlements[k] || []).push({ date: String(t.txn_date || ""), createdAt: String(t.created_at || "") });
    });
    Object.keys(settlements).forEach(function (k) {
      settlements[k].sort(function (a, b) {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        if (a.createdAt === b.createdAt) return 0;
        return a.createdAt < b.createdAt ? -1 : 1;
      });
    });
    visibleTxns().forEach(function (t) {
      if (isSettlementNote(t.note)) return;
      if (!t.due_date) return;
      if (t.payer_id !== me && t.receiver_id !== me) return;
      var other = t.payer_id === me ? t.receiver_id : t.payer_id;
      if (otherId && other !== otherId) return;
      var k = pairKey(t.payer_id, t.receiver_id);
      var list = settlements[k] || [];
      var td = String(t.txn_date || ""), tc = String(t.created_at || "");
      // Cover karne wala pehla settlement: txn ke BAAD (ya usi date par
      // us ke baad create hua). computeLockedIds wali semantics.
      var cover = null;
      for (var i = 0; i < list.length; i++) {
        var s = list[i];
        if (s.date > td || (s.date === td && (!tc || !s.createdAt || s.createdAt >= tc))) { cover = s; break; }
      }
      var due = String(t.due_date);
      if (cover) { if (cover.date <= due) onTime++; else late++; }
      else if (due < today) late++; // due guzar gayi, abhi tak ada nahi
      // warna: due aane wali hai — abhi faisla nahi, count nahi.
    });
    var total = onTime + late;
    return { onTime: onTime, late: late, total: total, score: total ? Math.round(100 * onTime / total) : null };
  }
  function bharosaLabel(st) {
    return st && st.score !== null && st.score !== undefined ? String(st.score) : tr("Naya");
  }
  // Bharosa chip — profile card, suggestions, nearby shops aur Khata Card
  // mein wahi aik markup. Title mein formula ka matlab (hover par).
  function bharosaChipHtml(otherId) {
    var st = bharosaStats(otherId || null);
    return '<span class="bharosa-chip" title="' + esc(tr("Waqt par ada kiye gaye udhaar ki bunyaad par")) + '">🛡️ ' + esc(tr("Bharosa")) + ' ' + esc(bharosaLabel(st)) + '</span>';
  }

  /* ---------- auth UI ---------- */
  function setAuthMsg(text, ok) {
    var el = $("authMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function setTxnMsg(text, ok) {
    var el = $("txnMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function renderAuthMode() {
    $("tabLogin").className = "tab" + (authMode === "login" ? " active" : "");
    $("tabSignup").className = "tab" + (authMode === "signup" ? " active" : "");
    $("signupNameRow").hidden = authMode !== "signup";
    $("signupPhoneRow").hidden = authMode !== "signup";
    $("forgotRow").hidden = authMode !== "login";
    if ($("signupCommunityBox")) $("signupCommunityBox").hidden = authMode !== "signup";
    $("authSubmitBtn").textContent = authMode === "signup" ? "Account banayein" : tr("Login karein");
    $("authPassword").setAttribute("autocomplete", authMode === "signup" ? "new-password" : "current-password");
    setAuthMsg("");
  }
  function hideSplash() {
    // Splash sirf tab chhupta hai jab app ready ho (auth ya khata dikhe).
    // 6-second inline fallback bhi hai (index.html) agar JS atak jaye.
    var s = $("splash");
    if (s) s.classList.add("hide");
  }
  function showAuth() {
    // v24 SECURITY: login screen par aate hi guest/logged-in state bilkul
    // alag ho jati hai — in-memory data saaf, taake guest ka hisaab kabhi
    // logged-in session mein na dikhe aur vice versa. Guest store
    // (localStorage key) mehfooz rehta hai — sirf memory saaf hoti hai.
    guestMode = false;
    guestMeId = "";
    guestMeName = tr("Aap");
    profiles = [];
    txns = [];
    myContacts = [];
    notifs = [];
    hideSplash();
    teardownRealtime();
    stopLiveWatch(); stopMapPolling(); // v155: live location band (logout/session khatam)
    if (notifTimer) { clearInterval(notifTimer); notifTimer = null; }
    // v24.7: auth page par na bottom nav hota hai na footer — footer sirf
    // Account view ke andar dikhta hai (in-flow, showView toggle karta hai).
    // Logout/boot par icon badge bhi clear (koi user nahi = koi unread nahi).
    document.body.classList.remove("has-nav");
    clearAppBadgeNow();
    var vf0 = $("versionFooter");
    if (vf0) vf0.hidden = true;
    // v139: login screen par version stamp dikhao + purane net-check
    // nateeje saaf karo (logout ke baad stale results na dikhein).
    var av139 = $("authVersion");
    if (av139) av139.textContent = APP_VERSION;
    window.__ekBooted = true; // v219: app load ho gaya — boot-error handler ab login screen wapas nahi layega
    var nc139 = $("netCheckResults");
    if (nc139) nc139.hidden = true;
    setNetCheckLine("netCheckApp", "", null);
    setNetCheckLine("netCheckSb", "", null);
    $("authWrap").hidden = false;
    $("appShell").hidden = true;
    $("authBox").hidden = false;
    $("fabAdd").hidden = true;
    $("authForm").hidden = false;
    $("forgotBox").hidden = true;
    $("resetBox").hidden = true;
    renderAuthMode();
  }
  function showApp() {
    hideSplash();
    window.__ekBooted = true; // v219: dekho showAuth
    var av219 = $("authVersion");
    if (av219) av219.textContent = APP_VERSION;
    var am219 = $("authMsg");
    if (am219) { am219.textContent = ""; am219.className = "msg"; }
    // v24.4: app screens par bottom nav dikhta hai (body.has-nav lagao).
    // Footer sirf Account view par dikhta hai — showView("khata") use chhupata
    // hai; Account kholte hi showView use dikhata hai.
    document.body.classList.add("has-nav");
    $("authWrap").hidden = true;
    $("appShell").hidden = false;
    // v158: header bell hata diya — notifications drawer (☰ → Tools) se
    // khulti hain; guest mein drawer item chhupa hai (renderDrawer).
    renderAccount();
    renderWorkspaceBar();
    showView("khata");
    handleShortcutAction(); // v118: manifest shortcut (?action=add / ?action=balance)
    $("txnDate").value = todayLocal();
    if (!guestMode) { var communityLinkName=""; try { communityLinkName=new URLSearchParams(window.location.search).get("community")||""; } catch(e) {} if (communityLinkName) setTimeout(function(){ if(session&&!guestMode){openCommunityModal("join");$("joinCommunityUsername").value=communityLinkName.toLowerCase();} },700); }
    // v151: Khata Card link (?card=<userId>) — QR scan se aaya ho to card
    // kholo. loadAll/renderAll ke baad openPendingCard() chalega (neeche).
    try { var cardLinkId = new URLSearchParams(window.location.search).get("card") || ""; if (cardLinkId) pendingCardId = cardLinkId; } catch (e) {}
    if (guestMode) return; // v24: guest mode — no notifs, no push, no realtime, no timer
    startLiveLocation(); // v155: boot par sharing ON ho to live location shuru
    notifFirstLoad = true;
    loadNotifs();
    syncRemindPrefToServer(); // v193: server ko batao reminder ON hai ya OFF (toggle ka mirror)
    refreshPushState().then(function () { autoEnablePush(false); armPushGestureRetry(); });
    setupRealtime();
    try {
      var view = new URLSearchParams(window.location.search).get("view");
      if (view === "notifs") {
        window.history.replaceState(null, "", window.location.pathname);
        showNotifView();
      }
    } catch (e) {}
    if (notifTimer) clearInterval(notifTimer);
    notifTimer = setInterval(function () { if (session) loadNotifs(); }, 120000); // egress fix 30s->2min
  }
  /* ---------- views (bottom nav: Khata | Account) ---------- */
  var currentView = "khata";
  function showView(name) {
    var prevView = currentView;
    var prevPerson = detailPersonId;
    closeDrawer(); // v154: navigation par drawer band (nav/back/tools sab yahin se guzarte hain)
    closeDiaryModal(); // v124: view badle to diary modal band
    currentView = name;
    $("khataView").hidden = name !== "khata";
    $("personDetailView").hidden = name !== "detail";
    $("accountView").hidden = name !== "account";
    $("notifView").hidden = name !== "notifs";
    $("adminView").hidden = name !== "admin";
    $("adminUserView").hidden = name !== "adminUser";
    if ($("hiddenView")) $("hiddenView").hidden = name !== "hidden";
    if ($("backupView")) $("backupView").hidden = name !== "backup";
    if ($("recurringView")) $("recurringView").hidden = name !== "recurring";
    if ($("monthlyView")) $("monthlyView").hidden = name !== "monthly";
    if ($("mapView")) $("mapView").hidden = name !== "map";
    if ($("businessView")) $("businessView").hidden = name !== "business"; // v174: Business module
    if ($("personalView")) $("personalView").hidden = name !== "personal"; // v229: Personal module full page
    if ($("cardView")) $("cardView").hidden = name !== "card"; // v151: Khata Card view
    if ($("historyView")) $("historyView").hidden = name !== "history"; // v150
    $("navKhata").classList.toggle("active", name === "khata" || name === "detail" || name === "history" || name === "card" || name === "personal"); // v150: History bhi Khata tab ka hissa; v151: Card bhi
    $("navMap").classList.toggle("active", name === "map");
    $("navAccount").classList.toggle("active", name === "account" || name === "admin" || name === "adminUser" || name === "hidden" || name === "backup" || name === "recurring" || name === "monthly" || name === "business");
    $("fabAdd").hidden = name !== "khata";
    // v24.7: footer SIRF Account (settings) page par — ab in-flow hai
    // (Account view ke aakhir mein, Diesel Converter ki tarah), is liye
    // baaki views par sirf hidden karna kaafi hai (koi fixed bar nahi).
    var vf = $("versionFooter");
    if (vf) vf.hidden = name !== "account";
    if (name === "hidden") renderHiddenTxns();
    if (name === "map") { refreshMap(); startMapPolling(); } // v140: har dafa taaza pins; v155: map khula ho to pins har 15s taaza
    else stopMapPolling(); // v155: map band ho to polling band
    if (name === "business") renderBusiness(); // v174: Business module — har dafa taaza (workspace switch bhi)
    if (name === "personal") renderPersonal(); // v229: personal module har dafa taaza
    // v213: view badla ho to peeche jaane ka rasta yaad rakho (restore ya
    // programmatic nav par nahi — navNoPush / same view par nahi). Drawer aur
    // tool modal showView se pehle hi band ho chuke hain, is liye un ke level
    // closeDrawer/closeToolModals ne hata diye hain.
    if (backGuardOn && !navNoPush && prevView !== name) {
      backPush({ kind: "view", view: prevView, person: prevView === "detail" ? prevPerson : null });
    }
    window.scrollTo(0, 0);
  }
  /* ---------- v213: Android back button — aik page peeche, app band nahi ----------
     Masla (Boss 18:06 PKT 4 Dec 2026): app ke kisi page mein hon to phone ki
     back key dabane par POORI app band ho jati thi. Wajah: web app kabhi
     history.pushState karta hi nahi tha (sirf photo viewer karta tha), is
     liye WebView ki history khaali rehti thi — MainActivity.onBackPressed()
     mein canGoBack() false hota tha aur activity finish ho jati thi.
     HAL: (1) boot par aik guard entry push hoti hai (root + guard) taake har
     back press pehle popstate ban kar JS tak pahunche; (2) har aage ki
     navigation (view / drawer / dialog / wizard card) backStack mein aik
     level daalti hai; (3) popstate par guard dobara push hota hai (trap
     hamesha armed) aur aik level peeche jaya jata hai; (4) home par pehli
     back par toast + dobara (2s ke andar) dabane par exit (native bridge
     ya website par history.back()). Photo viewer apna purana pushState
     tareeqa barkarar rakhta hai — popstate handler usay pehle dekhta hai. */
  var backStack = [];
  var backGuardOn = false;
  var backExitArmedAt = 0;
  var navNoPush = false;
  var BACK_EXIT_WINDOW_MS = 2000;
  function backInstallGuard() {
    if (backGuardOn) return;
    try {
      history.replaceState({ ekRoot: 1 }, "");
      history.pushState({ ekGuard: 1 }, "");
      backGuardOn = true;
    } catch (e) {}
  }
  function backPush(level) {
    if (!level || !backGuardOn) return;
    var top = backStack[backStack.length - 1];
    if (top && top.kind === level.kind && level.kind === "view" && top.view === level.view) return;
    backStack.push(level);
  }
  function backRemoveKind(kind) {
    if (!backStack.length) return;
    backStack = backStack.filter(function (l) { return l.kind !== kind; });
  }
  function backDropWizard() {
    if (!backStack.length) return;
    backStack = backStack.filter(function (l) { return l.kind !== "wizard" && l.kind !== "wizardCard"; });
  }
  // Kisi view ka logical parent (stack khaali ho to Back button ka fallback).
  var VIEW_PARENT = { detail: "khata", history: "khata", card: "khata", map: "khata", notifs: "khata", admin: "account", adminUser: "admin", hidden: "account", backup: "account", recurring: "account", monthly: "account", business: "account", account: "khata" };
  function navRestoreLevel(level) {
    if (!level) return;
    navNoPush = true;
    try {
      if (level.kind === "view") {
        if (level.view === "detail" && level.person) {
          if (findPerson(level.person)) openPersonDetail(level.person);
          else { detailPersonId = null; showView("khata"); }
        } else if (level.view === "detail") {
          showView("khata");
        } else {
          showView(level.view);
          if (level.view === "admin") { try { if (isAdmin()) renderAdmin(); } catch (e) {} }
        }
      } else if (level.kind === "drawer") {
        closeDrawer();
      } else if (level.kind === "modal") {
        closeToolModals();
      } else if (level.kind === "wizard") {
        closeWizard(false);
      } else if (level.kind === "wizardCard") {
        wizardIndex = level.index; renderWizardCard();
      } else if (level.kind === "splitDetail") {
        closeSplitDetail();
      } else if (level.kind === "sheet") {
        closeShareSheet();
      } else if (level.kind === "community") {
        closeCommunityModal();
      } else if (level.kind === "rate") {
        closeRateDialog();
      } else if (level.kind === "appDialog") {
        appDialogBackClose();
      } else if (level.kind === "autoRemind") {
        hideAutoRemindPopup();
      } else if (level.kind === "saveSuccess") {
        hideSaveSuccessPopup();
      } else if (level.kind === "crop") {
        closeCropEditor();
      } else if (level.kind === "members") {
        var mo = $("membersOverlay"); if (mo) mo.hidden = true;
      } else if (level.kind === "adminPage") {
        if (typeof showAdminPage === "function") showAdminPage("dashboard", true);
      } else if (level.kind === "adminEdit") {
        var ae = $("adminCommunityEditOverlay"); if (ae) ae.hidden = true;
        adminEditingWorkspace = null;
      }
    } catch (e) {}
    navNoPush = false;
  }
  function appDialogBackClose() {
    try { if (appDialogCurrent) appDialogCurrent.onCancel(); } catch (e) {}
  }
  // Jo overlay abhi nazar aa raha hai, usay band karo (stack se pehle —
  // nazar aane wala overlay hamesha sab se oopar hota hai). Wizard yahan
  // nahi: us ke card stack se chalte hain (neeche appBack dekho).
  function closeTopOverlay() {
    try {
      var d;
      if (typeof appDialogCurrent !== "undefined" && appDialogCurrent) { appDialogBackClose(); return true; }
      d = $("cropOverlay"); if (d && !d.hidden) { closeCropEditor(); return true; }
      var tm = null;
      TOOL_MODALS.forEach(function (x) { var m = $(x); if (m && !m.hidden) tm = x; });
      if (tm) { closeToolModals(); return true; }
      d = $("splitDetailOverlay"); if (d && !d.hidden) { closeSplitDetail(); return true; }
      d = $("shareSheetOverlay"); if (d && !d.hidden) { closeShareSheet(); return true; }
      d = $("communityOverlay"); if (d && !d.hidden) { closeCommunityModal(); return true; }
      d = $("membersOverlay"); if (d && !d.hidden) { d.hidden = true; backRemoveKind("members"); return true; }
      d = $("adminCommunityEditOverlay"); if (d && !d.hidden) { d.hidden = true; adminEditingWorkspace = null; backRemoveKind("adminEdit"); return true; }
      d = $("rateOverlay"); if (d && !d.hidden) { closeRateDialog(); return true; }
      d = $("autoRemindOverlay"); if (d && !d.hidden) { hideAutoRemindPopup(); return true; }
      d = $("saveSuccessOverlay"); if (d && !d.hidden) { hideSaveSuccessPopup(); return true; }
      if (isDrawerOpen()) { closeDrawer(); return true; }
    } catch (e) {}
    return false;
  }
  // Aik back step: true = app khuli rahe (guard dobara push hoga),
  // false = ab exit karo (guard dobara push NAHI hoga).
  function appBack() {
    try {
      var pin = $("pinLockOverlay");
      if (pin && !pin.hidden) return true; // lock khula ho to back se kuch na karo
      if (closeTopOverlay()) return true;
      var level = backStack.pop();
      if (level) { navRestoreLevel(level); return true; }
      if (wizardOpen) { closeWizard(false); backDropWizard(); return true; }
      if (currentView && currentView !== "khata") {
        var parent = VIEW_PARENT[currentView] || "khata";
        navNoPush = true;
        try {
          showView(parent);
          if (parent === "admin") { try { if (isAdmin()) renderAdmin(); } catch (e) {} }
        } finally { navNoPush = false; }
        return true;
      }
      var now = Date.now();
      if (now - backExitArmedAt <= BACK_EXIT_WINDOW_MS) {
        backExitArmedAt = 0;
        backExitNow();
        return false;
      }
      backExitArmedAt = now;
      showAppToast(tr("Band karne ke liye dobara dabayein"));
      return true;
    } catch (e) { return true; }
  }
  function backExitNow() {
    try {
      var nb = window.EasyKhataNative;
      if (nb && typeof nb.finishApp === "function") { nb.finishApp(); return; }
    } catch (e) {}
    try { history.back(); } catch (e) {}
  }
  /* ---------- v154: hamburger drawer (☰) — super-home menu ----------
     Header ke ☰ se khulta hai; Settings (Language, Theme, Notifications,
     Location, PIN Lock, Install) + Tools (Budget, Goal, Recurring, Backup,
     Dukaan mode). Drawer har view se khulta hai (app shell ka hissa, kisi
     view ke andar nahi) — is liye is ki labels renderDrawer() se taaza hoti
     hain, renderAccount() se nahi (v153 lazy-render: Account band ho to
     renderAccount chalta hi nahi). Navigation items showView se guzarte
     hain (drawer khud band ho jata hai); tool modals (Budget/Goal) handler
     mein closeDrawer() karte hain; toggles (Language/Theme/PIN/Dukaan)
     dabane par drawer khula rehta hai taake aik se zyada setting badli ja
     sake. Guest: Notifications + Location chhupe (Account wale rules wahi);
     baaki settings guest ke liye bhi kaam karti hain (device-level). */
  function isDrawerOpen() { var d = $("menuDrawer"); return !!(d && !d.hidden); }
  function openDrawer() {
    var d = $("menuDrawer"), b = $("menuDrawerBackdrop");
    if (!d || !b) return;
    var wasOpen = !d.hidden;
    renderDrawer();
    d.hidden = false; b.hidden = false;
    var hb = $("menuDrawerBtn"); if (hb) hb.setAttribute("aria-expanded", "true");
    if (!wasOpen) backPush({ kind: "drawer" }); // v213: back par drawer band ho
  }
  function closeDrawer() {
    backRemoveKind("drawer"); // v213: UI se band ho to back level bhi hatao
    var d = $("menuDrawer"), b = $("menuDrawerBackdrop");
    if (d) d.hidden = true;
    if (b) b.hidden = true;
    var hb = $("menuDrawerBtn"); if (hb) hb.setAttribute("aria-expanded", "false");
  }
  function renderDrawer() {
    // Guest rules (Account se move hue — wahi shartein):
    var pb = $("acctPushBtn"); if (pb) pb.hidden = guestMode; // Notifications sirf logged-in
    var nb = $("drawerNotifBtn"); if (nb) nb.hidden = guestMode; // v158: inbox bhi sirf logged-in
    renderLocRow(); // acctLocBtn: guest mein chhupa (v140 s9/s19 boot contract)
    renderPinLockMenu(); // PIN label + tr("Abhi lock karein") visibility
    renderInstallBtn(); // install prompt aaya ho to dikhao
    renderAcctLang(); // Language row ki value
    updatePushToggleLabel(); // Notifications label (On/Blocked/On karein)
    var tv = $("drawerThemeValue");
    if (tv) { var m = document.documentElement.getAttribute("data-theme") || "light"; tv.textContent = m === "dark" ? tr("Dark") : tr("Light"); }
    renderSaveSoundRow(); // v180: Save awaz + auto yaad-dihani values
    var dv = $("drawerDukaanValue");
    if (dv) dv.textContent = dukaanMode ? tr("On") : tr("Off");
    var bb = $("drawerBizBtn"); if (bb) bb.hidden = !bizModuleEnabled(); // v176: admin ne module band kiya ho to entry chhupo
  }
  function showAppView() {
    showView("khata");
  }
  function showAdminView() {
    if (!isAdmin()) return;
    showView("admin");
    renderAdmin();
  }

  function authErrorText(res) {
    // Show the server's real reason — a generic line had hidden the real error (2026-11-05).
    var raw = res.body && (res.body.msg || res.body.message || res.body.error_description || res.body.error);
    var m = typeof raw === "string" ? raw : "";
    if (/invalid login/i.test(m)) return tr("Email ya password ghalat hai.");
    if (/already registered|already exists/i.test(m)) return tr("Is email par account pehle se hai — login karein.");
    if (/email not confirmed/i.test(m)) return tr("Email confirm nahi hui — inbox mein confirmation link check karein, phir login karein.");
    if (/only request this after|too many requests|rate limit/i.test(m) || res.status === 429) return tr("Thori der ruk kar dobara try karein.");
    if (/sending.*(mail|email)|confirmation.*(mail|email)|smtp/i.test(m)) return tr("Confirmation email bhejne mein masla hua — thori der baad dobara try karein.");
    if (/password/i.test(m) && /short|least|8/i.test(m)) return tr("Password kam se kam 8 harf ka ho.");
    if (/email/i.test(m) && /invalid/i.test(m)) return tr("Sahi email likhein.");
    if (!m) { try { console.warn("EasyKhata auth error", res.status, res.body); } catch (e) {} }
    return m || tr("Kuch ghalat ho gaya — dobara try karein.");
  }

  // v137: timeout ko "internet nahi" mat kaho — request chal rahi thi, sirf
  // slow thi (0.15-1.21 KB/s par 12s mein poori nahi hoti thi). Sirf asal
  // timeout par "slow" likho; baaki errors par purana text waisa hi.
  function authNetErrText(err) {
    if (err && err.message === "request-timeout") return tr("Internet slow hai — dobara koshish karein.");
    return tr("Internet connection nahi mil raha. Dobara koshish karein.");
  }

  // v139: login screen par "Internet check karein" — do ALAG checks, har
  // aik ka nateeja alag line mein. Koi bhi HTTP jawab (401 bhi) = server mil
  // raha hai; sirf network error/timeout = nahi mil raha. Sirf button tap
  // par chalta hai (auto-run nahi), taake login flow kabhi block na ho.
  // Supabase health check mein koi API key nahi bhejte — /auth/v1/health
  // bina key ke 401 deta hai, aur woh 401 hi "reachable" ka saboot hai.
  // v143: 10s se 30s — user ke link (0.07-0.61 KB/s) par TLS handshake
  // hi 10s mein poora nahi hota, is liye check "Supabase: No response"
  // dikhata tha jabke Supabase bilkul theek tha (health 401 <1s,
  // REST 200 — slow link ka masla, server ka nahi). Sirf button tap
  // par chalta hai, login flow par koi asar nahi.
  var NET_CHECK_TIMEOUT_MS = 30000;
  function setNetCheckLine(id, text, ok) {
    var el = $(id);
    if (!el) return;
    el.textContent = text || "";
    el.className = "net-check-line" + (ok === true ? " ok" : ok === false ? " err" : "");
  }
  function netCheckOne(url, label) {
    var t0 = Date.now();
    return fetchWithTimeout(url, { method: "GET" }, NET_CHECK_TIMEOUT_MS).then(function (res) {
      var secs = ((Date.now() - t0) / 1000).toFixed(1);
      return { label: label, ok: true, secs: secs, status: res.status };
    }, function (err) {
      return { label: label, ok: false, timeout: !!(err && err.message === "request-timeout") };
    });
  }
  function runNetCheck() {
    var btn = $("netCheckBtn");
    var box = $("netCheckResults");
    if (!btn || !box) return;
    btn.disabled = true;
    box.hidden = false;
    setNetCheckLine("netCheckApp", tr("App server: check ho raha hai…"), null);
    setNetCheckLine("netCheckSb", tr("Supabase server: check ho raha hai…"), null);
    var appUrl = window.location.origin + "/";
    var sbUrl = API + "/auth/v1/health";
    Promise.all([netCheckOne(appUrl, "App server"), netCheckOne(sbUrl, "Supabase server")]).then(function (rs) {
      if (btn) btn.disabled = false;
      rs.forEach(function (r) {
        var id = r.label === "App server" ? "netCheckApp" : "netCheckSb";
        if (r.ok) setNetCheckLine(id, "✓ " + r.label + tr(": theek hai (") + r.secs + "s)", true);
        else if (r.timeout) setNetCheckLine(id, "✗ " + r.label + tr(": waqt par jawab nahi mila (slow/timeout)"), false);
        else setNetCheckLine(id, "✗ " + r.label + tr(": nahi mil raha"), false);
      });
    });
  }

  // v140: Map + location sharing (opt-in, ALL account holders).
  // Do sakht limits UI mein sachhi likhi hain, waade nahi:
  // (1) kisi ki location sirf tab dikhti hai jab us ne khud apne phone par
  //     permission prompt par "Allow" dabaya ho — bypass nahi hai;
  // (2) web/PWA app location sirf tab update kar sakta hai jab app khuli ho
  //     — background tracking nahi hoti.
  // Map: Leaflet + OpenStreetMap tiles (free, koi API key nahi). Lib pehli
  // map kholne par lazy-load hoti hai (boot par nahi).
  // v141: Leaflet ab LOCAL bundle hai (vendor/leaflet.js + leaflet.css) —
  // CDN par depend nahi; SW SHELL mein precache hoti hai, is liye slow
  // internet par bhi library cache se milti hai (sirf tiles ke liye
  // internet chahiye). Bytes CDN wale hi hain (sha384 verify kiya gaya).
  // Tiles SW mein cache hote hain (tile.openstreetmap.org, SWR, max ~80)
  // taake dobara kholne par tiles cache se aayein. Tiles fail bhi ho jayein
  // to map frame, zoom controls aur pins phir bhi dikhte hain.
  // Data: user_locations table (SQL Boss ko run karna hai) — row sirf tab
  // banti hai jab user ne toggle ON kiya ho. Table na ho to map khaali
  // rehta hai, app crash nahi karta.
  var LEAFLET_JS_URL = "vendor/leaflet.js";
  var LEAFLET_CSS_URL = "vendor/leaflet.css";
  var LOC_GEO_TIMEOUT_MS = 10000;
  var mapObj = null;
  var mapMarkers = [];
  var leafletLoadPromise = null;
  function locShareKey() { return "easykhata_loc_share_v1_" + (myId() || "guest"); }
  function locSharingOn() {
    try { return window.localStorage.getItem(locShareKey()) === "1"; } catch (e) { return false; }
  }
  function setLocSharing(on) {
    try {
      if (on) window.localStorage.setItem(locShareKey(), "1");
      else window.localStorage.removeItem(locShareKey());
    } catch (e) {}
  }
  function renderLocToggle() {
    var v = $("acctLocValue");
    if (v) v.textContent = locSharingOn() ? "On" : tr("Band");
  }
  // v142: map header count — tr() se, taake English mode mein English ho.
  // lastMapPinCount yaad rehta hai taake zaban badalne par count dobara
  // likha ja sake (applyLanguage se).
  var lastMapPinCount = -1;
  function renderMapCount(n) {
    lastMapPinCount = n;
    var cnt = $("mapCount");
    if (!cnt) return;
    if (n < 0) { cnt.textContent = ""; return; }
    cnt.textContent = n === 0
      ? ((guestMode || !session)
        // v146: guest ka Account sharing nahi hota — us ko "Account se
        // apni location on karein" kehna ghalat hai; sirf chhota text.
        ? tr("Abhi koi dost location share nahi kar raha")
        : tr("Abhi koi dost location share nahi kar raha — Account se apni location on karein to aap ka pin dikhega."))
      : n === 1 ? tr("1 dost location share kar raha hai.") : n + " " + tr("dost location share kar rahe hain.");
  }
  function setLocMsg(t) { var el = $("locMsg"); if (el) el.textContent = t || ""; }
  function setMapMsg(t) { var el = $("mapMsg"); if (el) el.textContent = t || ""; }
  // Geolocation — apna timer bhi hai (browser ka timeout option har jagah
  // barabar kaam nahi karta). Reject par err.locReason: denied/timeout/
  // unavailable/unsupported.
  function getMyPosition(opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      if (!navigator.geolocation || !navigator.geolocation.getCurrentPosition) {
        var e0 = new Error("geolocation-unsupported"); e0.locReason = "unsupported"; reject(e0); return;
      }
      var done = false;
      var timer = setTimeout(function () {
        if (done) return; done = true;
        var e = new Error("geolocation-timeout"); e.locReason = "timeout"; reject(e);
      }, LOC_GEO_TIMEOUT_MS);
      try {
        navigator.geolocation.getCurrentPosition(function (pos) {
          if (done) return; done = true; clearTimeout(timer); resolve(pos);
        }, function (err) {
          if (done) return; done = true; clearTimeout(timer);
          var e = new Error("geolocation-failed");
          e.locReason = err && err.code === 1 ? "denied" : err && err.code === 3 ? "timeout" : "unavailable";
          reject(e);
        }, { enableHighAccuracy: !!opts.highAccuracy, timeout: LOC_GEO_TIMEOUT_MS, maximumAge: 0 });
      } catch (err2) {
        if (done) return; done = true; clearTimeout(timer);
        var e2 = new Error("geolocation-failed"); e2.locReason = "unavailable"; reject(e2);
      }
    });
  }
  function locTableMissing(res) {
    return res && (res.status === 404 || (res.body && (res.body.code === "42P01" || res.body.code === "PGRST205")));
  }
  function saveMyLocation(lat, lng) {
    if (guestMode || !session) return Promise.resolve({ ok: false, reason: "guest" });
    var body = {
      user_id: myId(), display_name: myName() || "",
      lat: lat, lng: lng,
      updated_at: new Date().toISOString(), sharing_enabled: true
    };
    return sb("user_locations?on_conflict=user_id", {
      method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: body
    }).then(function (res) {
      if (res.ok) return { ok: true };
      if (locTableMissing(res)) return { ok: false, reason: "no-table" };
      return { ok: false, reason: "save-failed" };
    }).catch(function () { return { ok: false, reason: "save-failed" }; });
  }
  // Share band karo — row delete nahi karte, sharing_enabled=false karte
  // hain (pin foran gayab; dobara ON par wahi row dobara share hoti hai).
  function stopSharingLocation() {
    if (guestMode || !session) return Promise.resolve({ ok: true, reason: "guest" });
    return sb("user_locations?user_id=eq." + encodeURIComponent(myId()), {
      method: "PATCH", prefer: "return=minimal", body: { sharing_enabled: false }
    }).then(function (res) {
      if (res.ok) return { ok: true };
      if (locTableMissing(res)) return { ok: true, reason: "no-table" };
      return { ok: false, reason: "save-failed" };
    }).catch(function () { return { ok: false, reason: "save-failed" }; });
  }
  function loadSharedLocations() {
    // Logged-in path — user_locations + profiles (phone bhi, popup ke liye).
    // Guest mode mein ye function kabhi nahi chalta (neeche guard) — guest
    // map loadGuestLocations() (public view) use karta hai, v146 Boss order.
    // Is guard ko hatana nahi: authenticated path guest ke liye band hai.
    if (guestMode || !session) return Promise.resolve({ ok: false, reason: "guest" });
    return sb("user_locations?sharing_enabled=eq.true&select=user_id,display_name,lat,lng,updated_at&order=updated_at.desc&limit=200", {})
      .then(function (res) {
        if (res.ok) return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
        if (locTableMissing(res)) return { ok: false, reason: "no-table" };
        return { ok: false, reason: "load-failed" };
      }).catch(function () { return { ok: false, reason: "load-failed" }; });
  }
  // v146 (Boss order 19 Nov): guest/visitor map — bina login ke live pins.
  // Guest SIRF public view padhta hai (map_public_locations) — is mein
  // phone/email hota hi nahi, is liye guest phone kabhi fetch hi nahi
  // karta (sirf chhupana nahi). View owner (postgres) ke rights se chalta
  // hai — khata_profiles ki RLS guest ko seedha kuch nahi deti (anon probe:
  // []), view se sirf safe columns (naam/photo/role/pata) milte hain. View
  // na ho (migration pending) to "no-table" — map khaali, crash nahi.
  function loadGuestLocations() {
    return sb("map_public_locations?select=user_id,display_name,lat,lng,updated_at,name,avatar_url,business_role,address&order=updated_at.desc&limit=200", {})
      .then(function (res) {
        if (res.ok) return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
        if (locTableMissing(res)) return { ok: false, reason: "no-table" };
        return { ok: false, reason: "load-failed" };
      }).catch(function () { return { ok: false, reason: "load-failed" }; });
  }
  // Apni location update karo (map kholne / refresh par, sirf jab sharing ON ho).
  // Geo fail ho to bhi map aage badhta hai — purani pins dikhti hain.
  function updateMyLocation() {
    if (guestMode || !session) return Promise.resolve({ ok: false, reason: "guest" });
    return getMyPosition().then(function (pos) {
      return saveMyLocation(pos.coords.latitude, pos.coords.longitude);
    }).catch(function (err) {
      return { ok: false, reason: (err && err.locReason) || "geo-failed" };
    });
  }
  // v155: LIVE LOCATION — high-accuracy fix pehle; timeout/unavailable par
  // aik dafa standard-accuracy retry (pin phir bhi update ho, khamoshi se
  // fail na ho). Denied/unsupported par retry nahi — dobara prompt nahi.
  function getMyPositionAccurate() {
    return getMyPosition({ highAccuracy: true }).catch(function (err) {
      var r = err && err.locReason;
      if (r === "timeout" || r === "unavailable") return getMyPosition();
      throw err;
    });
  }
  function updateMyLocationAccurate() {
    if (guestMode || !session) return Promise.resolve({ ok: false, reason: "guest" });
    return getMyPositionAccurate().then(function (pos) {
      var lat = pos.coords.latitude, lng = pos.coords.longitude;
      return saveMyLocation(lat, lng).then(function (res) {
        if (res && res.ok) locLastSent = { lat: lat, lng: lng, at: Date.now() };
        return res;
      });
    }).catch(function (err) {
      return { ok: false, reason: (err && err.locReason) || "geo-failed" };
    });
  }
  // v155: LIVE LOCATION — app khuli ho + sharing ON ho to watchPosition se
  // pin live update hota hai (user jidhar jaye, pin udhar). Battery/data ke
  // liye server write throttled hai: sirf jab >=10m chala ho YA >=15s guzre
  // hon. Tab chhupa ho to watch rukta hai, wapas aate hi dobara chalta hai.
  // Guest kabhi share nahi karta (guards wahi — v140/v71).
  var LOC_WATCH_ID = null;
  var locLastSent = null; // {lat, lng, at} — aakhri server write
  var LOC_LIVE_MIN_DIST_M = 10;
  var LOC_LIVE_MIN_INTERVAL_MS = 15000;
  function locDistM(aLat, aLng, bLat, bLng) {
    var R = 6371000, toRad = Math.PI / 180;
    var dLat = (bLat - aLat) * toRad, dLng = (bLng - aLng) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(aLat * toRad) * Math.cos(bLat * toRad) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(a));
  }
  function maybeSendLiveLocation(lat, lng) {
    if (guestMode || !session || !locSharingOn()) return Promise.resolve({ ok: false, reason: "off" });
    var now = Date.now();
    if (locLastSent) {
      var moved = locDistM(locLastSent.lat, locLastSent.lng, lat, lng);
      if (moved < LOC_LIVE_MIN_DIST_M && (now - locLastSent.at) < LOC_LIVE_MIN_INTERVAL_MS) {
        return Promise.resolve({ ok: false, reason: "throttled" });
      }
    }
    return saveMyLocation(lat, lng).then(function (res) {
      if (res && res.ok) locLastSent = { lat: lat, lng: lng, at: now };
      return res;
    });
  }
  function onLivePosition(pos) {
    if (!pos || !pos.coords) return;
    maybeSendLiveLocation(pos.coords.latitude, pos.coords.longitude);
  }
  function onLivePositionError(err) {
    // Permission wapas le li gayi to watch dobara fix nahi dega — band karo
    // taake "Live" badge jhootha na dikhe. Baaki errors transient hain.
    if (err && err.code === 1) stopLiveWatch();
  }
  function renderLiveBadge() {
    var b = $("mapLiveBadge");
    if (b) b.hidden = (LOC_WATCH_ID === null);
  }
  function startLiveWatch() {
    if (guestMode || !session || !locSharingOn()) return false;
    if (LOC_WATCH_ID !== null) return true;
    if (!navigator.geolocation || !navigator.geolocation.watchPosition) return false;
    try {
      LOC_WATCH_ID = navigator.geolocation.watchPosition(onLivePosition, onLivePositionError,
        { enableHighAccuracy: true, timeout: LOC_GEO_TIMEOUT_MS, maximumAge: 0 });
    } catch (e) { LOC_WATCH_ID = null; return false; }
    renderLiveBadge();
    return true;
  }
  function stopLiveWatch() {
    if (LOC_WATCH_ID !== null) {
      try { if (navigator.geolocation && navigator.geolocation.clearWatch) navigator.geolocation.clearWatch(LOC_WATCH_ID); } catch (e) {}
      LOC_WATCH_ID = null;
    }
    renderLiveBadge();
  }
  // Boot entry — showApp() se: sharing ON ho to foran high-accuracy update
  // (fallback ke saath) + watch shuru. Kabhi boot block nahi karta.
  function startLiveLocation() {
    if (guestMode || !session || !locSharingOn()) { stopLiveWatch(); return false; }
    updateMyLocationAccurate();
    startLiveWatch();
    return true;
  }
  function ensureLeaflet() {
    if (window.L && window.L.map) return Promise.resolve(true);
    if (leafletLoadPromise) return leafletLoadPromise;
    leafletLoadPromise = new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(false); } }, 15000);
      function finish(ok) { if (done) return; done = true; clearTimeout(timer); resolve(ok); }
      try {
        var link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = LEAFLET_CSS_URL; // v141: local file — SRI sirf CDN par hota hai
        document.head.appendChild(link);
        var s = document.createElement("script");
        s.src = LEAFLET_JS_URL; // v141: local file — SW SHELL se cache se aata hai
        s.onload = function () { finish(!!(window.L && window.L.map)); };
        s.onerror = function () { finish(false); };
        document.head.appendChild(s);
      } catch (e) { finish(false); }
    });
    return leafletLoadPromise;
  }
  var mapTileLayer = null;
  // v142: tile providers — OSM pehle (chhoti tiles, slow link ke liye
  // behtareen), Esri fallback (World Street Map, attribution ke saath,
  // koi key nahi). OSM is network par "x-blocked: Access denied" de raha
  // hai (har tile aik hi 6725-byte placeholder) — user ke phone par bhi
  // tiles error hue, is liye 3 errors + 0 loads par khud Esri par badal
  // jata hai. Esri tiles JPEG hain (~17-35 KB) — OSM se bari, lekin jo
  // tile milti hi nahi us se behtareen hai.
  var TILE_PROVIDERS = {
    osm: { url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", maxZoom: 19, attribution: "© OpenStreetMap contributors" },
    esri: { url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", maxZoom: 19, attribution: "Esri, HERE, Garmin, OpenStreetMap contributors, and the GIS user community" }
  };
  var tileProvider = "osm";
  var tileFallbackTried = false;
  var tileStarted = 0, tileLoaded = 0, tileFailed = 0, tilePending = 0;
  var mapTilesBad = false;
  function resetTileCounters() { tileStarted = 0; tileLoaded = 0; tileFailed = 0; tilePending = 0; }
  function showMapLoading(on) { var el = $("mapLoading"); if (el) el.hidden = !on; }
  function showTilesNote(on) { var el = $("mapTilesNote"); if (el) el.hidden = !on; }
  // v144: progress line UI se hata di (Boss order — "ye show na ho") — is liye
  // showTilesProg ab maujood nahi. Counters (tileStarted/tileLoaded/
  // tileFailed) ab bhi chalte hain: 45s watchdog + Esri fallback in par
  // depend karte hain. Note sirf tab jab sab fail hon; pehli error par
  // note dikhana ghalat hota (baaki tiles abhi load ho rahi hoti hain).
  function renderTileProgress() {
    if (tilePending > 0) {
      showTilesNote(false);
    } else {
      mapTilesBad = (tileLoaded === 0 && tileFailed > 0);
      if (mapTilesBad) showTilesNote(true);
      else showTilesNote(false);
    }
  }
  function wireTileLayer(layer) {
    try {
      layer.on("tileloadstart", function () { tileStarted++; tilePending++; renderTileProgress(); });
      layer.on("tileload", function () { tileLoaded++; tilePending = Math.max(0, tilePending - 1); renderTileProgress(); });
      layer.on("tileerror", function () {
        tileFailed++; tilePending = Math.max(0, tilePending - 1); renderTileProgress();
        if (!tileFallbackTried && tileFailed >= 3 && tileLoaded === 0) switchTileProvider();
      });
    } catch (e) {}
  }
  function makeTileLayer() {
    var p = TILE_PROVIDERS[tileProvider] || TILE_PROVIDERS.osm;
    var layer = window.L.tileLayer(p.url, { maxZoom: p.maxZoom, attribution: p.attribution });
    wireTileLayer(layer);
    return layer;
  }
  // Provider badlo — purani layer hatane se us ki atki hui <img> requests
  // cancel hoti hain, phir nayi layer taaza requests bhejti hai.
  function switchTileProvider() {
    if (tileFallbackTried || !mapObj || !window.L) return;
    tileFallbackTried = true;
    tileProvider = "esri";
    try { if (mapTileLayer) mapObj.removeLayer(mapTileLayer); } catch (e) {}
    resetTileCounters();
    mapTileLayer = makeTileLayer();
    try { mapTileLayer.addTo(mapObj); } catch (e) {}
    showTilesNote(false);
  }
  // Tiles dobara mangwao — layer hata kar dobara lagao taake atki hui
  // requests cancel hon (sirf redraw() purani hanging requests ke peeche
  // queue mein khara rehta hai, is liye slow link par bekaar lagta tha).
  function reloadTiles() {
    if (!mapObj || !window.L) return;
    resetTileCounters();
    showTilesNote(false);
    try { if (mapTileLayer) mapObj.removeLayer(mapTileLayer); } catch (e) {}
    mapTileLayer = makeTileLayer();
    try { mapTileLayer.addTo(mapObj); } catch (e) {}
    try { mapObj.invalidateSize(); } catch (e) {}
  }
  function retryMapTiles() { reloadTiles(); }
  // Map object banao — BINA tile layer ke. Layer pins ke baad lagti hai
  // taake pehli view aik hi dafa tiles mangwaye (v141 mein zoom 5 par
  // tiles aati thiin, phir pin par zoom 13 par dobara — do round).
  function initMapObject() {
    if (mapObj) return true;
    if (!window.L || !window.L.map) return false;
    if (!$("mapBox")) return false;
    try {
      mapObj = window.L.map("mapBox", {
        zoomControl: true, touchZoom: true, doubleClickZoom: true,
        scrollWheelZoom: true, minZoom: 3, maxZoom: 19, zoomSnap: 1, zoomDelta: 1
      }).setView([30.3753, 69.3451], 5);
      return true;
    } catch (e) { mapObj = null; return false; }
  }
  function addTileLayerOnce() {
    if (!mapObj || mapTileLayer) return;
    mapTileLayer = makeTileLayer();
    try { mapTileLayer.addTo(mapObj); } catch (e) {}
  }
  // Custom pin — profile photo ho to us ki gol pic, warna naam ke pehle
  // harf wala rang-biranga dot (default Leaflet marker ki PNG images ki
  // zaroorat nahi — local bundle mein images nahi hain). Tooti pic par
  // avatarHtml ka data-fallback initials dikhata hai (document-level
  // error listener, v24.4).
  // v156: online status — location update hi heartbeat hai (app khula +
  // sharing ON ho to updated_at har 15s–2min mein taaza hota hai). 5 min
  // ke andar ki update = online (background throttling ki gunjaish ke
  // saath). updated_at ghalat/ghayab ho to offline — kabhi ghalat Online
  // nahi dikhana.
  var ONLINE_WINDOW_MS = 5 * 60 * 1000;
  function isUserOnline(ts) {
    try {
      var t = new Date(ts).getTime();
      if (!t) return false;
      var age = Date.now() - t;
      return age >= 0 && age < ONLINE_WINDOW_MS;
    } catch (e) { return false; }
  }
  function locMarkerIcon(name, avatarUrl, online) {
    var nm = String(name || tr("Dost"));
    var initial = (nm.trim().charAt(0) || "D").toUpperCase();
    var hue = 0;
    for (var i = 0; i < nm.length; i++) hue = (hue * 31 + nm.charCodeAt(i)) % 360;
    var inner;
    if (avatarUrl) inner = '<span class="map-pin-avatar">' + avatarHtml(avatarUrl, initial) + "</span>";
    else inner = '<span class="map-pin-dot" style="background:hsl(' + hue + ',55%,50%)">' + esc(initial) + "</span>";
    if (online) inner += '<span class="map-pin-online-dot" title="' + esc(tr("Online")) + '"></span>'; // v156: online pin par green dot
    return window.L.divIcon({
      className: "map-pin",
      html: inner,
      iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -18]
    });
  }
  // v144: map popup ke liye profile dhoondo (profiles loadAll mein aa chuki
  // hoti hain — user_locations mein avatar/role/address nahi hote).
  function profileById(id) {
    var found = null;
    (profiles || []).forEach(function (p) { if (p && p.id === id) found = p; });
    return found;
  }
  // v144: pin tap par compact popup card — photo + naam + role badge +
  // pata + phone (Call + WhatsApp). Jo field nahi hai, woh chhup jata hai
  // ya halka fallback dikhta hai — card kabhi khaali ya crash nahi karta
  // (migration na chali ho to bhi: role/address/phone undefined hote hain).
  // v146: isGuest=true par card mein phone KABHI nahi — na row, na tel:/
  // wa.me link. Guest ko sirf naam/role/pata/updated time + Login button
  // (Call/WhatsApp ke liye login lazmi — Boss order). Guest rows mein
  // profile fields view se aate hain (r.name/r.avatar_url/r.business_role/
  // r.address); logged-in rows mein profiles se (profileById).
  function mapUserPopupHtml(r, isGuest) {
    var p = (r && r.user_id) ? profileById(r.user_id) : null;
    var nm = (p && p.name) || (r && r.name) || (r && r.display_name) || tr("Dost");
    var isSelf = !!(r && r.user_id && r.user_id === myId());
    if (isSelf) nm += tr(" • Aap");
    var role = (p && p.business_role) || (r && r.business_role);
    var addr = (p && p.address) || (r && r.address);
    var phone = (!isGuest && p && p.phone) || "";
    var tel = normPhone(phone);
    var html = '<div class="map-user-card">';
    html += '<div class="map-user-top"><span class="map-user-avatar">' + avatarHtml((p && p.avatar_url) || (r && r.avatar_url), initials(nm)) + '</span>';
    html += '<div class="map-user-id"><strong class="map-user-name">' + esc(nm) + "</strong>";
    if (role) html += '<span class="map-user-role">' + esc(role) + "</span>";
    else html += '<span class="map-user-role map-user-role-none">' + esc(tr("Role set nahi hai")) + "</span>";
    html += "</div></div>";
    if (addr) html += '<p class="map-user-addr">' + esc(addr) + "</p>";
    if (isGuest) {
      html += '<p class="map-user-nophone">' + esc(tr("Call ya WhatsApp karne ke liye login karein.")) + "</p>";
      html += '<div class="map-user-actions"><a class="map-user-btn" href="#" data-map-login="1">🔑 ' + esc(tr("Login karein")) + "</a></div>";
    } else if (isSelf) {
      // v196: apna card — khud ko Call/WhatsApp ka button nahi dikhate.
      html += '<p class="map-user-nophone">' + esc(tr("Aap yahan hain")) + "</p>";
    } else if (tel) {
      html += '<div class="map-user-actions">';
      html += '<a class="map-user-btn" href="tel:+' + tel + '">📞 ' + esc(tr("Call karein")) + "</a>";
      html += '<a class="map-user-btn map-user-btn-wa" href="https://wa.me/' + tel + '" target="_blank" rel="noopener">💬 WhatsApp</a>';
      html += "</div>";
      html += '<p class="map-user-phone">' + esc(phone) + "</p>";
    } else {
      html += '<p class="map-user-nophone">' + esc(tr("Phone number nahi diya")) + "</p>";
    }
    html += '<p class="map-user-status ' + (isUserOnline(r && r.updated_at) ? "map-user-online" : "map-user-offline") + '"><span class="map-user-status-dot"></span>' + esc(isUserOnline(r && r.updated_at) ? tr("Online") : tr("Offline")) + "</p>"; // v156: online status
    html += '<p class="map-user-time">' + esc(fmtRelTime(r && r.updated_at)) + "</p>";
    html += "</div>";
    return html;
  }
  function renderMapPins(rows, isGuest, keepView) {
    // v155: keepView=true (15s poll) par map dobara centre/fit NAHI hota —
    // warna user ke pan/zoom se map har poll par wapas khinch jata.
    if (!mapObj || !window.L) return 0;
    try {
      mapMarkers.forEach(function (m) { try { mapObj.removeLayer(m); } catch (e) {} });
      mapMarkers = [];
      var count = 0;
      var bounds = [];
      (rows || []).forEach(function (r) {
        var lat = Number(r.lat), lng = Number(r.lng);
        if (!isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
        var prof = r.user_id ? profileById(r.user_id) : null;
        // v146: guest rows mein avatar view se aata hai (r.avatar_url);
        // logged-in rows mein profiles se — dono mein se jo mile.
        var marker = window.L.marker([lat, lng], { icon: locMarkerIcon(r.display_name, (r && r.avatar_url) || (prof && prof.avatar_url), isUserOnline(r && r.updated_at)) }).addTo(mapObj); // v156: online dot
        try { marker._mapRow = r; } catch (e) {} // v196: locate ko apna pin pehchanne ke liye
        try {
          marker.bindPopup(mapUserPopupHtml(r, isGuest), { maxWidth: 260 });
        } catch (e) {}
        mapMarkers.push(marker);
        bounds.push([lat, lng]);
        count++;
      });
      // v196: apna shared pin aa gaya ho to alag locate marker hata do —
      // warna naam wala pin + locate marker aik hi jagah double hote hain
      // (locate wala upar aa kar naam wale ko chhupa deta hai).
      try { dropLocateMarkerIfOwnPin(rows); } catch (e) {}
      if (!keepView) {
        if (count === 1) mapObj.setView(bounds[0], 10); // v142: zoom 10 (sheher nazar aaye) — 13 par dobara tiles mangwani parti thiin
        else if (count > 1) { try { mapObj.fitBounds(window.L.latLngBounds(bounds).pad(0.2)); } catch (e) {} }
      }
      return count;
    } catch (e) { return 0; }
  }
  // v155: LIVE PINS — map khula ho to doston ke pins taaze rehte hain.
  // (1) Realtime user_locations (publication mein table ho to foran);
  // (2) 15s polling (guaranteed path — publication ke baghair bhi near-live).
  var mapPollTimer = null;
  var rtMapTimer = null;
  function pollMapPins() {
    if (currentView !== "map" || !mapObj || !window.L) return Promise.resolve(false);
    var isGuest = guestMode || !session;
    return (isGuest ? loadGuestLocations() : loadSharedLocations()).then(function (res) {
      if (!res.ok) return false;
      var n = renderMapPins(res.rows || [], isGuest, true);
      mapRowsCache = { rows: res.rows || [], isGuest: isGuest };
      renderMapCount(n);
      var emptyBox = $("mapEmptyBox");
      if (emptyBox) emptyBox.hidden = isGuest || n !== 0;
      return true;
    }).catch(function () { return false; });
  }
  function startMapPolling() {
    if (currentView !== "map" || mapPollTimer) return;
    mapPollTimer = setInterval(function () { pollMapPins(); }, 15000);
  }
  function stopMapPolling() {
    if (mapPollTimer) { clearInterval(mapPollTimer); mapPollTimer = null; }
  }
  function scheduleMapPinsReload() {
    if (currentView !== "map") return;
    if (rtMapTimer) clearTimeout(rtMapTimer);
    rtMapTimer = setTimeout(function () { rtMapTimer = null; pollMapPins(); }, 300);
  }
  function refreshMap() {
    var wrap = $("mapWrap"), emptyBox = $("mapEmptyBox"),
        actions = $("mapActions");
    var isGuest = guestMode || !session;
    // v151: har map entry Map tab se shuru — Nearby box/tabs reset; guest ko toggle dikhta hi nahi.
    nearbyTab = "map";
    var nb0 = $("nearbyShopsBox"); if (nb0) nb0.hidden = true;
    var mb0 = $("mapTabBtn"), nb1 = $("nearbyTabBtn");
    if (mb0) mb0.classList.add("is-active");
    if (nb1) nb1.classList.remove("is-active");
    var tg0 = $("mapViewToggle"); if (tg0) tg0.hidden = isGuest;
    // v146 (Boss order 19 Nov): Map HAR visitor ko dikhta hai — bina
    // login ke bhi. Guest sirf dekhta hai: live pins + info (naam, role,
    // pata, updated time). Phone/Call/WhatsApp nahi, location update/share
    // nahi, refresh button nahi (us ka kaam apni location update karna hai).
    // v141 wala guest empty state hata diya — us ka text ("location nahi
    // dikhti") ab ghalat hai. Guest ka data sirf public view se aata hai.
    if (wrap) wrap.hidden = false;
    if (actions) actions.hidden = isGuest;
    if (emptyBox) emptyBox.hidden = true;
    if ($("mapShareBtn")) $("mapShareBtn").hidden = isGuest;
    resetTileCounters();
    showTilesNote(false);
    setMapMsg("");
    renderMapCount(-1);
    showMapLoading(true);
    var self = (!isGuest && locSharingOn()) ? updateMyLocation() : Promise.resolve(null);
    self.then(function () { return isGuest ? loadGuestLocations() : loadSharedLocations(); }).then(function (res) {
      showMapLoading(false);
      if (!res.ok && res.reason === "no-table") {
        setMapMsg(tr("Map ka table abhi nahi bana — admin ko SQL run karna hai, phir pins dikhenge."));
        return;
      }
      if (!res.ok) {
        setMapMsg(tr("Locations load nahi hui — internet check kar ke dobara try karein."));
        return;
      }
      return ensureLeaflet().then(function (ok) {
        showMapLoading(false);
        if (!ok) { setMapMsg(tr("Map load nahi hua — internet check kar ke dobara try karein.")); return; }
        if (!initMapObject()) { setMapMsg(tr("Map load nahi hua — dobara try karein.")); return; }
        // v142: pehle pins (view set ho jaye), phir tile layer — aik hi
        // dafa tiles mangwaye (zoom 5 phir 13 ka dohra round khatam).
        var n = renderMapPins(res.rows || [], isGuest);
        mapRowsCache = { rows: res.rows || [], isGuest: isGuest }; // v151: Nearby shops list isi data se
        setMapMsg("");
        renderMapCount(n);
        // v146: share CTA sirf logged-in ko — guest ke liye emptyBox ka
        // "Account se share karein" text ghalat hai (guest ka Account
        // sharing nahi hota); guest ko 0 pins par count subtitle hi kaafi.
        if (emptyBox) emptyBox.hidden = isGuest || n !== 0;
        addTileLayerOnce();
        if (mapTileLayer && mapTilesBad) reloadTiles();
        else if (mapTileLayer) { try { mapTileLayer.redraw(); } catch (e) {} }
        // Tiles atki hon to 45s baad fallback check — sirf error par nahi,
        // HANG par bhi. v143: <img> loads ka koi timeout nahi hota; slow
        // link par request latki reh sakti hai aur tileerror kabhi fire
        // nahi hota — pehle wali shart (failed>0) hang case ko kabhi
        // pakadti hi nahi thi, jabke comment wahi kehta tha. 45s mein
        // zero tiles load hon + kam se kam aik tile mangi gayi ho to
        // doosra provider try karo (layer hatane se atki requests cancel
        // hoti hain). Sirf aik dafa (tileFallbackTried guard).
        setTimeout(function () {
          if (mapObj && tileLoaded === 0 && (tileFailed > 0 || tileStarted > 0) && !tileFallbackTried) switchTileProvider();
        }, 45000);
        try { mapObj.invalidateSize(); } catch (e) {}
      });
    });
  }
  // Apni location share karo — Account toggle aur map ke "share karein"
  // button dono yahi use karte hain. say = message kahan likhna hai
  // (setLocMsg ya setMapMsg). ON pehle se ho to sirf dobara update karo.
  function shareMyLocation(say) {
    say = say || setMapMsg;
    if (guestMode || !session) { say(tr("Location share karne ke liye pehle login karein.")); return Promise.resolve(false); }
    if (locSharingOn()) {
      say(tr("Location update ho rahi hai…"));
      return updateMyLocation().then(function (res) {
        if (res && res.ok) { say(""); startLiveWatch(); return true; }
        say(tr("Location save nahi hui — internet check kar ke dobara try karein."));
        return false;
      });
    }
    say(tr("Location li ja rahi hai — phone par Allow dabayein…"));
    return getMyPosition().then(function (pos) {
      return saveMyLocation(pos.coords.latitude, pos.coords.longitude);
    }).then(function (res) {
      if (!res || !res.ok) {
        if (res && res.reason === "no-table") say(tr("Location save nahi hui — map ka table abhi nahi bana (SQL run karna baaki hai)."));
        else say(tr("Location save nahi hui — internet check kar ke dobara try karein."));
        return false;
      }
      setLocSharing(true);
      renderLocToggle();
      startLiveWatch(); // v155: live tracking shuru
      say(tr("Location share on ho gaya — map par aap ka pin dikhega jab app khuli ho."));
      return true;
    }).catch(function (err) {
      var r = err && err.locReason;
      if (r === "denied") say(tr("Location ki ijazat nahi mili — phone ki Settings se location allow karein, phir dobara try karein."));
      else if (r === "timeout") say(tr("Location waqt par nahi mili — dobara try karein."));
      else if (r === "unsupported") say(tr("Is browser mein location support nahi hai."));
      else say(tr("Location nahi mili — dobara try karein."));
      return false;
    });
  }
  function onLocToggle() {
    if (guestMode || !session) { setLocMsg(tr("Location share karne ke liye pehle login karein.")); return; }
    if (locSharingOn()) {
      // Band karo — pehle server par sharing_enabled=false, phir local off.
      // Server fail ho to toggle ON hi rehta hai (jhootha "band" nahi).
      setLocMsg(tr("Location share band ho raha hai…"));
      stopSharingLocation().then(function (res) {
        if (!res.ok) { setLocMsg(tr("Band nahi ho saka — internet check kar ke dobara try karein.")); return; }
        setLocSharing(false);
        renderLocToggle();
        stopLiveWatch(); // v155: live tracking band
        setLocMsg(tr("Location share band ho gaya — aap ka pin map se hat gaya."));
      });
      return;
    }
    // ON karo — shareMyLocation (map wala button bhi yahi use karta hai).
    shareMyLocation(setLocMsg);
  }
  // v142: "Meri location" (locate) — map ko apni location par centre karo.
  // SIRF local hai: koi upload nahi hota (sharing toggle se bilkul alag) —
  // locate dabane se sharing ON nahi hoti. Tiles fail hon to bhi kaam karta
  // hai (marker DOM hai, tiles par depend nahi).
  // v196: apna pin doston jaisa dikhe — neela dot nahi. Neeche ke do
  // helper isi liye hain: apna shared pin pehle se map par ho to locate
  // doosra marker NAHI lagata (warna naam wala pin neeche chhup jata hai).
  function ownPinNear(lat, lng, r) {
    if (!r) return false;
    var rlat = Number(r.lat), rlng = Number(r.lng);
    if (!isFinite(rlat) || !isFinite(rlng)) return false;
    var dLa = rlat - lat, dLn = (rlng - lng) * Math.cos(lat * Math.PI / 180);
    return Math.sqrt(dLa * dLa + dLn * dLn) < 0.001; // ~100m
  }
  // Render hui rows mein apna shared pin dhoondo (GPS fix ke ~100m andar).
  function findOwnMapPin(lat, lng) {
    try {
      var me = myId();
      if (!me) return null;
      for (var i = 0; i < mapMarkers.length; i++) {
        var mk = mapMarkers[i];
        var r = mk && mk._mapRow;
        if (!r || r.user_id !== me) continue;
        if (ownPinNear(lat, lng, r)) return mk;
      }
    } catch (e) {}
    return null;
  }
  // Pins dobara render hon par: apna shared pin aa gaya ho to alag locate
  // marker hata do (warna aik hi jagah do marker — locate wala upar).
  function dropLocateMarkerIfOwnPin(rows) {
    if (!mapLocateMarker || !mapObj || !window.L) return;
    var ll = null;
    try { ll = mapLocateMarker.getLatLng && mapLocateMarker.getLatLng(); } catch (e) {}
    if (!ll) return;
    var me = myId();
    if (!me) return;
    (rows || []).forEach(function (r) {
      if (r && r.user_id === me && ownPinNear(ll.lat, ll.lng, r)) {
        try { mapObj.removeLayer(mapLocateMarker); } catch (e) {}
        mapLocateMarker = null;
      }
    });
  }
  var mapLocateMarker = null;
  function locateMe() {
    if (!mapObj || !window.L) { setMapMsg(tr("Map load nahi hua — dobara try karein.")); return Promise.resolve(false); }
    setMapMsg(tr(tr("Location li ja rahi hai — phone par Allow dabayein…")));
    return getMyPosition().then(function (pos) {
      var lat = pos.coords.latitude, lng = pos.coords.longitude;
      try { if (mapLocateMarker) mapObj.removeLayer(mapLocateMarker); } catch (e) {}
      mapLocateMarker = null;
      // v196: apna shared pin pehle se map par hai to doosra marker nahi —
      // bas us pin par le jao + uska card (naam • Aap) kholo.
      var ownPin = findOwnMapPin(lat, lng);
      if (ownPin) {
        try {
          if (mapObj.flyTo) mapObj.flyTo([lat, lng], 15, { duration: 1 });
          else mapObj.setView([lat, lng], 15);
        } catch (e) { try { mapObj.setView([lat, lng], 15); } catch (e2) {} }
        try { ownPin.openPopup(); } catch (e) {}
        setMapMsg("");
        return true;
      }
      try {
        // v196: sharing OFF / pin abhi nahi — phir bhi naam wala pin
        // (initial/photo + online dot), doston jaisa; neela dot nahi.
        var meProf = profileById(myId());
        var meName = myName() || tr("Aap");
        mapLocateMarker = window.L.marker([lat, lng], { icon: locMarkerIcon(meName, (meProf && meProf.avatar_url) || "", true) }).addTo(mapObj);
        mapLocateMarker.bindPopup("<strong>" + esc(meName) + "</strong><br>" + esc(tr("Aap yahan hain")), { maxWidth: 260 });
      } catch (e) {}
      try {
        if (mapObj.flyTo) mapObj.flyTo([lat, lng], 15, { duration: 1 });
        else mapObj.setView([lat, lng], 15);
      } catch (e) { try { mapObj.setView([lat, lng], 15); } catch (e2) {} }
      setMapMsg("");
      return true;
    }).catch(function (err) {
      var r = err && err.locReason;
      if (r === "denied") setMapMsg(tr("Location ki ijazat nahi mili — phone ki Settings se location allow karein, phir dobara try karein."));
      else if (r === "timeout") setMapMsg(tr(tr("Location waqt par nahi mili — dobara try karein.")));
      else if (r === "unsupported") setMapMsg(tr(tr("Is browser mein location support nahi hai.")));
      else setMapMsg(tr(tr("Location nahi mili — dobara try karein.")));
      return false;
    });
  }

  function ensureProfile() {
    var u = session.user;
    // Check first: if the profile already exists, leave it alone.
    // (Old code overwrote it on every login with the signup-time name/number —
    // a number changed in settings reverted to the old one on next login.)
    return sb("khata_profiles?id=eq." + encodeURIComponent(u.id) + "&select=id,phone", {}).then(function (res) {
      if (res.ok && res.body && res.body.length) {
        // v251 PERMANENT: profile hai lekin phone khali aur signup metadata
        // mein number hai to backfill — warna manual-contact auto-link
        // kabhi match nahi hota tha (Hamza case ki asal wajah).
        var meta0 = u.user_metadata || {};
        if (!res.body[0].phone && meta0.phone && normPhone(meta0.phone)) {
          return sb("khata_profiles?id=eq." + encodeURIComponent(u.id), { method: "PATCH", prefer: "return=minimal", body: { phone: normPhone(meta0.phone) } }).then(function(){}, function(){});
        }
        return;
      }
      var meta = u.user_metadata || {};
      var name = meta.full_name || "";
      var phone = meta.phone || "";
      var body = { id: u.id, name: name, email: u.email || "", phone: phone || null };
      return sb("khata_profiles?on_conflict=id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: body
      }).then(function (res2) {
        if (res2.ok) return;
        // If the phone column doesn't exist yet (v2 SQL not run), save without the phone.
        if (res2.body && res2.body.code === "42703") {
          delete body.phone;
          return sb("khata_profiles?on_conflict=id", {
            method: "POST",
            prefer: "resolution=merge-duplicates,return=minimal",
            body: body
          }).then(function (res3) {
            if (!res3.ok) throw new Error("profile save failed");
          });
        }
        throw new Error("profile save failed");
      });
    });
  }

  function communityOnboardingKey(email) {
    return "easykhata_community_onboarding_v1_" + String(email || "").trim().toLowerCase();
  }
  var signupCommunityIntentMemory = null;
  function signupCommunityIntentKey(email) { return "easykhata_signup_community_intent_v1_" + String(email||"").trim().toLowerCase(); }
  function saveSignupCommunityIntent(intent, username) {
    signupCommunityIntentMemory = {intent:intent,username:username||""};
    try { window.localStorage.setItem(signupCommunityIntentKey($("authEmail").value), JSON.stringify(signupCommunityIntentMemory)); } catch(e) {}
  }
  function openPendingCommunityOnboarding() {
    var email=(session&&session.user&&session.user.email)||"";
    var shouldOpen=false, intent=null;
    try {
      if(window.localStorage.getItem(communityOnboardingKey(email))) {
        shouldOpen=true;
        window.localStorage.removeItem(communityOnboardingKey(email));
      }
      if(shouldOpen) {
        intent=JSON.parse(window.localStorage.getItem(signupCommunityIntentKey(email))||"null");
        window.localStorage.removeItem(signupCommunityIntentKey(email));
      }
    } catch(e) {}
    if(!shouldOpen)return;
    setTimeout(function(){
      if(!session||guestMode)return;
      var tab=intent&&intent.intent==="create"?"create":"join";
      openCommunityModal(tab);
      if(tab==="join"&&intent&&intent.username) $("joinCommunityUsername").value=String(intent.username).toLowerCase();
    },900);
  }
  function loadSignupCommunityDirectory(search) {
    var list=$("signupCommunityDirectory"); if(!list)return;
    list.innerHTML=tr('<p class="muted">Groups load ho rahe hain…</p>');
    sb("rpc/khata_list_communities",{method:"POST",body:{p_search:search||""}}).then(function(res){
      if(!res.ok)throw new Error("directory");
      var rows=Array.isArray(res.body)?res.body:[];
      list.innerHTML="";
      if(!rows.length){var empty=document.createElement("p");empty.className="community-empty";empty.textContent=tr("Koi public group nahi mila. Aap apna group create kar sakte hain.");list.appendChild(empty);return;}
      rows.forEach(function(w){
        var card=document.createElement("article");card.className="community-card";
        var title=document.createElement("strong");title.textContent=w.community_name;
        var handle=document.createElement("span");handle.className="community-handle";handle.textContent="@"+w.community_username;
        var meta=document.createElement("small");meta.textContent=(w.member_count||0)+" members"+(w.description?" · "+w.description:"");
        var pick=document.createElement("button");pick.type="button";pick.className="btn btn-primary community-join-pick";pick.textContent="Select group";
        pick.addEventListener("click",function(){
          saveSignupCommunityIntent("join",w.community_username);
          $("signupCommunityChoice").textContent=tr("Group select ho gaya: ")+w.community_name+" (@"+w.community_username+tr("). Account banane ke baad password darj karke join request bhej dein.");
          $("signupCommunityChoice").className="msg ok";
          $("signupCommunityChoice").className="msg ok";
        });
        card.appendChild(title);card.appendChild(handle);card.appendChild(meta);card.appendChild(pick);list.appendChild(card);
      });
    }).catch(function(){list.innerHTML=tr('<p class="community-empty">Group list nahi khul saki. Internet check karke dobara try karein.</p>');});
  }

  function afterAuth(res, isSignup) {
    var body = res.body || {};
    if (!body.access_token) {
      var pendingUser = body.user || (body.id && body.email ? body : null);
      if (pendingUser) {
        if (isSignup) {
          try { window.localStorage.setItem(communityOnboardingKey(pendingUser.email), "1"); } catch(e) {}
        }
        setAuthMsg(tr("Account ban gaya! Email mein bheja gaya confirmation link khol kar account confirm karein, phir login karein. Us ke baad aap apna hisaab shuru kar sakte hain ya group bana/join kar sakte hain."), true);
        authMode = "login";
        renderAuthMode();
        return;
      }
      setAuthMsg(authErrorText(res), false);
      return;
    }
    saveSession(res.body);
    setAuthMsg(tr("Ho gaya!"), true);
    ensureProfile().catch(function () {}).then(function () {
      showApp();
      loadAll();
      maybeOfferGuestMigration();
      if(isSignup) {
        try { window.localStorage.setItem(communityOnboardingKey(email), "1"); } catch(e) {}
      }
      openPendingCommunityOnboarding();
    });
  }

  function doAuth(isRetry) {
    var email = $("authEmail").value.trim();
    var password = $("authPassword").value;
    var name = $("authName").value.trim();
    var phone = $("authPhone").value.trim();
    if (!email || !password) { setAuthMsg(tr("Email aur password zaroori hain."), false); return; }
    if (authMode === "signup" && !name) { setAuthMsg(tr("Apna naam likhein."), false); return; }
    if (authMode === "signup" && phone && !normPhone(phone)) { setAuthMsg(tr("Sahi phone number likhein (example: 0300 1234567)."), false); return; }
    // v79 (#7): server (Supabase Auth) ab kam se kam 8 harf mangta hai.
    // Sirf SIGNUP par 8 check karo — login par nahi, warna purane 6-7 harf
    // wale password se login band ho jayega (server login par length nahi
    // check karta, sirf signup/change par).
    if (authMode === "signup" && password.length < 8) { setAuthMsg(tr("Password kam se kam 8 harf ka ho."), false); return; }
    var btn = $("authSubmitBtn");
    var isSignup = authMode === "signup";
    if(isSignup){try{if(signupCommunityIntentMemory)window.localStorage.setItem(signupCommunityIntentKey(email),JSON.stringify(signupCommunityIntentMemory));var pendingIntent=window.localStorage.getItem(signupCommunityIntentKey(email));if(!pendingIntent)saveSignupCommunityIntent("join","");}catch(e){}}
    btn.disabled = true;
    var p = isSignup
      ? authCall("/signup", { email: email, password: password, data: { full_name: name, phone: phone || "", app: "easy-khata" } })
      : authCall("/token?grant_type=password", { email: email, password: password });
    p.then(function (res) {
      if (btn) btn.disabled = false;
      if (!res.ok && !(res.body && res.body.access_token)) {
        setAuthMsg(authErrorText(res), false);
        // If the email is already registered, switch straight to login mode —
        // so the user doesn't have to tap signup again.
        var raw = res.body && (res.body.msg || res.body.message || "");
        if (/already registered|already exists/i.test(raw)) {
          authMode = "login";
          renderAuthMode();
        }
        return;
      }
      afterAuth(res, isSignup);
    }).catch(function (err) {
      if (btn) btn.disabled = false;
      // v137: login timeout par aik dafa khud dobara koshish karein (dobara
      // 60s budget) — slow link par pehli koshish aksar adhoori rehti hai.
      // Sirf login par, sirf aik dafa. NOTE: click handler event object bhejta
      // hai, is liye truthiness check NAHI — sirf isRetry === true rokta hai.
      if (err && err.message === "request-timeout" && !isSignup && isRetry !== true) {
        setAuthMsg(tr("Internet slow hai — dobara koshish ho rahi hai…"), false);
        setTimeout(function () { doAuth(true); }, 2000);
        return;
      }
      // v138: auto-retry bhi timeout ho to button dobara usable hai (upar
      // btn.disabled = false ho chuka) — user ko saaf batao ke net bahut
      // slow hai aur woh khud dobara try kare. Speed ka number NAHI likhte —
      // app speed napta nahi, sirf timeout janta hai.
      if (err && err.message === "request-timeout" && !isSignup && isRetry === true) {
        setAuthMsg(tr("Net bahut slow hai — login poora nahi ho saka. Speed behtar hote hi 'Login karein' dobara dabayein."), false);
        return;
      }
      setAuthMsg(authNetErrText(err), false);
    });
  }

  /* ---------- forgot password / reset ---------- */
  function setForgotMsg(text, ok) {
    var el = $("forgotMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function setResetMsg(text, ok) {
    var el = $("resetMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function showForgot(show) {
    $("authForm").hidden = show;
    $("forgotBox").hidden = !show;
    if (show) {
      $("resetBox").hidden = true;
      setForgotMsg("");
      var em = $("authEmail").value.trim();
      if (em) $("forgotEmail").value = em;
    }
  }
  function wireEye(btnId, inputId) {
    var b = $(btnId), inp = $(inputId);
    if (!b || !inp) return;
    b.addEventListener("click", function () {
      var show = inp.type === "password";
      inp.type = show ? "text" : "password";
      b.textContent = show ? "🙈" : "👁️";
      b.setAttribute("title", show ? "Hide password" : "Show password");
    });
  }
  function doForgot() {
    var email = $("forgotEmail").value.trim();
    if (!email) { setForgotMsg(tr("Apna email likhein."), false); return; }
    var btn = $("forgotSendBtn");
    btn.disabled = true;
    authCall("/recover", { email: email, redirect_to: window.location.origin + "/" })
      .then(function (res) {
        if (btn) btn.disabled = false;
        if (!res.ok) { setForgotMsg(authErrorText(res), false); return; }
        setForgotMsg(tr("Reset link bhej diya — apna inbox (aur spam/junk bhi) check karein."), true);
      }).catch(function (err) {
        if (btn) btn.disabled = false;
        setForgotMsg(authNetErrText(err), false);
      });
  }
  function updatePassword(pw) {
    return fetchWithTimeout(API + "/auth/v1/user", {
      method: "PUT",
      headers: { "apikey": ANON, "Authorization": "Bearer " + authToken(), "Content-Type": "application/json" },
      body: JSON.stringify({ password: pw })
    }, AUTH_TIMEOUT_MS).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; })
        .catch(function () { return { ok: r.ok, status: r.status, body: null }; });
    });
  }
  function setPassMsg(text, ok) {
    var el = $("passMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function doChangePass() {
    var p1 = $("newPass1").value;
    var p2 = $("newPass2").value;
    if (!p1 || p1.length < 8) { setPassMsg(tr("Password kam se kam 8 harf ka ho."), false); return; }
    if (p1 !== p2) { setPassMsg("Dono password aik jaise hon.", false); return; }
    var btn = $("savePassBtn");
    btn.disabled = true;
    updatePassword(p1).then(function (res) {
      if (btn) btn.disabled = false;
      if (!res.ok) { setPassMsg(authErrorText(res), false); return; }
      $("newPass1").value = "";
      $("newPass2").value = "";
      setPassMsg("Password badal gaya!", true);
    }).catch(function (err) {
      if (btn) btn.disabled = false;
      setPassMsg(authNetErrText(err), false);
    });
  }
  function doReset() {
    var p1 = $("resetPassword").value;
    var p2 = $("resetPassword2").value;
    if (!p1 || p1.length < 8) { setResetMsg(tr("Password kam se kam 8 harf ka ho."), false); return; }
    if (p1 !== p2) { setResetMsg("Dono password aik jaise hon.", false); return; }
    var btn = $("resetBtn");
    btn.disabled = true;
    updatePassword(p1).then(function (res) {
      if (btn) btn.disabled = false;
      if (!res.ok) { setResetMsg(authErrorText(res), false); return; }
      $("resetPassword").value = "";
      $("resetPassword2").value = "";
      saveSession(null);
      showAuth();
      setAuthMsg(tr("Password badal gaya — naye password se login karein."), true);
    }).catch(function (err) {
      if (btn) btn.disabled = false;
      setResetMsg(authNetErrText(err), false);
    });
  }
  // If the app is opened from an email reset/confirm link, grab that session.
  function handleAuthHash() {
    var h = window.location.hash || "";
    if (h.indexOf("access_token=") === -1) return false;
    var params = {};
    h.slice(1).split("&").forEach(function (kv) {
      var p = kv.split("=");
      params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || "");
    });
    if (!params.access_token) return false;
    saveSession({ access_token: params.access_token, refresh_token: params.refresh_token || "", user: null, token_type: params.token_type || "bearer", expires_in: Number(params.expires_in || 3600) });
    try { window.history.replaceState(null, "", window.location.pathname + window.location.search); } catch (e) {}
    if (params.type === "recovery") {
      showAuth();
      $("resetBox").hidden = false;
      return true;
    }
    authValidate();
    return true;
  }

  function authValidate() {
    if (!session || !session.access_token) {
      // v24.1: koi login session nahi to app seedha guest dashboard kholta
      // hai — login screen pehle nahi dikhti. Login/Sign-up navbar ke
      // login icon se khulta hai.
      enterGuestMode();
      return;
    }
    // v212: BOOT KABHI NETWORK PAR NA ATKE — session ho to home screen foran
    // dikhao (showApp + loadAll cache-first), auth check peeche se background
    // mein chale. Pehle: /auth/v1/user (60s timeout) ka jawab aane tak splash
    // hi rehta tha — slow/offline link par app 60s tak "loading" lagta tha
    // (6s fallback sirf splash chhupata tha, peeche login screen hoti thi).
    // loadAll khud cache-first paint karta hai aur offline ko sambhalta hai
    // (cache na ho to bhi khaali/offline state render hoti hai), is liye
    // network fail par bhi home screen khulti hai — splash par atakna namumkin.
    showApp();
    loadAll();
    maybeShowPinLock(); // v78: PIN set ho to lock screen (pehle — v190)
    // v137: boot check bhi 25s budget par — 8s par slow link par har reopen
    // session check fail karta tha. v138: 60s (AUTH_TIMEOUT_MS) — 0.07 KB/s
    // par 25s mein TLS hi poora nahi hota.
    fetchWithTimeout(API + "/auth/v1/user", {
      headers: { "apikey": ANON, "Authorization": "Bearer " + session.access_token }
    }, AUTH_TIMEOUT_MS).then(function (r) {
      if (r.ok) return r.json();
      if (session.refresh_token) {
        return authCall("/token?grant_type=refresh_token", { refresh_token: session.refresh_token })
          .then(function (res) {
            if (res.ok && res.body && res.body.access_token) { saveSession(res.body); return res.body.user; }
            throw new Error("expired");
          });
      }
      throw new Error("expired");
    }).then(function (user) {
      if (user && session) { session.user = user; saveSession(session); }
      // v212: app pehle se khula hai — dobara showApp/loadAll nahi (loadAll
      // khud background mein taaza kar chuka hai).
      openPendingCommunityOnboarding(); // signup email confirmation ke baad bhi group setup khule
      // v74: refresh par dobara offer NAHI — sirf login/signup ke waqt (afterAuth).
    }).catch(function (e) {
      // v24.8: network fail (offline) session EXPIRE nahi hota — sirf
      // "expired" (401 / refresh fail) par session wipe + guest.
      if (e && e.message === "expired") {
        saveSession(null);
        enterGuestMode();
        return;
      }
      // v212: app pehle se khula hai (cache ya offline state) — network fail
      // par kuch na karo; loadAll khud offline badge + message dikhata hai.
      // Session localStorage mein mehfooz rehta hai, dobara kholne par wahi
      // session retry hoga. (Pehle yahan login screen dikhti thi.)
    });
  }

  /* ---------- data ---------- */
  function tableMissing(res) {
    if (res.status === 404) return true;
    var code = res.body && res.body.code;
    return code === "PGRST205" || code === "42P01";
  }

  function profilesQuery(withPhone) {
    // v24.4: avatar_url + username bhi load karo. Root cause (live DB se sabit):
    // save PATCH avatar_url likhta tha aur Storage upload bhi hota tha, lekin
    // ye SELECT columns hi nahi mangta tha — refresh ke baad me.avatar_url
    // undefined hota tha aur pic gayab ho jati thi (sirf initials dikhte the).
    return sb("khata_profiles?select=id,name,email,created_at,avatar_url,username,active_workspace_id,monthly_budget,savings_goal" + (withPhone ? ",phone" : "") + ",business_role,address,business_name,bio&order=name.asc"); // v116: monthly_budget bhi; v117: savings_goal bhi; v144: business_role + address bhi (map popup card); v148: business_name + bio bhi (proper profile)
  }

  function renderWorkspaceBar() {
    var bar=$("workspaceBar"); if(!bar)return;
    bar.hidden=guestMode||!session; if(bar.hidden)return;
    var sel=$("workspaceSelect"), active=null; sel.innerHTML="";
    workspaces.forEach(function(w){var o=document.createElement("option");o.value=w.id;o.textContent=(w.type==="personal"?"Personal · ":"Business · ")+w.name;o.setAttribute("data-ic",w.type==="business"?"🏢":"👤");sel.appendChild(o);if(w.id===currentWorkspaceId)active=w;});
    sel.value=currentWorkspaceId;
    cdSync(sel); // v73: custom dropdown ka label + menu fresh karo
    // v70: bar icon follows the active workspace — business 🏢, personal 👤.
    var ic=$("workspaceIcon"); if(ic)ic.textContent=active&&active.type==="business"?"🏢":"👤";
    closeWorkspaceMenu();
    $("workspaceInviteBtn").hidden=!active||active.type!=="business";
    $("workspaceMembersBtn").hidden=!active||active.type!=="business";
    $("workspaceSetupBtn").hidden=!active||active.type!=="business"||active.community_listed||active.current_role!=="owner";
  }
  /* ---------- Workspace menu (v70) ---------- */
  // Bar par sirf switcher + ⋯ dikhta hai; baaki group actions menu ke
  // andar hain (page ke andar, aik tap door). Buttons ki ids/handlers wahi
  // hain — sirf markup badla hai, is liye koi binding nahi badli.
  function openWorkspaceMenu(){var m=$("workspaceMenu");if(!m)return;m.hidden=false;$("workspaceMenuBtn").setAttribute("aria-expanded","true");}
  function closeWorkspaceMenu(){var m=$("workspaceMenu");if(!m||m.hidden)return;m.hidden=true;$("workspaceMenuBtn").setAttribute("aria-expanded","false");}
  function toggleWorkspaceMenu(){$("workspaceMenu").hidden?openWorkspaceMenu():closeWorkspaceMenu();}
  /* ---------- Custom dropdowns (v73) ----------
     Native <select> ka popup OS ka hota hai — dark, app design se bilkul
     alag (screenshot mein workspace switcher aisa hi dikh raha tha). Is liye
     har select ke saath aik custom button + menu lagta hai; asli select
     chhupa rehta hai aur STATE STORE ka kaam karta hai — us ki value aur
     change handlers sab waisay hi chalte hain, is liye purani logic mein
     koi tabdeeli nahi. Menu share-sheet wale radio style mein hai. */
  function cdItemHtml(opt, currentValue) {
    var active = opt.value === currentValue;
    var ic = opt.getAttribute("data-ic") || "";
    return '<button type="button" class="cd-item' + (active ? " is-active" : "") + '" role="option" aria-selected="' + active + '" data-value="' + esc(opt.value) + '">' +
      (ic ? '<span class="cd-item-ic" aria-hidden="true">' + esc(ic) + '</span>' : "") +
      '<span class="cd-item-label">' + esc(opt.textContent) + '</span>' +
      '<span class="cd-radio" aria-hidden="true"></span></button>';
  }
  function cdSync(sel) {
    if (!sel) return;
    var wrap = sel.parentElement;
    if (!wrap || !wrap.classList.contains("cd-wrap")) return;
    var btn = wrap.querySelector(".cd-btn"), menu = wrap.querySelector(".cd-menu");
    if (!btn || !menu) return;
    btn.disabled = !!sel.disabled;
    var label = sel.selectedOptions && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : "";
    btn.querySelector(".cd-btn-label").textContent = label || "";
    var html = "";
    Array.prototype.forEach.call(sel.childNodes, function (node) {
      if (node.tagName === "OPTGROUP") {
        html += '<div class="cd-group">' + esc(node.label || "") + '</div>';
        Array.prototype.forEach.call(node.childNodes, function (o) { if (o.tagName === "OPTION") html += cdItemHtml(o, sel.value); });
      } else if (node.tagName === "OPTION") {
        html += cdItemHtml(node, sel.value);
      }
    });
    menu.innerHTML = html || tr('<div class="cd-empty">Koi option nahi</div>');
  }
  function cdCloseAll() {
    document.querySelectorAll(".cd-menu").forEach(function (m) { m.hidden = true; });
    document.querySelectorAll(".cd-btn").forEach(function (b) { b.setAttribute("aria-expanded", "false"); });
  }
  // v86: menu position:fixed hai — button ke viewport rect se lagta hai,
  // is liye scrolling modal/list ke andar bhi cut nahi hota. Neeche jagah na
  // ho to upar khulta hai; dayein kinare se bahar nahi jata. jsdom mein
  // measurements 0 hote hain — wahan fallback (left/top button rect se).
  function cdPositionMenu(sel) {
    var wrap = sel.parentElement;
    if (!wrap || !wrap.classList.contains("cd-wrap")) return;
    var menu = wrap.querySelector(".cd-menu"), btn = wrap.querySelector(".cd-btn");
    if (!menu || !btn) return;
    var r = btn.getBoundingClientRect ? btn.getBoundingClientRect() : { left: 0, top: 0, bottom: 0, width: 0 };
    var vw = window.innerWidth || document.documentElement.clientWidth || 360;
    var vh = window.innerHeight || document.documentElement.clientHeight || 640;
    menu.style.visibility = "hidden";
    menu.style.minWidth = Math.min(Math.max(180, r.width || 0), Math.max(180, vw - 16)) + "px";
    menu.style.left = "0px";
    menu.style.top = "0px";
    var mw = menu.offsetWidth || 0, mh = menu.offsetHeight || 0;
    var left = r.left || 0;
    if (mw > 0) left = Math.max(8, Math.min(left, vw - mw - 8));
    var top = (r.bottom || 0) + 6;
    if (mh > 0 && top + mh > vh - 8 && (r.top || 0) - 6 - mh >= 8) top = (r.top || 0) - 6 - mh;
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    menu.style.visibility = "";
  }
  function cdToggle(sel) {
    if (!sel) return;
    var wrap = sel.parentElement;
    if (!wrap || !wrap.classList.contains("cd-wrap")) return;
    var menu = wrap.querySelector(".cd-menu"), btn = wrap.querySelector(".cd-btn");
    if (!menu || !btn || sel.disabled) return;
    var willOpen = menu.hidden;
    cdCloseAll();
    closeWorkspaceMenu();
    if (willOpen) { cdSync(sel); menu.hidden = false; btn.setAttribute("aria-expanded", "true"); cdPositionMenu(sel); }
  }
  function cdPick(sel, value) {
    if (!sel) return;
    sel.value = value;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    cdSync(sel);
    cdCloseAll();
  }
  function cdAttach(sel) {
    if (!sel || sel.dataset.cdAttached) return;
    if (sel.hasAttribute("data-native")) return; // v84: native select — custom dropdown nahi
    sel.dataset.cdAttached = "1";
    sel.classList.add("cd-native");
    var wrap = document.createElement("div");
    wrap.className = "cd-wrap";
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cd-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = '<span class="cd-btn-label"></span><span class="cd-chevron" aria-hidden="true">⌄</span>';
    var menu = document.createElement("div");
    menu.className = "cd-menu";
    menu.hidden = true;
    menu.setAttribute("role", "listbox");
    wrap.appendChild(btn);
    wrap.appendChild(menu);
    // Label (agar select se jura ho) ab button ki taraf ishara kare.
    try { var lab = document.querySelector('label[for="' + sel.id + '"]'); if (lab && sel.id) { btn.id = "cdBtn-" + sel.id; lab.htmlFor = btn.id; } } catch (e) {}
    sel.addEventListener("change", function () { cdSync(sel); }); // v86: programmatic set par bhi label taaza
    btn.addEventListener("click", function (e) { e.stopPropagation(); cdToggle(sel); });
    menu.addEventListener("click", function (e) {
      var item = e.target.closest ? e.target.closest(".cd-item") : null;
      if (!item) return;
      cdPick(sel, item.getAttribute("data-value"));
    });
    cdSync(sel);
  }
  function cdAttachStatic() {
    ["workspaceSelect", "txnPerson", "txnFilterPerson", "adminUserStatus", "adminUserSort", "adminCommunityStatus", "adminMemberCommunityFilter", "workspaceInviteRole", "txnRepeatFreq", "txnRepeatDay", "txnCategory", "diaryCategory", "myRole"].forEach(function (id) { // v113: category is a custom dropdown too; v144: myRole bhi
      var sel = $(id);
      if (sel) cdAttach(sel);
    });
  }
  function cdAttachIn(container) {
    if (!container) return;
    container.querySelectorAll("select").forEach(function (sel) { cdAttach(sel); });
  }
  function loadWorkspaces(){
    return sb("khata_workspaces?select=id,name,type,created_by,status,community_username,community_listed&status=eq.active&order=created_at.asc").then(function(res){
      if(!res.ok)throw new Error("workspaces load failed");
      workspaces=Array.isArray(res.body)?res.body:[];
      if(!workspaces.some(function(w){return w.id===currentWorkspaceId;}))throw new Error("active workspace inaccessible");
      return sb("khata_workspace_members?select=workspace_id,role&user_id=eq."+encodeURIComponent(myId())+"&status=eq.active").then(function(mr){
        var roles=mr.ok&&Array.isArray(mr.body)?mr.body:[];
        workspaces.forEach(function(w){var m=roles.filter(function(x){return x.workspace_id===w.id;})[0];w.current_role=m?m.role:""});
        renderWorkspaceBar();return workspaces;
      });
    });
  }
  function switchWorkspace(id){
    if(!id||id===currentWorkspaceId)return;
    // Pin pre-tenant legacy queued inserts to the workspace they were created in
    // before switching. New operations already carry workspace_id.
    var pendingOps=loadOutbox(),pinned=false;
    pendingOps.forEach(function(op){
      if(op.body&&!op.body.workspace_id&&(op.table==="khata_transactions"||op.table==="khata_contacts")&&currentWorkspaceId){
        op.body.workspace_id=currentWorkspaceId;pinned=true;
      }
    });
    if(pinned)saveOutbox(pendingOps);
    $("workspaceSelect").disabled=true;
    cdSync($("workspaceSelect")); // v73: custom button bhi disabled dikhe
    // v136: slow link par switch RPC ko lamba budget (25s) — 12s par timeout
    // ho kar poora switch fail ho jata tha.
    sb("rpc/khata_set_active_workspace",{method:"POST",body:{p_workspace_id:id}, timeoutMs: SLOW_TIMEOUT_MS}).then(function(res){
      $("workspaceSelect").disabled=false;
      if(!res.ok){setTxnMsg(tr("Group change nahi ho saka. Dobara koshish karein."),false);renderWorkspaceBar();return;}
      currentWorkspaceId=id;
      try { window.localStorage.setItem(ACTIVE_WS_KEY,id); } catch(e) {}
      // v136: pehle target workspace ka saved hisaab foran dikhao (cache-first),
      // phir loadAll background mein taaza kare. Cache na ho to hi state wipe karo.
      var switchedCache = loadCache(id);
      if (switchedCache) { applyCacheToState(switchedCache); renderWorkspaceBar(); renderAll(); renderNotifBadge(); }
      else { profiles=[];txns=[];myContacts=[];hiddenTxnIds={}; }
      teardownRealtime();loadAll();confirmRecordSaved(tr("Group ban gaya!"),name+" · @"+username);
    }).catch(function(){$("workspaceSelect").disabled=false;renderWorkspaceBar();setTxnMsg(tr("Group change nahi ho saka. Internet check karke dobara koshish karein."),false);});
  }
  function createBusinessWorkspace(){ openCommunityModal("create"); }
  function openCommunityModal(tab){
    var modal=$("communityOverlay");if(!modal)return;
    var wasHidden = modal.hidden;
    modal.hidden=false;
    if (wasHidden) backPush({ kind: "community" }); // v213: back par modal band ho
    ["create","join","setup"].forEach(function(k){$("communityPanel"+k.charAt(0).toUpperCase()+k.slice(1)).hidden=(k!==tab);});
    $("communityTabCreate").classList.toggle("active",tab==="create");
    $("communityTabJoin").classList.toggle("active",tab==="join");
    $("communityModalTitle").textContent=tab==="create"?"Create a business group":tab==="setup"?"Secure your group":"Explore groups";
    if(tab==="join"){loadCommunityDirectory("");var linkedUsername="";try{linkedUsername=new URLSearchParams(window.location.search).get("community")||"";}catch(e){}if(linkedUsername) $("joinCommunityUsername").value=linkedUsername.toLowerCase();}
    if(tab==="setup"){
      var active=workspaces.filter(function(w){return w.id===currentWorkspaceId;})[0];
      $("communitySetupUsername").textContent=active&&active.community_username?"@"+active.community_username:"Username not set";
    }
  }
  function closeCommunityModal(){ backRemoveKind("community"); $("communityOverlay").hidden=true; }
  function showCommunityMessage(msg,ok){
    var el=$("communityMsg");el.textContent=msg;el.className="msg "+(ok?"success":"error");el.hidden=false;
  }
  function loadCommunityDirectory(search){
    var list=$("communityDirectory");list.innerHTML=tr('<p class="muted">Groups load ho rahe hain…</p>');
    sb("rpc/khata_list_communities",{method:"POST",body:{p_search:search||""}}).then(function(res){
      if(!res.ok)throw new Error("directory");
      var rows=Array.isArray(res.body)?res.body:[];
      list.innerHTML="";
      if(!rows.length){var empty=document.createElement("p");empty.className="community-empty";empty.textContent=tr("Abhi koi public group nahi mila. Username se search karein.");list.appendChild(empty);return;}
      rows.forEach(function(w){
        var card=document.createElement("article");card.className="community-card";
        var title=document.createElement("strong");title.textContent=w.community_name;
        var handle=document.createElement("span");handle.className="community-handle";handle.textContent="@"+w.community_username;
        var meta=document.createElement("small");meta.textContent=(w.member_count||0)+" members"+(w.description?" · "+w.description:"");
        var btn=document.createElement("button");btn.type="button";btn.className="btn btn-primary community-join-pick";btn.textContent="Join request";
        btn.addEventListener("click",function(){
          $("joinCommunityUsername").value=w.community_username;
          $("joinCommunityPassword").focus();
          $("joinCommunityPassword").scrollIntoView({behavior:"smooth",block:"center"});
        });
        card.appendChild(title);card.appendChild(handle);card.appendChild(meta);card.appendChild(btn);list.appendChild(card);
      });
    }).catch(function(){list.innerHTML=tr('<p class="community-empty">Group list load nahi hui. Internet check karein.</p>');});
  }
  function submitCommunityCreate(){
    var name=$("newCommunityName").value.trim(),username=$("newCommunityUsername").value.trim().toLowerCase(),password=$("newCommunityPassword").value,description=$("newCommunityDescription").value.trim();
    if(name.length<2||name.length>100){showCommunityMessage(tr("Group name 2-100 characters ka hona chahiye."),false);return;}
    if(!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)){showCommunityMessage("Username 3-30 characters: a-z, 0-9, dot, underscore ya hyphen.",false);return;}
    if(password.length<10){showCommunityMessage(tr("Password kam az kam 10 characters ka rakhein."),false);return;}
    $("communityCreateSubmit").disabled=true;
    sb("rpc/khata_create_business_community",{method:"POST",body:{p_name:name,p_username:username,p_password:password,p_description:description}}).then(function(res){
      $("communityCreateSubmit").disabled=false;
      if(!res.ok){showCommunityMessage((res.body&&res.body.message)||tr("Group create nahi hua. Username availability check karein."),false);return;}
      closeCommunityModal();$("newCommunityPassword").value="";currentWorkspaceId=(typeof res.body==="string"?res.body:(Array.isArray(res.body)?res.body[0]:res.body));
      if(currentWorkspaceId&&typeof currentWorkspaceId==="object")currentWorkspaceId=currentWorkspaceId.khata_create_business_community;
      teardownRealtime();loadAll();
      if(isAdmin()){
        setAdminMsg(tr("Group create ho gaya. Admin group list refresh ho rahi hai…"),true);
        loadAdminWorkspaceManagement();
      }
    }).catch(function(){$("communityCreateSubmit").disabled=false;showCommunityMessage(tr("Group create nahi hua. Internet check karein."),false);});
  }
  function submitCommunityJoin(){
    var username=$("joinCommunityUsername").value.trim().toLowerCase(),password=$("joinCommunityPassword").value;
    if(!username||!password){showCommunityMessage(tr("Group username aur password dono likhein."),false);return;}
    $("communityJoinSubmit").disabled=true;
    sb("rpc/khata_request_community_join",{method:"POST",body:{p_username:username,p_password:password}}).then(function(res){
      $("communityJoinSubmit").disabled=false;
      if(!res.ok){showCommunityMessage((res.body&&res.body.message)||tr("Username ya password sahi nahi."),false);return;}
      var status=Array.isArray(res.body)?res.body[0]:res.body;
      if(status&&typeof status==="object")status=status.khata_request_community_join;
      $("joinCommunityPassword").value="";
      showCommunityMessage(status==="already_member"?tr("Aap pehle se is group ke member hain."):status==="pending"?tr("Request owner ko bhej di gayi hai. Approval ke baad group aapki list mein aa jayega."):tr("Join request submit ho gayi."),true);
    }).catch(function(){$("communityJoinSubmit").disabled=false;showCommunityMessage(tr("Request submit nahi hui. Internet check karein."),false);});
  }
  function submitCommunityPassword(){
    var password=$("communitySetupPassword").value;
    if(password.length<10){showCommunityMessage(tr("Password kam az kam 10 characters ka hona chahiye."),false);return;}
    $("communitySetupSubmit").disabled=true;
    sb("rpc/khata_set_community_password",{method:"POST",body:{p_workspace_id:currentWorkspaceId,p_password:password,p_listed:true}}).then(function(res){
      $("communitySetupSubmit").disabled=false;
      if(!res.ok){showCommunityMessage(tr("Password save nahi hua.")+(serverReason(res)?" "+serverReason(res):""),false);return;}
      $("communitySetupPassword").value="";closeCommunityModal();loadAll();confirmRecordSaved(tr("Group password save ho gaya!"),"");
    }).catch(function(){$("communitySetupSubmit").disabled=false;showCommunityMessage(tr("Password save nahi hua."),false);});
  }
  function manageWorkspaceMembers(){
    if(!currentWorkspaceId)return;
    memberSearchQ="";var ms=$("workspaceMemberSearch");if(ms)ms.value="";
    memberRoleFilter="";var rf=$("workspaceMemberRoleFilter");if(rf)rf.value=""; // v95: filter reset
    var active=workspaces.filter(function(w){return w.id===currentWorkspaceId;})[0];
    // v96: group admin (owner/admin) hi users manage karta hai — baqi
    // members ko sirf read-only member list dikhti hai; invite + requests
    // un ke liye chhupte hain (warna submit par server error aata).
    var myRole=active?active.current_role:"";
    var canManage=["owner","admin"].indexOf(myRole)>=0;
    var inviteBox=$("communityInviteBox");if(inviteBox)inviteBox.hidden=false; // v249: member link har member bhej sakta hai
    restoreInviteEmailDraft(); // v250: likha hua email wapas box mein
    var adminInvite=$("adminInviteSection");if(adminInvite)adminInvite.hidden=!(canManage||isAdmin()); // admin link sirf owner/admin/platform-admin
    var reqTitle=$("communityRequestsTitle");if(reqTitle)reqTitle.hidden=!canManage;
    var reqList=$("communityRequestsList");if(reqList)reqList.hidden=!canManage;
    var title=$("membersModalTitle");if(title)title.textContent=canManage?"Members & requests":"Members";
    var sub=$("membersModalSub");if(sub)sub.textContent=active?(active.name||"Group"):"";
    $("membersOverlay").hidden=false;
    backPush({ kind: "members" }); // v213: back par members overlay band ho
    if(canManage)loadCommunityJoinRequests();
    loadWorkspaceMemberCards();
  }
  function cmAvatar(name){
    var ch=String(name||"?").trim().charAt(0).toUpperCase()||"?";
    var el=document.createElement("span");el.className="cm-avatar";el.textContent=ch;return el;
  }
  function cmRoleChip(role){
    var r=String(role||"staff").toLowerCase();
    var label=r.charAt(0).toUpperCase()+r.slice(1);
    var el=document.createElement("span");el.className="cm-role-chip role-"+r;el.textContent=label;return el;
  }
  function loadCommunityJoinRequests(){
    var box=$("communityRequestsList");box.innerHTML=tr('<p class="muted">Requests load ho rahi hain…</p>');
    var countEl=$("communityRequestsCount");if(countEl)countEl.textContent="";
    sb("rpc/khata_list_community_join_requests",{method:"POST",body:{p_workspace_id:currentWorkspaceId}}).then(function(res){
      if(!res.ok)throw new Error("requests");
      var rows=Array.isArray(res.body)?res.body:[];box.innerHTML="";
      if(countEl)countEl.textContent=rows.length?"("+rows.length+")":"";
      if(!rows.length){var p=document.createElement("p");p.className="community-empty";p.textContent=tr("Koi pending join request nahi.");box.appendChild(p);return;}
      rows.forEach(function(r){
        var card=document.createElement("article");card.className="community-request-card";
        var top=document.createElement("div");top.className="cm-member-top";
        top.appendChild(cmAvatar(r.user_name||r.user_email));
        var main=document.createElement("div");main.className="cm-main";
        var who=document.createElement("strong");who.textContent=r.user_name||"New member";
        var email=document.createElement("small");email.textContent=r.user_email||"";
        main.appendChild(who);main.appendChild(email);top.appendChild(main);
        var chip=document.createElement("span");chip.className="cm-role-chip role-pending";chip.textContent="Pending";top.appendChild(chip);
        var actions=document.createElement("div");actions.className="community-request-actions";
        [["Approve",true],["Reject",false]].forEach(function(pair){
          var b=document.createElement("button");b.type="button";b.className="btn "+(pair[1]?"btn-primary":"btn-neutral");b.textContent=pair[0];
          b.addEventListener("click",async function(){if(!pair[1]&&!(await appConfirmDouble(tr("Join request reject karein?"))))return;b.disabled=true;sb("rpc/khata_review_community_join_request",{method:"POST",body:{p_request_id:r.request_id,p_approve:pair[1]}}).then(function(out){if(!out.ok){b.disabled=false;crudFail(tr("Request update nahi hui."),serverReason(out));return;}confirmRecordSaved(pair[1]?tr("Request approve ho gayi!"):tr("Request reject ho gayi!"),r.user_name||r.user_email||"");loadCommunityJoinRequests();loadWorkspaceMemberCards();}).catch(function(e){b.disabled=false;crudFail(tr("Request update nahi hui."),String(e&&e.message||e));});});
          actions.appendChild(b);
        });
        card.appendChild(top);card.appendChild(actions);box.appendChild(card);
      });
    }).catch(function(){box.innerHTML=tr('<p class="community-empty">Requests load nahi ho sakin.</p>');});
  }
  function loadWorkspaceMemberCards(){
    var box=$("workspaceMemberCards");box.innerHTML=tr('<p class="muted">Members load ho rahe hain…</p>');
    sb("khata_workspace_members?select=user_id,role,status,joined_at&workspace_id=eq."+encodeURIComponent(currentWorkspaceId)+"&status=in.(active,suspended)&order=joined_at.asc").then(function(res){
      if(!res.ok)throw new Error("members");
      lastMemberRows=Array.isArray(res.body)?res.body:[];
      renderWorkspaceMemberCards(lastMemberRows);
    }).catch(function(){box.innerHTML=tr('<p class="community-empty">Members load nahi ho sake.</p>');});
  }
  function renderWorkspaceMemberCards(rows){
    var box=$("workspaceMemberCards");if(!box)return;box.innerHTML="";
    var q=memberSearchQ.trim().toLowerCase();
    var shown=rows.filter(function(m){
      if(memberRoleFilter&&String(m.role||"").toLowerCase()!==memberRoleFilter)return false; // v95: role filter
      if(!q)return true;
      var p=profiles.filter(function(x){return x.id===m.user_id;})[0]||{};
      return [p.name,p.email,m.role].join(" ").toLowerCase().indexOf(q)!==-1;
    });
    var countEl=$("workspaceMemberCount");if(countEl)countEl.textContent="("+rows.length+")";
    var sub=$("membersModalSub");
    if(sub){var active=workspaces.filter(function(w){return w.id===currentWorkspaceId;})[0];if(active)sub.textContent=active.name+" · "+rows.length+" members";}
    if(!shown.length){
      var p=document.createElement("p");p.className="community-empty";
      p.textContent=q?tr("Koi member nahi mila — search badal kar dekhein."):tr("Abhi koi member nahi.");
      box.appendChild(p);return;
    }
    var myRole=(workspaces.filter(function(w){return w.id===currentWorkspaceId;})[0]||{}).current_role;
    var canManage=["owner","admin"].indexOf(myRole)>=0;
    shown.forEach(function(m){
      var p=profiles.filter(function(x){return x.id===m.user_id;})[0]||{};
      var isSelf=m.user_id===myId();
      var isOwner=String(m.role||"").toLowerCase()==="owner";
      var card=document.createElement("article");card.className="community-member-card";
      var top=document.createElement("div");top.className="cm-member-top";
      top.appendChild(cmAvatar(p.name||p.email));
      var main=document.createElement("div");main.className="cm-main";
      var name=document.createElement("strong");name.textContent=(p.name||p.email||"Member")+(isSelf?" · You":"");
      var meta=document.createElement("small");meta.textContent=(p.email||"")+(m.joined_at?" · Joined "+fmtDate(m.joined_at):"");
      main.appendChild(name);main.appendChild(meta);top.appendChild(main);
      top.appendChild(cmRoleChip(m.role));
      // v96: suspended member dikhta hai (pill) taake admin use restore kar sake.
      if(String(m.status||"").toLowerCase()==="suspended"){var st=document.createElement("span");st.className="cm-status-chip";st.textContent="⏸ Suspended";top.appendChild(st);}
      card.appendChild(top);
      // v80: owner ka role/remove UI mein nahi — owner ko sirf owner badal sakta hai (server rule).
      // Apna card bhi action-free. Role picker CUSTOM hai (v86) — fixed-position
      // menu list ke andar overlap/truncate nahi karta; OS ka dark popup nahi.
      if(!isSelf&&!isOwner&&canManage){
        var actions=document.createElement("div");actions.className="cm-actions";
        var roleSelect=document.createElement("select");roleSelect.className="member-role-select";roleSelect.setAttribute("aria-label","Role for "+(p.name||p.email||"member"));
        ["admin","accountant","staff","viewer"].forEach(function(r){var op=document.createElement("option");op.value=r;op.textContent=r.charAt(0).toUpperCase()+r.slice(1);roleSelect.appendChild(op);});
        roleSelect.value=m.role;
        var saveRole=document.createElement("button");saveRole.type="button";saveRole.className="btn btn-neutral";saveRole.textContent="Save role";
        saveRole.addEventListener("click",function(){saveRole.disabled=true;sb("rpc/khata_set_workspace_member_role",{method:"POST",body:{p_workspace_id:currentWorkspaceId,p_user_id:m.user_id,p_role:roleSelect.value}}).then(function(out){saveRole.disabled=false;if(out.ok){confirmRecordSaved(tr("Member role update ho gaya!"),roleSelect.value);loadWorkspaceMemberCards();}else crudFail(tr("Role update nahi hua."),serverReason(out));}).catch(function(e){saveRole.disabled=false;crudFail(tr("Role update nahi hua."),String(e&&e.message||e));});});
        var remove=document.createElement("button");remove.type="button";remove.className="btn btn-neutral";remove.textContent="Remove";
        remove.addEventListener("click",async function(){if(!(await appConfirmDouble(tr("Is member ka group access band karein? Purana hisaab mehfooz rahega."))))return;remove.disabled=true;sb("rpc/khata_remove_workspace_member",{method:"POST",body:{p_workspace_id:currentWorkspaceId,p_user_id:m.user_id}}).then(function(out){remove.disabled=false;if(out.ok){confirmRecordSaved(tr("Member remove ho gaya!"),p.name||p.email||"");loadWorkspaceMemberCards();}else crudFail(tr("Member remove nahi hua."),serverReason(out));}).catch(function(e){remove.disabled=false;crudFail(tr("Member remove nahi hua."),String(e&&e.message||e));});});
        // v96: Suspend/Restore — group admin (owner/admin) ke liye;
        // server: khata_set_workspace_member_status (admin owner/admin ko
        // chhu nahi sakta; last owner + platform-blocked mehfooz hain).
        var suspended=String(m.status||"").toLowerCase()==="suspended";
        var suspBtn=document.createElement("button");suspBtn.type="button";suspBtn.className="btn btn-neutral";suspBtn.textContent=suspended?"Restore":"Suspend";
        suspBtn.addEventListener("click",async function(){
          if(!suspended&&!(await appConfirmDouble(tr("Is member ko temporarily suspend karein? Un ka group access ruk jayega, purana hisaab mehfooz rahega."))))return;
          suspBtn.disabled=true;
          sb("rpc/khata_set_workspace_member_status",{method:"POST",body:{p_workspace_id:currentWorkspaceId,p_user_id:m.user_id,p_status:suspended?"active":"suspended"}}).then(function(out){suspBtn.disabled=false;if(out.ok){confirmRecordSaved(suspended?tr("Member restore ho gaya!"):tr("Member suspend ho gaya!"),p.name||p.email||"");loadWorkspaceMemberCards();}else crudFail(tr("Member update nahi hua."),serverReason(out));}).catch(function(e){suspBtn.disabled=false;crudFail(tr("Member update nahi hua."),String(e&&e.message||e));});
        });
        actions.appendChild(roleSelect);cdAttach(roleSelect);actions.appendChild(saveRole);actions.appendChild(remove);actions.appendChild(suspBtn);card.appendChild(actions);
      }
      box.appendChild(card);
    });
  }
  function inviteWorkspaceMember(){
    memberSearchQ="";var ms=$("workspaceMemberSearch");if(ms)ms.value="";
    memberRoleFilter="";var rf=$("workspaceMemberRoleFilter");if(rf)rf.value=""; // v95: filter reset
    manageWorkspaceMembers();
  }
  // v250: invite email draft — jab tak app on hai email box mein likha
  // rahe (popup band/kholna, page badalna, copy karna — kahin clear nahi).
  // sessionStorage: app band karke dobara kholne par fresh; Boss khud
  // delete kare to draft bhi saaf. In-memory copy rerender se mehfooz.
  var INVITE_EMAIL_DRAFT_KEY="easykhata_invite_email_draft";
  var inviteEmailDraft=null;
  try{inviteEmailDraft=JSON.parse(window.sessionStorage.getItem(INVITE_EMAIL_DRAFT_KEY)||"null");}catch(e){inviteEmailDraft=null;}
  function saveInviteEmailDraft(email,role){
    inviteEmailDraft={email:String(email||""),role:String(role||"staff")};
    try{window.sessionStorage.setItem(INVITE_EMAIL_DRAFT_KEY,JSON.stringify(inviteEmailDraft));}catch(e){}
  }
  function restoreInviteEmailDraft(){
    var input=$("workspaceInviteEmail");if(!input)return;
    if(inviteEmailDraft&&typeof inviteEmailDraft.email==="string")input.value=inviteEmailDraft.email;
    var role=$("workspaceInviteRole");
    if(role&&inviteEmailDraft&&inviteEmailDraft.role)role.value=inviteEmailDraft.role;
  }
  // v250: Admin Groups page ke email box bhi session bhar yaad rahein
  // (har group ka alag draft) — rerender par value wapas aa jati hai.
  var ADMIN_INVITE_DRAFT_KEY="easykhata_admin_invite_email_drafts";
  var adminInviteDrafts={};
  try{adminInviteDrafts=JSON.parse(window.sessionStorage.getItem(ADMIN_INVITE_DRAFT_KEY)||"{}")||{};}catch(e){adminInviteDrafts={};}
  function saveAdminInviteDraft(id,email){
    if(!id)return;
    adminInviteDrafts[id]=String(email||"");
    try{window.sessionStorage.setItem(ADMIN_INVITE_DRAFT_KEY,JSON.stringify(adminInviteDrafts));}catch(e){}
  }
  // v250: copy kamyab ho to "Copied" popup + awaz (confirmRecordSaved =
  // maujooda popup+sound system, dono zubanon mein).
  function copiedPopup(detail){confirmRecordSaved(tr("Copied"),detail||"");}
  function memberInviteLink(){
    var active=workspaces.filter(function(w){return w.id===currentWorkspaceId;})[0];
    if(!active||active.type!=="business"||!active.community_username)return "";
    return window.location.origin+window.location.pathname+"?community="+encodeURIComponent(active.community_username)+"&via=member";
  }
  function shareInviteText(text,link){
    var full=text+"\n"+link;
    if(navigator.share){navigator.share({title:"Easy Khata",text:full}).catch(function(){});return;}
    window.open("https://wa.me/?text="+encodeURIComponent(full),"_blank");
  }
  function copyCommunityJoinLink(){
    var link=memberInviteLink();
    if(!link){setTxnMsg(tr("Group username set nahi hai. Owner se setup complete karwayein."),false);return;}
    copyText(link).then(function(){setTxnMsg(tr("Member link copy ho gaya. Link kholne wale ko group password likhna hoga, phir join request jayegi."),true);copiedPopup(tr("Member link copy ho gaya!")+" "+tr("Password lazmi hoga."));})
      .catch(function(){appDialog(tr("Member link: ")+link,{mode:"notice",title:tr("Link copy karein")});});
  }
  function shareCommunityJoinLink(){
    var link=memberInviteLink();
    if(!link){setTxnMsg(tr("Group username set nahi hai. Owner se setup complete karwayein."),false);return;}
    shareInviteText(tr("Assalam-o-Alaikum! Easy Khata par hamare group mein join karein. Link khol kar group password likhein aur join request bhejein:"),link);
  }
  var lastAdminInviteLink="",lastAdminInviteEmail="";
  function showAdminInviteResult(link,email){
    lastAdminInviteLink=link;lastAdminInviteEmail=email;
    var box=$("adminInviteResult");if(box)box.hidden=false;
    var input=$("adminInviteLinkText");if(input)input.value=link;
    var exp=$("adminInviteExpiry");
    if(exp){var d=new Date(Date.now()+7*24*60*60*1000);exp.textContent=tr("Sirf ")+email+tr(" ke liye · aik dafa use hoga · expiry: ")+fmtDate(d.toISOString())+tr(" · naya link banane ke liye dobara Admin link banayein dabayein.");}
  }
  function submitWorkspaceInvite(){
    if(!currentWorkspaceId||workspaceInviteBusy)return;
    var email=String($("workspaceInviteEmail").value||"").trim().toLowerCase().replace(/\s+/g,""),role=$("workspaceInviteRole").value;
    $("workspaceInviteEmail").value=email;saveInviteEmailDraft(email,role); // v250: copy ke baad bhi email box mein rahe
    if(!/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email)){setTxnMsg(tr("Valid email address likhein."),false);return;}
    workspaceInviteBusy=true;$("workspaceInviteSubmit").disabled=true;
    sb("rpc/khata_create_workspace_invite",{method:"POST",body:{p_workspace_id:currentWorkspaceId,p_email:email,p_role:role}}).then(function(res){
      workspaceInviteBusy=false;$("workspaceInviteSubmit").disabled=false;
      if(!res.ok||!res.body){crudFail(tr("Admin invite link nahi bana. Sirf group owner/admin ye link bana sakta hai."),serverReason(res));return;}
      var token=typeof res.body==="string"?res.body:(Array.isArray(res.body)?res.body[0]:res.body);
      if(token&&typeof token==="object")token=token.khata_create_workspace_invite;
      if(!token){crudFail(tr("Admin invite link nahi bana. Dobara try karein."),"");return;}
      var link=window.location.origin+window.location.pathname+"?invite="+encodeURIComponent(token);
      showAdminInviteResult(link,email);
      copyText(link).then(function(){setTxnMsg(tr("Admin invite link copy ho gaya — bina group password, sirf ")+email+tr(" ke liye, 7 din valid."),true);copiedPopup(email+tr(" · bina group password · 7 din valid"));})
        .catch(function(){setTxnMsg(tr("Admin invite link tayyar hai — neeche se copy karein."),true);confirmRecordSaved(tr("Admin invite link tayyar!"),email+tr(" · bina group password · 7 din valid"));});
     }).catch(function(e){workspaceInviteBusy=false;$("workspaceInviteSubmit").disabled=false;crudFail(tr("Admin invite link nahi bana."),String(e&&e.message||e));});
  }
  var inviteAccepting=false;
  function acceptInviteFromUrl(){
    if(inviteAccepting||!session||!session.access_token)return Promise.resolve(false);
    var token="";try{token=new URLSearchParams(window.location.search).get("invite")||"";}catch(e){}
    if(!token)return Promise.resolve(false);inviteAccepting=true;
    return sb("rpc/khata_accept_workspace_invite",{method:"POST",body:{p_token:token}}).then(function(res){
      inviteAccepting=false;
      if(!res.ok){crudFail(tr("Admin invite accept nahi hua. Wohi email se login karein jis par invite bheja gaya tha — link 7 din valid aur aik dafa use hota hai."),serverReason(res));return false;}
      try{window.history.replaceState(null,"",window.location.pathname);}catch(e){}
      var id=typeof res.body==="string"?res.body:(Array.isArray(res.body)?res.body[0]:res.body);if(id&&typeof id==="object")id=id.khata_accept_workspace_invite;
      if(!id)return false;
      confirmRecordSaved(tr("Group join ho gaya!"),tr("Admin invite se bina group password member ban gaye hain."));
      return sb("rpc/khata_set_active_workspace",{method:"POST",body:{p_workspace_id:id}}).then(function(sw){if(sw.ok)currentWorkspaceId=id;return sw.ok;});
     }).catch(function(e){inviteAccepting=false;crudFail(tr("Admin invite accept nahi hua."),String(e&&e.message||e));return false;});
  }

  // Outbox sync: pending ops ko order mein server par bhejein.
  // Settled-lock rejection = op drop karein (kabhi accept nahi hoga),
  // network error = ruk jayein (ops queued rahein, baad mein retry).
  // v136: slow link par flush ka aik attempt fail ho jaye to 20s baad khud
  // dobara try karein (sirf network/timeout fail par — 401/403 login mangta
  // hai, us par retry bekaar hai). 30s interval bhi retry karta hai; ye
  // us ke beech ka gap bhar deta hai.
  function scheduleFlushRetry() {
    if (guestMode || flushRetryTimer) return;
    if (!loadOutbox().length) return;
    flushRetryTimer = setTimeout(function () {
      flushRetryTimer = null;
      if (!guestMode && loadOutbox().length) flushOutbox();
    }, 20000);
  }
  function flushOutbox() {
    if (guestMode) return Promise.resolve(false); // v24: guest ka koi outbox nahi — kuch sync nahi hota
    if (syncing) return Promise.resolve(false);
    var ops = loadOutbox();
    // Older queued operations may not have a tenant id. Prefer the last saved
    // account cache workspace (the workspace in which the offline work began),
    // and only fall back to the current workspace for legacy installations.
    var legacyCache = loadCache();
    var legacyWorkspaceId = (legacyCache && legacyCache.workspaceId) || currentWorkspaceId;
    ops.forEach(function (o) {
      if (o.body && !o.body.workspace_id && (o.table === "khata_transactions" || o.table === "khata_contacts") && legacyWorkspaceId) {
        o.body.workspace_id = legacyWorkspaceId;
      }
    });
    // v24.11: purane version se queued khata_transactions delete ops — real
    // DELETE kabhi nahi bhejte; hide (khata_txn_hidden insert) mein badal dein.
    var converted = false;
    ops.forEach(function (o) {
      if (o.op === "delete" && o.table === "khata_transactions") {
        o.op = "insert"; o.table = "khata_txn_hidden";
        o.body = { txn_id: o.id, user_id: myId() };
        converted = true;
      }
    });
    if (converted) saveOutbox(ops);
    if (!ops.length) return Promise.resolve(false);
    syncing = true;
    renderOffline(); // v136: badge foran "Syncing…" dikhaye (flush slow link par 13s+ chal sakta hai)
    setTxnMsg(tr("Aap ke pending records update ho rahe hain…"), true);
    var done = 0, skipped = 0, skippedSettled = 0;
    function dropOp(key) {
      var rest = loadOutbox().filter(function (o) { return o.key !== key; });
      saveOutbox(rest);
    }
    function next(i) {
      if (i >= ops.length) {
        syncing = false;
        if (flushRetryTimer) { clearTimeout(flushRetryTimer); flushRetryTimer = null; }
        renderOffline();
        if (loadOutbox().length) return flushOutbox(); // sync ke dauran naye ops aa gaye
        loadAll();
        var msg = tr("Ho gaya! ") + done + " record update ho gaye.";
        if (skipped) msg += " " + skipped + " skip hue" + (skipped === skippedSettled ? " (settled history)." : ".");
        setTxnMsg(msg, true);
        return Promise.resolve(true);
      }
      var op = ops[i];
      var p;
      // v136: har op ko 25s budget — 12s par slow link par POST timeout ho
      // kar flush ruk jata tha, aur 2 pending changes kabhi sync nahi hote the.
      if (op.op === "insert") {
        p = sb(op.table, { method: "POST", prefer: "return=representation", body: op.body, timeoutMs: SLOW_TIMEOUT_MS });
      } else if (op.op === "update") {
        p = sb(op.table + "?id=eq." + encodeURIComponent(op.id), { method: "PATCH", prefer: "return=minimal", body: op.body, timeoutMs: SLOW_TIMEOUT_MS });
      } else if (op.op === "unhide") {
        p = sb("khata_txn_hidden?txn_id=eq." + encodeURIComponent(op.id) + "&user_id=eq." + encodeURIComponent(myId()), { method: "DELETE", timeoutMs: SLOW_TIMEOUT_MS });
      } else {
        p = sb(op.table + "?id=eq." + encodeURIComponent(op.id), { method: "DELETE", timeoutMs: SLOW_TIMEOUT_MS });
      }
      return p.then(function (res) {
        if (res.ok) {
          done++;
          dropOp(op.key);
          if (op.op === "insert" && op.table === "khata_transactions" && op.body) {
            try {
              var other = op.body.payer_id === myId() ? op.body.receiver_id : op.body.payer_id;
              if (other && other !== myId()) {
                var isSettle = String(op.body.note || "").indexOf("Settled up") === 0;
                triggerPush(other, isSettle ? tr("Hisaab barabar ho gaya") : myName() + " ne record add kiya", notifBodyFor(op.body, other), op.body.id, isSettle ? "settle" : "record");
              }
            } catch (e) {}
          }
          return next(i + 1);
        }
        if (res.status === 401 || res.status === 403) {
          syncing = false;
          renderOffline();
          setTxnMsg(tr("Records update nahi ho sake. Dobara login karke try karein."), false);
          return Promise.resolve(false);
        }
        var errMsg = (res.body && res.body.message) || "";
        if (op.op === "insert" && (res.status === 409 || errMsg.indexOf("duplicate") !== -1)) {
          done++; // record pehle hi server par hai (lost response ke baad retry) — duplicate nahi
          dropOp(op.key);
          return next(i + 1);
        }
        // v24.8: 5xx jo "Settled" lock NAHI — aarzi server kharabi hai, data
        // loss nahi: op queued rakho, flush roko, baad mein retry hoga.
        // Sirf permanent rejects drop hote hain (Settled lock, 4xx bad data).
        if ((res.status >= 500 || res.status === 408 || res.status === 429) && errMsg.indexOf("Settled") === -1) { // v260: 408/429 bhi transient — drop nahi
          syncing = false;
          renderOffline();
          setTxnMsg("Internet aate hi pending records khud update ho jayenge.", false);
          scheduleFlushRetry(); // v136: 20s baad khud dobara try karein
          return Promise.resolve(false);
        }
        skipped++;
        if (errMsg.indexOf("Settled") !== -1) skippedSettled++;
        dropOp(op.key);
        return next(i + 1);
      }).catch(function () {
        syncing = false;
        renderOffline();
        setTxnMsg("Internet aate hi pending records khud update ho jayenge.", false);
        scheduleFlushRetry(); // v136: 20s baad khud dobara try karein
        return Promise.resolve(false);
      });
    }
    return next(0);
  }
  // Offline write helpers: record local state mein lagayein + outbox mein queue karein.
  function offlineTxnInsert(body) {
    var rec = {
      id: body.id || newUuid(),
      payer_id: body.payer_id, receiver_id: body.receiver_id,
      amount: body.amount, note: body.note, txn_date: body.txn_date,
      category: body.category || null, due_date: body.due_date || null, photo: body.photo || null, // v113
      created_by: body.created_by, workspace_id: body.workspace_id || currentWorkspaceId,
      created_at: body.created_at || new Date().toISOString()
    };
    txns.unshift(rec);
    queueOp({ key: newUuid(), op: "insert", table: "khata_transactions", id: rec.id, body: rec, ts: Date.now() });
    saveCache();
    renderAll();
    return rec;
  }
  function applyTxnUpdateLocal(id, body) {
    for (var j = 0; j < txns.length; j++) {
      if (txns[j].id === id) {
        txns[j].payer_id = body.payer_id;
        txns[j].receiver_id = body.receiver_id;
        txns[j].amount = body.amount;
        txns[j].note = body.note;
        txns[j]._splitNorm = false; normalizeSplitTxn(txns[j]); // v247: marker dobara parse
        txns[j].txn_date = body.txn_date;
        txns[j].category = body.category || null; // v113
        txns[j].due_date = body.due_date || null; // v113
        txns[j].photo = body.photo || null; // v113
        break;
      }
    }
    saveCache();
    renderAll();
  }
  function offlineTxnUpdate(id, body) {
    // Agar is record ka pending insert hai to usi ki body update karein (alag update op nahi).
    var ops = loadOutbox();
    for (var i = 0; i < ops.length; i++) {
      if (ops[i].op === "insert" && ops[i].table === "khata_transactions" && ops[i].id === id) {
        ops[i].body.payer_id = body.payer_id;
        ops[i].body.receiver_id = body.receiver_id;
        ops[i].body.amount = body.amount;
        ops[i].body.note = body.note;
        ops[i].body.txn_date = body.txn_date;
        ops[i].body.category = body.category || null; // v113
        ops[i].body.due_date = body.due_date || null; // v113
        ops[i].body.photo = body.photo || null; // v113
        ops[i].ts = Date.now();
        saveOutbox(ops);
        applyTxnUpdateLocal(id, body);
        return;
      }
    }
    queueOp({ key: newUuid(), op: "update", table: "khata_transactions", id: id, body: body, ts: Date.now() });
    applyTxnUpdateLocal(id, body);
  }
  function offlineTxnHide(id) {
    // Keep a pending transaction insert: it must reach the server before its
    // hide row (FK). Queue hide after it; restore can cancel only this hide op.
    var ops = loadOutbox();
    var dup = false;
    ops.forEach(function (o) { if (o.op === "insert" && o.table === "khata_txn_hidden" && o.id === id) dup = true; });
    if (!dup) queueOp({ key: newUuid(), op: "insert", table: "khata_txn_hidden", id: id, body: { txn_id: id, user_id: myId() }, ts: Date.now() });
    hiddenTxnIds[id] = true;
    saveCache();
    renderAll();
  }
  function offlineContactInsert(body) {
    var rec = {
      id: body.id || newUuid(),
      owner_id: body.owner_id, workspace_id: body.workspace_id || currentWorkspaceId,
      name: body.name, phone: body.phone || null,
      linked_profile_id: body.linked_profile_id || null, // v154: linked row ka link offline bhi barkarar
      created_at: body.created_at || new Date().toISOString(), manual: true
    };
    myContacts.push(rec);
    queueOp({ key: newUuid(), op: "insert", table: "khata_contacts", id: rec.id, body: {
      id: rec.id, owner_id: rec.owner_id, workspace_id: rec.workspace_id,
      name: rec.name, phone: rec.phone, linked_profile_id: rec.linked_profile_id
    }, ts: Date.now() });
    saveCache();
    return rec;
  }

  function renderHiddenTxns() {
    var list = txns.filter(function (t) { return !!hiddenTxnIds[t.id]; });
    if (!list.length) { $("hiddenTxnList").innerHTML = tr('<p class="empty">Koi hidden record nahi.</p>'); return; }
    var html = "";
    list.sort(function (a,b) { return String(b.txn_date || "").localeCompare(String(a.txn_date || "")); }).forEach(function (t) {
      var other = t.payer_id === myId() ? t.receiver_id : t.payer_id;
      html += '<div class="txn"><div class="t-main">' + esc(profileName(other)) + '</div><div class="t-sub">' +
        esc(t.note || "Food") + ' · ' + esc(fmtDate(t.txn_date)) + '</div><div class="t-foot"><span class="t-amt">' +
        esc(fmtRs(t.amount)) + '</span><button class="btn btn-soft" type="button" data-restore-hidden="' + esc(t.id) + '">Restore</button></div></div>';
    });
    $("hiddenTxnList").innerHTML = html;
  }
  function restoreHiddenTxn(id) {
    if (!hiddenTxnIds[id] || guestMode) return;
    delete hiddenTxnIds[id]; saveCache(); renderAll(); renderHiddenTxns();
    sb("khata_txn_hidden?txn_id=eq." + encodeURIComponent(id) + "&user_id=eq." + encodeURIComponent(myId()), { method: "DELETE" })
      .then(function (res) {
        if (!res.ok) { hiddenTxnIds[id] = true; saveCache(); renderAll(); renderHiddenTxns(); setTxnMsg(tr("Record wapas nahi aa saka. Dobara try karein."), false); }
      }).catch(function () {
        queueOp({ key: newUuid(), op: "unhide", table: "khata_txn_hidden", id: id, ts: Date.now() });
      });
  }

  function loadHiddenIds() {
    // v24.11: meri hidden record ids lao (khata_txn_hidden). Table na ho
    // (purana SQL) to khaali set — load kabhi is par fail nahi hota.
    if (guestMode) return Promise.resolve(hiddenTxnIds);
    return sb("khata_txn_hidden?select=txn_id&user_id=eq." + encodeURIComponent(myId()), {})
      .then(function (res) {
        if (res.ok && res.body) {
          hiddenTxnIds = {};
          res.body.forEach(function (r) { if (r.txn_id) hiddenTxnIds[r.txn_id] = true; });
        }
        return hiddenTxnIds;
      }).catch(function () { return hiddenTxnIds; });
  }

  // Fetch the full ledger in bounded pages so balances never silently stop
  // counting after the first 500 records. A 500-row page stays below the
  // common PostgREST max_rows setting and keeps each response manageable.
  // v86: DELTA SYNC — har boot par poora hisaab dobara nahi; sirf woh rows
  // jo aakhri sync ke baad badli hain (updated_at > watermark). Base = is
  // workspace ki taaza local rows (in-memory agar maujood, warna cache).
  // FULL fetch: pehli dafa (koi watermark nahi), 24h se purana full sync
  // (server-side delete kisi aur device se — us ki staleness ka bound),
  // ya delta par 42703 (PostgREST schema cache mein updated_at abhi nahi).
  function txnWatermark(rows) {
    var max = null;
    (rows || []).forEach(function (t) {
      var u = t && t.updated_at;
      if (u && (!max || u > max)) max = u;
    });
    return max;
  }
  function sortTxnsDesc(rows) {
    return rows.slice().sort(function (a, b) {
      if (a.txn_date !== b.txn_date) return a.txn_date < b.txn_date ? 1 : -1;
      var ca = a.created_at || "\uffff", cb = b.created_at || "\uffff"; // Postgres DESC: NULL pehle
      if (ca !== cb) return ca < cb ? 1 : -1;
      return 0;
    });
  }
  function loadAllTransactions() {
    var pageSize = 500, offset = 0, rows = [];
    var cached = loadCache(currentWorkspaceId);
    var base = [];
    var mem = (txns || []).filter(function (t) { return t.workspace_id === currentWorkspaceId; });
    if (mem.length) base = mem;
    else if (cached && Array.isArray(cached.txns)) base = cached.txns;
    var watermark = txnWatermark(base);
    if (cached && cached.txnFullSyncAt) txnFullSyncAt = cached.txnFullSyncAt;
    var needFull = !watermark || !txnFullSyncAt || (Date.now() - txnFullSyncAt > 24 * 60 * 60 * 1000);
    function loadPage() {
      var q = "khata_transactions?select=*&workspace_id=eq." + encodeURIComponent(currentWorkspaceId)
        + (needFull
          ? "&order=txn_date.desc&order=created_at.desc"
          : "&updated_at=gt." + encodeURIComponent(watermark) + "&order=updated_at.asc&order=created_at.asc");
      return sb(q, {
        range: offset + "-" + (offset + pageSize - 1)
      }).then(function (res) {
        if (!res.ok) {
          if (!needFull && res.body && res.body.code === "42703") { needFull = true; offset = 0; rows = []; return loadPage(); }
          throw new Error("txns load failed");
        }
        var page = Array.isArray(res.body) ? res.body : [];
        rows = rows.concat(page);
        if (page.length === pageSize) {
          offset += pageSize;
          return loadPage();
        }
        if (needFull) { txnFullSyncAt = Date.now(); return rows; }
        var byId = {};
        base.forEach(function (t) { byId[t.id] = t; });
        rows.forEach(function (t) { byId[t.id] = t; });
        return sortTxnsDesc(Object.keys(byId).map(function (k) { return byId[k]; }));
      });
    }
    return loadPage();
  }

  // v136: timeout vs server farq — chain ke apne "X load failed" Error
  // (server ne jawab diya lekin !ok) ko timeout mat samjho. isNetErr ka
  // "load failed" pattern usay ghalat pakarta hai; Safari ka asal fetch
  // fail TypeError hota hai, is liye naam-check hi kaafi hai.
  function isTimeoutErr(err) {
    if (!err) return false;
    if (err.name === "TypeError") return true;
    if (err.message === "request-timeout") return true;
    return /failed to fetch|networkerror|network request failed/i.test(String(err.message || ""));
  }

  // v136: cache se state bharo (boot / space-switch par foran paint + loadAll
  // catch par fallback — aik hi jagah, dono raste wahi state banayein).
  function applyCacheToState(c) {
    dbReady = true;
    profiles = c.profiles || [];
    workspaces = Array.isArray(c.workspaces) ? c.workspaces : workspaces;
    currentWorkspaceId = c.workspaceId || currentWorkspaceId;
    try { if (currentWorkspaceId) window.localStorage.setItem(ACTIVE_WS_KEY, currentWorkspaceId); } catch (e) {}
    txns = c.txns || [];
    hiddenTxnIds = {};
    (c.hidden || []).forEach(function (hid) { hiddenTxnIds[hid] = true; });
    myContacts = (c.contacts || []).map(function (x) { x.manual = true; return x; });
    notifs = c.notifs || [];
    recurringRules = c.recurring || []; // v87: offline bhi rules cache se
    monthlyReportSeen = c.monthlyReportSeen || ""; // v88
  }

  function loadAll() {
    if (guestMode) {
      // v24: guest mode mein Refresh sirf local store dobara parhta hai —
      // server ko koi call nahi jati.
      loadGuestIntoState();
      wizardDataReady = true; // v208: guest data sync load — wizard check ke liye tayyar
      renderAll();
      runPersonalBackfill(); // v238: purane unlinked records auto personal mein
      runRecurringDue(); // v87: guest rules bhi due hon to local record bane
      maybeMonthlyReport(); // v88: naye mahine mein pichhle mahine ka report
      maybeAutoRemind(); // v180: baaqi udhaar ki auto yaad-dihani
      setTxnMsg("", true);
      return;
    }
    setTxnMsg("");
    // v136: cache-first paint — boot/space-switch par saved hisaab foran
    // dikhao, network background mein sync kare. Sirf tab jab in-memory
    // state khaali ho (save ke baad wale refresh par stale flicker na ho).
    if (!profiles.length && !txns.length) {
      var cachedFirst = loadCache(currentWorkspaceId);
      if (cachedFirst) {
        applyCacheToState(cachedFirst);
        wizardDataReady = true; // v208: cache se data mil gaya — wizard check ke liye tayyar
        renderWorkspaceBar();
        renderAll();
        renderNotifBadge();
      }
    }
    acceptInviteFromUrl().then(function (accepted) {
      if (accepted) { teardownRealtime(); loadAll(); return; }
      profilesQuery(true).then(function (res) {
      // v148: naye columns na hon to 42703 aata hai — stages: (1) full
      // (business_name/bio samet); (2) v144 wale columns (business_role/
      // address, bina business_name/bio — v144 migration chali ho to role
      // data salamat rehta hai); (3) v143 wale columns (avatar/phone
      // salamat); (4) minimal columns (purana SQL). Koi stage crash nahi.
      if (!res.ok && res.body && res.body.code === "42703") return sb("khata_profiles?select=id,name,email,created_at,avatar_url,username,active_workspace_id,monthly_budget,savings_goal,phone,business_role,address&order=name.asc").then(function (res2) {
        if (!res2.ok && res2.body && res2.body.code === "42703") return sb("khata_profiles?select=id,name,email,created_at,avatar_url,username,active_workspace_id,monthly_budget,savings_goal,phone&order=name.asc").then(function (res3) {
          if (!res3.ok && res3.body && res3.body.code === "42703") return sb("khata_profiles?select=id,name,email,created_at&order=name.asc");
          return res3;
        });
        return res2;
      });
      return res;
    }).then(function (res) {
      if (!res.ok) {
        if (tableMissing(res)) {
          dbReady = false;
          $("setupBox").hidden = false;
          $("authWrap").hidden = true;
          $("appShell").hidden = true;
          return null;
        }
        throw new Error("profiles load failed");
      }
      dbReady = true;
      $("setupBox").hidden = true;
      profiles = res.body || [];
      var selfProfile = null;
      profiles.forEach(function (p) { if (p.id === myId()) selfProfile = p; });
      currentWorkspaceId = (selfProfile && selfProfile.active_workspace_id) || currentWorkspaceId;
      if (!currentWorkspaceId) throw new Error("active workspace missing");
      try { window.localStorage.setItem(ACTIVE_WS_KEY,currentWorkspaceId); } catch(e) {}
      return loadWorkspaces().then(function () { return loadAllTransactions(); });
    }).then(function (rows) {
      if (!rows) return;
      txns = rows;
      wizardDataReady = true; // v208: server se data aa gaya — wizard check ke liye tayyar
      rtLastFetch = Date.now();
      offlineMode = false;
      offlineReason = ""; // v136
      return loadHiddenIds().then(function () {
        return loadOwnCrossWorkspaceTxns().then(function () {
        renderAll();
        promptMyPhoneIfMissing(); // v251: phone na ho to aik dafa prompt
        runPersonalBackfill(); // v238: purane unlinked records auto personal mein
        if (currentView === "admin") renderAdminDashboard();
        setupRealtime();
        loadNotifs();
        loadContacts();
        loadRecurringRules().then(function () { runRecurringDue(); }); // v87: due rules ke record banein
        // v88: online path par bhi marker cache se wapas lao — warna har boot
        // par banner dobara aata (cache sirf offline branch mein restore hota tha).
        var savedMark = loadCache(currentWorkspaceId);
        if (savedMark && savedMark.monthlyReportSeen) monthlyReportSeen = savedMark.monthlyReportSeen;
        maybeMonthlyReport(); // v88: naye mahine mein pichhle mahine ka report
        maybeAutoRemind(); // v180: baaqi udhaar ki auto yaad-dihani
        saveCache();
        flushOutbox();
        });
      });
    }).catch(function (err) {
      // Offline: aakhri save hua data dikhayein (agar cache hai).
      var c = loadCache(currentWorkspaceId);
      if (c) {
        offlineMode = true;
        // v136: wajah record karo — badge "Offline" sirf tab jab browser
        // khud offline kehta hai; slow link par "Slow internet" dikhe.
        offlineReason = !navigator.onLine ? "offline" : (isTimeoutErr(err) ? "timeout" : "server");
        startOfflineRecheck(); // v68: 15s probe — theek hote hi badge khud hat jaye
        applyCacheToState(c);
        wizardDataReady = true; // v208: offline cache se data mil gaya — wizard check ke liye tayyar
        renderWorkspaceBar();
        renderAll();
        renderNotifBadge();
        setTxnMsg(tr("Connection nahi mil raha. Filhal aapko is group ka aakhri saved hisaab dikhaya ja raha hai."), false);
        renderOffline();
        runRecurringDue(); // v87: offline bhi due record queue ho jaye
        maybeMonthlyReport(); // v88: offline bhi banner dikhe, PDF online aate hi
        maybeAutoRemind(); // v180: baaqi udhaar ki auto yaad-dihani
        return;
      }
      // v136: cache na ho to bhi offline state dikhao — pehle ye branch
      // offlineMode lagati hi nahi thi, is liye pehli dafa load fail hone
      // par badge chhupa rehta tha (harness ne pakda).
      offlineMode = true;
      offlineReason = !navigator.onLine ? "offline" : (isTimeoutErr(err) ? "timeout" : "server");
      startOfflineRecheck();
      setTxnMsg(tr("Records load nahi hue — refresh karein."), false);
      renderAll(); // v24.8: cache na ho to bhi khaali state saaf render ho (blank screen nahi)
      renderOffline();
    });
    });
  }

  /* ---------- guest -> account migration (v24) ----------
     Signup/login ke baad, agar is device par guest hisaab maujood ho to
     aik dafa poocha jata hai ke use cloud account mein save karna hai ya
     nahi. SAFE design: guest UUIDs random hain, is liye contact/record ids
     wahi rehte hain — sirf guestMe ki jagah naya user id aata hai
     (payer/receiver/created_by/owner_id). Settlement notes waisi ki waisi
     rehti hain, to settled-lock bhi saath chalta hai. Agar koi record fail
     ho to guest store NAHI mit-ta — data mehfooz rehta hai aur agle login
     par dobara offer hoti hai. Guest store sirf tab mit-ta hai jab sab
     kuch kamyab ho jaye. */
  var guestMigrationOffered = false;
  function maybeOfferGuestMigration() {
    if (guestMigrationOffered || guestMode) return;
    if (!guestHasData()) return;
    guestMigrationOffered = true;
    offerGuestMigration();
  }
  // v74: DOHRI confirmation — pehle "Save karein", phir "Pakka save karein?"
  // (Haan, save karein) — tab jaa kar doGuestMigration chalta hai. Cancel
  // kisi bhi step par = kuch nahi hota, guest hisaab mehfooz rehta hai.
  function offerGuestMigration() {
    if (guestMode) return;
    if (!guestHasData()) return;
    var g = loadGuestStore();
    var n = (g.txns || []).length, c = (g.contacts || []).length, rr = (g.recurring || []).length;
    askConfirm(tr("Guest hisaab save karein?"),
      tr("Aap ke guest mode ke ") + n + tr(" records aur ") + c + tr(" dost is account mein save ho jayenge — phir ye cloud par mehfooz rahenge.") + (rr ? " " + rr + tr(" recurring rules bhi saath aayenge.") : ""),
      tr("Save karein"), function () {
        askConfirm(tr("Pakka save karein?"),
          "Ye " + n + tr(" records aur ") + c + tr(" dost aap ke account mein save ho jayenge, aur guest mode se hat jayenge. Ye wapas nahi hoga."),
          tr("Haan, save karein"), doGuestMigration);
      });
  }
  function doGuestMigration() {
    var g = loadGuestStore();
    if (!g) return;
    var me = myId();
    var guestMe = (g.me && g.me.id) || "";
    var contactJobs = (g.contacts || []).map(function (ct) {
      return sb("khata_contacts", { method: "POST", prefer: "return=representation", body: {
        id: ct.id, owner_id: me, workspace_id: currentWorkspaceId, name: ct.name, phone: ct.phone || null
      } });
    });
    Promise.all(contactJobs).then(function () {
      var txnJobs = (g.txns || []).map(function (t) {
        return sb("khata_transactions", { method: "POST", prefer: "return=representation", body: {
          id: t.id,
          payer_id: t.payer_id === guestMe ? me : t.payer_id,
          receiver_id: t.receiver_id === guestMe ? me : t.receiver_id,
          amount: t.amount, note: t.note, txn_date: t.txn_date,
          category: t.category || null, due_date: t.due_date || null, photo: t.photo || null, // v113
          created_by: me, workspace_id: currentWorkspaceId, created_at: t.created_at || new Date().toISOString()
        } });
      });
      return Promise.all(txnJobs);
    }).then(function (txnResults) {
      var txnFailed = txnResults.filter(function (r) { return !r.ok; }).length;
      // v87: guest recurring rules bhi migrate hon (ids wahi, guestMe -> me).
      var ruleJobs = (g.recurring || []).map(function (r) {
        return sb("khata_recurring", { method: "POST", prefer: "return=representation", body: {
          id: r.id, owner_id: me, workspace_id: currentWorkspaceId,
          payer_id: r.payer_id === guestMe ? me : r.payer_id,
          receiver_id: r.receiver_id === guestMe ? me : r.receiver_id,
          amount: r.amount, note: r.note || "", frequency: r.frequency, day_value: r.day_value,
          next_due: r.next_due, is_active: r.is_active !== false,
          created_at: r.created_at || new Date().toISOString()
        } });
      });
      return Promise.all(ruleJobs).then(function (ruleResults) {
        return txnFailed + ruleResults.filter(function (r) { return !r.ok; }).length;
      });
    }).then(function (failed) {
      if (failed) {
        setTxnMsg(failed + tr(" records migrate nahi hue — guest hisaab mehfooz hai, agle login par phir poocha jayega."), false);
        return;
      }
      try { window.localStorage.removeItem(GUEST_KEY); } catch (e) {}
      loadAll(); // pehle load (ye txnMsg saaf karta hai), phir kamyabi ka message
      setTxnMsg(tr("Aap ka guest hisaab account mein save ho gaya! ✓"), true);
    }).catch(function () {
      setTxnMsg(tr("Hisaab transfer nahi ho saka. Internet check karke dobara koshish karein. Aapka mehmaan wala hisaab mehfooz hai."), false);
    });
  }

  function refreshPeopleUI() { // v153: dost badle to people renders aik saath (pehle 11 jagah yahi lines dohra rahe the)
    renderPeople();
    renderPersonSelect();
    renderTxnFilterOptions();
  }
  function renderAll() {
    // v212: aik pass mein peopleMap aik dafa compute ho (neeche _pmActive).
    _pmActive = true; _pmCache = null;
    try {
    normalizeSplitTxns(txns); // v247: split marker parse, note saaf
    lockedCache = computeLockedIds(); // settled-history lock map, fresh on every data change
    renderSummary();
    renderMonthStats();
    renderInsights();
    renderPeople();
    renderSuggestions(); // v147: friend suggestions (logged-in only)
    renderPersonSelect();
    renderTxnFilterOptions();
    renderTxns();
    renderDiary(); // v114: calendar + diary taaza
    renderHousehold(); // v115: ghar ka kharcha taaza
    renderDueSoon(); // v116: due-soon list taaza
    renderBudget(); // v116: budget progress taaza
    renderSavingsGoal(); // v117: bachat goal taaza
    fillMyPhone();
    renderAccount();
    renderWorkspaceBar(); // v153: workspace bar main page par hai — renderAccount se yahan, taake Account band ho to bhi taaza rahe
    renderLocRow(); // v153: location toggle row — boot par bhi state sahi honi chahiye (v140 s9/s19)
    renderDrawer(); // v154: drawer labels har renderAll par taaza (drawer kisi bhi view se khul sakta hai)
    renderAdmin();
    renderRecurringList(); // v87: recurring page ki list taaza (chhoti list, sasti)
    openPendingCard(); // v151: ?card= link se aaya ho to Khata Card kholo (aik dafa)
    try { if (wizardOpen) renderWizardCard(); } catch (e) {} // v208: zaban badle to khula wizard bhi nayi zaban mein
    try { maybeShowWizard(); } catch (e) {} // v208: pehli dafa — naya user ho to wizard (kabhi crash nahi)
    } finally { _pmActive = false; _pmCache = null; } // v212: pass khatam — cache foran mitao
  }

  /* ---------- notifications ---------- */
  var notifs = [];
  var notifTimer = null;

  /* ---------- realtime (live updates, like Gmail) ----------
     Supabase Realtime over the supabase-js CDN build. The app's own data
     calls stay on raw PostgREST (sb()); Realtime is only a "something
     changed" signal that triggers a quiet re-fetch. If the CDN fails to
     load (offline) or Realtime is unavailable, everything still works
     with the manual Refresh button + the visibility re-fetch below. */
  var rtChannel = null;
  var rtTimer = null;
  var rtRetryTimer = null;
  var rtLastFetch = 0;
  var rtGeneration = 0;
  function liveReload() {
    if (guestMode) return; // v71: guest mode mein kabhi account data fetch nahi
    var ind = $("liveUpdating");
    // v136: offline/slow link par "Updating…" mat dikhao — background refresh
    // hai, user ko lagta hai kuch atak gaya hai (screenshot 2 wala haal).
    var slowTimer = setTimeout(function () { if (ind && !offlineMode) ind.hidden = false; }, 800);
    var done = function () { clearTimeout(slowTimer); if (ind) ind.hidden = true; rtLastFetch = Date.now(); };
    refreshTxns().then(function () { loadNotifs(); loadContacts(); loadRecurringRules(); done(); }).catch(function () { done(); });
  }
  function scheduleLiveReload() {
    if (guestMode) return; // v71: guest mode mein live reload kabhi nahi
    if (rtTimer) clearTimeout(rtTimer);
    rtTimer = setTimeout(function () { rtTimer = null; liveReload(); }, 300);
  }
  function scheduleRealtimeRetry() {
    if (guestMode || !session || rtRetryTimer) return;
    rtRetryTimer = setTimeout(function () {
      rtRetryTimer = null;
      if (!rtChannel && session && !guestMode) setupRealtime();
    }, 15000);
  }
  function setupRealtime() {
    try {
      if (!window.supabase || !window.supabase.createClient || !currentWorkspaceId || guestMode || !session) return;
      if (rtChannel) return;
      var generation = ++rtGeneration;
      var client = window.supabase.createClient(API, ANON);
      if (session.access_token && client.realtime && client.realtime.setAuth) client.realtime.setAuth(session.access_token);
      var channel = client.channel("easy-khata-live-" + currentWorkspaceId + "-" + generation)
        .on("postgres_changes", { event: "*", schema: "public", table: "khata_transactions", filter: "workspace_id=eq." + currentWorkspaceId }, scheduleLiveReload)
        .on("postgres_changes", { event: "*", schema: "public", table: "khata_notifications", filter: "user_id=eq." + myId() }, scheduleLiveReload)
        .on("postgres_changes", { event: "*", schema: "public", table: "khata_contacts", filter: "workspace_id=eq." + currentWorkspaceId }, scheduleLiveReload)
        .on("postgres_changes", { event: "*", schema: "public", table: "khata_recurring", filter: "workspace_id=eq." + currentWorkspaceId }, scheduleLiveReload)
        .on("postgres_changes", { event: "*", schema: "public", table: "khata_txn_hidden", filter: "user_id=eq." + myId() }, scheduleLiveReload)
        .on("postgres_changes", { event: "*", schema: "public", table: "user_locations" }, scheduleMapPinsReload); // v155: doston ke pins live (publication mein table ho to; na ho to 15s polling hi kaafi hai)
      rtChannel = channel;
      channel.subscribe(function(status) {
        if (status === "SUBSCRIBED") { rtLastFetch = Date.now(); return; }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          if (rtChannel === channel) rtChannel = null;
          try { channel.unsubscribe(); } catch(e) {}
          scheduleRealtimeRetry();
        }
      });
    } catch (e) {
      rtChannel = null;
      scheduleRealtimeRetry();
    }
  }
  window.EASY_KHATA_ON_SUPABASE_READY = function () { if (session && !guestMode) setupRealtime(); };
  // v82: CSP — supabase script tag ka inline onload attribute hata diya;
  // SDK ready hone ka signal JS se sunte hain (sync load ho to foran)
  (function () {
    var s = document.getElementById("supabaseSdk");
    if (!s) return;
    if (window.supabase) { window.EASY_KHATA_ON_SUPABASE_READY && window.EASY_KHATA_ON_SUPABASE_READY(); }
    else s.addEventListener("load", function () { window.EASY_KHATA_ON_SUPABASE_READY && window.EASY_KHATA_ON_SUPABASE_READY(); });
  })();
  function teardownRealtime() {
    try {
      rtGeneration++;
      if (rtTimer) { clearTimeout(rtTimer); rtTimer = null; }
      if (rtRetryTimer) { clearTimeout(rtRetryTimer); rtRetryTimer = null; }
      if (rtChannel) { var old=rtChannel; rtChannel=null; old.unsubscribe(); }
    } catch (e) { rtChannel = null; }
  }
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && session && !guestMode && Date.now() - rtLastFetch > 30000) { // v71: guestMode guard — warna guest view mein account data aa jata tha
      scheduleLiveReload();
      if (!rtChannel) setupRealtime();
    }
    // v136: app wapas khulte hi pending changes sync karne ki koshish karein.
    if (!document.hidden && session && !guestMode && loadOutbox().length) flushOutbox();
    // v155: LIVE LOCATION — tab chhupa ho to watch + map poll ruko (battery);
    // wapas aate hi sharing ON ho to dobara chalao (map khula ho to poll bhi).
    if (document.hidden) { stopLiveWatch(); stopMapPolling(); }
    else if (session && !guestMode && locSharingOn()) { startLiveWatch(); startMapPolling(); }
  });
  window.addEventListener("online", function () {
    if (session && !guestMode) { setupRealtime(); loadAll(); }
  });
  // v136: window focus par bhi pending outbox flush karein (tab wapas aane par).
  window.addEventListener("focus", function () {
    if (session && !guestMode && loadOutbox().length) flushOutbox();
  });
  // Realtime is an optimization, not the only source of truth. Poll quietly
  // while the tab is visible so a dropped socket cannot leave stale balances.
  setInterval(function () {
    if (session && !guestMode && !document.hidden && Date.now() - rtLastFetch > 90000) {
      scheduleLiveReload();
      if (!rtChannel) setupRealtime();
    }
    if (session && !guestMode && loadOutbox().length) flushOutbox();
  }, 30000);
  function fmtNotifTime(ts) {
    try {
      var d = new Date(ts);
      var dd = String(d.getDate()).padStart(2, "0");
      var mm = String(d.getMonth() + 1).padStart(2, "0");
      var hh = String(d.getHours()).padStart(2, "0");
      var mi = String(d.getMinutes()).padStart(2, "0");
      return dd + "-" + mm + "-" + d.getFullYear() + " " + hh + ":" + mi;
    } catch (e) { return fmtDate(ts); }
  }
  function notifBodyFor(t, recipientId) {
    normalizeSplitTxn(t); // v247
    var actor = myName();
    var other = t.payer_id === recipientId ? profileName(t.receiver_id) : profileName(t.payer_id);
    var a = fmtRs(t.amount);
    var note = t.note || "Food";
    var date = fmtDate(t.txn_date);
    if (t.payer_id === recipientId) return tr("Aap ne ") + other + tr(" ko ") + a + tr(" diye — ") + note + " · " + date;
    return actor + tr(" ne aap ko ") + a + tr(" diye — ") + note + " · " + date;
  }
  // v200: sendNotif HATA DIYA — client-side sb() POST khata_notifications
  // mein user_id=dost hota hai aur RLS cross-user INSERT rokta hai (v198
  // bell wala bug). Record-save ki notification isi liye kabhi nahi aati
  // thi — .catch() chup chaap fail nigal jata tha. Ab triggerPush (neeche)
  // kind bhi bhejta hai aur /api/notify (txn mode) row server-side
  // (service-role key) insert karta hai, phir push bhejta hai.
  // v180: split record ki notification mein diye hue + baaki udhaar bhi.
  // t: banaya hua net record; paidMinor/shareMinor/totalMinor: paisa.
  // payer === recipient matlab dost ne hissa se zyada diye — mujhe dene hain.
  function splitNotifBodyFor(t, recipientId, paidMinor, shareMinor, totalMinor) {
    normalizeSplitTxn(t); // v247: notification mein marker kabhi na jaye
    var note = t.note || "Food";
    var date = fmtDate(t.txn_date);
    var total = fmtRs(moneyFromMinor(totalMinor));
    var paid = fmtRs(moneyFromMinor(paidMinor));
    var share = fmtRs(moneyFromMinor(shareMinor));
    var net = fmtRs(t.amount);
    if (t.payer_id === recipientId) return total + tr(" ka khana — aap ne ") + paid + tr(" diye (hissa ") + share + "), baaki " + net + " " + myName() + " dega — " + note + " · " + date;
    return total + tr(" ka khana — aap ne ") + paid + tr(" diye (hissa ") + share + "), baaki " + net + tr(" udhaar — ") + note + " · " + date;
  }
  var notifAudioCtx = null, notifAudioUnlocked = false, notifFirstLoad = true, seenNotifIds = {};
  function unlockNotifAudio() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!notifAudioCtx) notifAudioCtx = new Ctx();
      if (notifAudioCtx.state === "suspended") {
        var resume = notifAudioCtx.resume();
        if (resume && resume.then) resume.then(function () { notifAudioUnlocked = notifAudioCtx.state === "running"; });
      }
      notifAudioUnlocked = true;
    } catch (e) { notifAudioUnlocked = false; }
  }
  function playNotifSound() {
    if (!notifAudioUnlocked || !notifAudioCtx || notifAudioCtx.state !== "running") return;
    try {
      var ctx = notifAudioCtx, now = ctx.currentTime;
      [880, 1174].forEach(function (hz, i) {
        var osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = "sine"; osc.frequency.value = hz;
        gain.gain.setValueAtTime(0.0001, now + i * 0.13);
        gain.gain.exponentialRampToValueAtTime(0.12, now + i * 0.13 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.13 + 0.11);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(now + i * 0.13); osc.stop(now + i * 0.13 + 0.12);
      });
    } catch (e) {}
  }

  // v180: record save par popup + awaz (Boss order 25 Nov 14:21 PKT).
  // Awaz: maujooda notification chime (playNotifSound) reuse — unlock
  // pointerdown/keydown par pehle se hota hai, is liye Save dabate hi
  // context warm hota hai; koi nayi audio file ya permission nahi.
  var SAVE_SOUND_KEY = "easykhata_save_sound";
  var AUTO_REMIND_KEY = "easykhata_auto_remind";
  function saveSoundEnabled() {
    try { return window.localStorage.getItem(SAVE_SOUND_KEY) !== "0"; } catch (e) { return true; }
  }
  function autoRemindEnabled() {
    try { return window.localStorage.getItem(AUTO_REMIND_KEY) !== "0"; } catch (e) { return true; }
  }
  // v193: auto-remind toggle ka server mirror — server (pg_cron +
  // /api/remind-cron) ko pata hona chahiye ke reminder ON hai ya OFF,
  // warna band toggle ke bawajood push jata rahega. localStorage toggle
  // hi source of truth hai; server sirf is ki copy rakhta hai (table
  // khata_remind_prefs; no row = ON, wahi default jo in-app toggle ka
  // hai). Guest mein kabhi nahi — guest ka koi login/server row nahi.
  function syncRemindPrefToServer() {
    if (guestMode || !session || !session.access_token) return;
    try {
      sb("khata_remind_prefs?on_conflict=user_id", {
        method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
        body: { user_id: myId(), enabled: autoRemindEnabled(), updated_at: new Date().toISOString() }
      }).catch(function () {});
    } catch (e) {}
  }
  function playSaveSound() {
    if (!saveSoundEnabled()) return;
    playNotifSound();
  }
  // Pure: "%1"/"%2" template se detail line — braces nahi (extractFunction-safe).
  function saveSuccessDetailText(template, a, b) {
    return String(template || "").split("%1").join(String(a == null ? "" : a)).split("%2").join(String(b == null ? "" : b));
  }
  var saveSuccessTimer = null;
  function showSaveSuccessPopup(title, detail) {
    var ov = $("saveSuccessOverlay"); if (!ov) return;
    var t = $("saveSuccessTitle"); if (t) t.textContent = title || tr("Record save ho gaya!");
    var d = $("saveSuccessDetail"); if (d) d.textContent = detail || "";
    var wasHidden = ov.hidden;
    ov.hidden = false;
    if (wasHidden) backPush({ kind: "saveSuccess" }); // v213: back par popup band ho
    if (saveSuccessTimer) clearTimeout(saveSuccessTimer);
    saveSuccessTimer = setTimeout(hideSaveSuccessPopup, 3000);
  }
  function hideSaveSuccessPopup() {
    backRemoveKind("saveSuccess");
    var ov = $("saveSuccessOverlay"); if (!ov) return;
    ov.hidden = true;
    if (saveSuccessTimer) { clearTimeout(saveSuccessTimer); saveSuccessTimer = null; }
  }
  // Save site se aik call: awaz + popup (title/detail caller banata hai).
  function confirmRecordSaved(title, detail) {
    playSaveSound();
    showSaveSuccessPopup(title, detail);
  }
  // v260 CRUD audit: har failure POPUP mein asal server wajah ke saath —
  // inline/off-screen msg par kabhi bharosa nahi (delete-user wala bug).
  function serverReason(res) {
    return (res && res.body && (res.body.message || res.body.detail || res.body.error)) || (res && res.status ? "HTTP " + res.status : "");
  }
  function crudFail(title, reason) {
    appDialog(title + (reason ? "\n\n" + reason : ""), { mode: "notice", title: tr("Kaam nahi hua") });
  }
  function renderSaveSoundRow() {
    var sv = $("drawerSoundValue"); if (sv) sv.textContent = saveSoundEnabled() ? tr("On") : tr("Band");
    var rv = $("drawerRemindValue"); if (rv) rv.textContent = autoRemindEnabled() ? tr("On") : tr("Band");
  }
  document.addEventListener("pointerdown", unlockNotifAudio, { passive: true });
  document.addEventListener("keydown", unlockNotifAudio);
  var notifCleanupDone = false; // v81: 90-din purani PARHI notifications — session mein sirf aik dafa
  var cleanedNotifIds = {}; // v81: DELETE-confirmed ids — dobara fetch (boot 2 dafa
  // loadNotifs chalata hai) par wapas na aayein; DELETE fail ho to set nahi hota
  function cleanupOldReadNotifs(rows){
    if(notifCleanupDone||guestMode||!session||!session.access_token)return;
    notifCleanupDone=true;
    var cutoffIso=new Date(Date.now()-90*24*3600*1000).toISOString();
    var stale=rows.filter(function(n){return n.is_read&&n.created_at&&new Date(n.created_at)<new Date(cutoffIso);});
    if(!stale.length)return;
    sb("khata_notifications?user_id=eq."+encodeURIComponent(myId())+"&is_read=eq.true&created_at=lt."+encodeURIComponent(cutoffIso),{method:"DELETE"}).then(function(res){
      if(!res.ok)return; // delete fail ho to rows agle fetch par wapas aa jayengi — local se nahi hatate
      var staleIds={};stale.forEach(function(n){staleIds[n.id]=true;cleanedNotifIds[n.id]=true;});
      notifs=notifs.filter(function(n){return !staleIds[n.id];});
      renderNotifBadge();syncAppBadge();
      if(!$("notifView").hidden)renderNotifList();
      saveCache();
    }).catch(function(){});
  }
  function loadNotifs() {
    if (document.hidden) return; // egress fix: background polling band, push phir bhi aayega
    if (guestMode || !session || !session.access_token) return; // v71: guest mode mein kabhi account notifs nahi
    sb("khata_notifications?select=*&user_id=eq." + encodeURIComponent(myId()) + "&order=created_at.desc&limit=50")
      .then(function (res) {
        if (!res.ok) return;
        var incoming = Array.isArray(res.body) ? res.body : [];
        incoming = incoming.filter(function (n) { return !(n.id && cleanedNotifIds[n.id]); }); // v81: delete-confirmed wapas nahi
        var fresh = incoming.filter(function (n) { return n.id && !seenNotifIds[n.id]; });
        if (notifFirstLoad) { incoming.forEach(function (n) { if (n.id) seenNotifIds[n.id] = true; }); notifFirstLoad = false; }
        else if (fresh.length) {
          fresh.forEach(function (n) { seenNotifIds[n.id] = true; });
          // Foreground popup + tone only while visible. Background/closed
          // delivery is handled by the push service workers (system sound).
          if (document.visibilityState === "visible") {
            playNotifSound();
            if (window.Notification && Notification.permission === "granted") {
              fresh.slice(0, 3).forEach(function (n) { try { new Notification(n.title || "Easy Khata", { body: n.body || tr("Nayi notification aayi hai."), icon: "icons/icon.svg", tag: "easy-khata-" + n.id }); } catch (e) {} });
            }
          }
        }
        notifs = incoming;
        cleanupOldReadNotifs(incoming); // v81: 90 din se purani PARHI notifications saaf (unread kabhi nahi)
        renderNotifBadge();
        syncAppBadge(); // v24.4: icon badge = asal unread count
        if (!$("notifView").hidden) renderNotifList();
        saveCache();
      }).catch(function () {});
  }
  function unreadNotifCount() {
    var n = 0;
    notifs.forEach(function (x) { if (!x.is_read) n++; });
    return n;
  }
  function renderNotifBadge() {
    // v158: unread badge drawer (☰ → Tools → Notifications) par — header
    // bell hata diya; badge sirf logged-in mode mein dikhta hai (drawer item
    // guest mein chhupa hai, renderDrawer).
    var n = unreadNotifCount();
    var db = $("drawerNotifBadge");
    if (db) { db.textContent = n > 99 ? "99+" : String(n); db.hidden = n === 0; }
  }
  // v24.4: app icon badge (Badging API) — PWA install hone par home screen ke
  // app icon par unread count dikhe, taake notification bina app khole nazar
  // aaye. API na ho to silent skip (koi crash/error nahi). Badge hamesha
  // ASAL unread count hota hai; list khuli ho to sync rukta hai (user dekh
  // raha hai — badge wapas tab aata hai jab list band ho aur unread bachein).
  var appBadgeCount = -1; // aakhri baar icon par kya set kiya (-1 = unknown)
  function clearAppBadgeNow() {
    try {
      if (typeof navigator !== "undefined" && "clearAppBadge" in navigator) {
        var c = navigator.clearAppBadge();
        if (c && c.catch) c.catch(function () {});
      }
    } catch (e) {}
    appBadgeCount = 0;
  }
  function syncAppBadge() {
    try {
      if (typeof navigator === "undefined" || !("setAppBadge" in navigator)) return;
      if (!$("notifView").hidden) return; // Yaad Dehani khuli hai — user dekh raha hai
      var n = unreadNotifCount();
      if (n === appBadgeCount) return; // pehle se wahi hai — dobara set nahi
      appBadgeCount = n;
      if (n > 0) { var p = navigator.setAppBadge(n); if (p && p.catch) p.catch(function () {}); }
      else if ("clearAppBadge" in navigator) { var c2 = navigator.clearAppBadge(); if (c2 && c2.catch) c2.catch(function () {}); }
    } catch (e) {}
  }
  // v79: Yaad Dehani redesign — kind icon, relative time, tappable links,
  // filter chips (Sab/Naye/Parhe hue) + counts.
  // v132: tap = us user ka profile kholo (expand khatam — body poori dikhti
  // hai, taake lamba text bina tap kiye parha ja sake) + chevron affordance.
  var notifFilter = "all";
  function fmtRelTime(ts) {
    try {
      var d = new Date(ts).getTime();
      if (!d) return fmtDate(ts);
      var s = Math.max(0, Math.floor((Date.now() - d) / 1000));
      if (s < 60) return tr("Abhi");
      var m = Math.floor(s / 60);
      if (m < 60) return m + tr(" minute pehle");
      var h = Math.floor(m / 60);
      if (h < 24) return h + (h === 1 ? tr(" ghanta pehle") : tr(" ghante pehle"));
      var days = Math.floor(h / 24);
      if (days === 1) return "Kal";
      if (days < 7) return days + tr(" din pehle");
      return fmtDate(ts);
    } catch (e) { return fmtDate(ts); }
  }
  function notifKindMeta(kind) {
    if (kind === "remind") return { ic: "🔔", cls: "kind-remind" };
    if (kind === "announce") return { ic: "🆕", cls: "kind-announce" };
    if (kind === "settle") return { ic: "✅", cls: "kind-settle" };
    if (kind === "admin") return { ic: "🛡️", cls: "kind-admin" };
    if (kind === "record") return { ic: "➕", cls: "kind-record" };
    return { ic: "💬", cls: "kind-other" };
  }
  // v132: notification se us user ka profile — pehle txn ka doosra fareeq
  // (admin ki taraf se add kiye gaye record mein actor admin hota hai, banda
  // txn mein hota hai), phir actor (remind mein txn_id nahi hota). Dono na
  // milen to null — tap par "Profile nahi mila" dikhega.
  function notifPersonId(x) {
    if (x.txn_id) {
      for (var i = 0; i < txns.length; i++) {
        if (txns[i].id === x.txn_id) {
          var other = txns[i].payer_id === myId() ? txns[i].receiver_id : txns[i].payer_id;
          if (other && other !== myId()) return other;
          break;
        }
      }
    }
    if (x.actor_id && x.actor_id !== myId()) return x.actor_id;
    return null;
  }
  function linkifyNotifBody(text) {
    // Pehle escape (XSS safe), phir http(s) links ko tappable banao.
    var safe = esc(text || "");
    return safe.replace(/https?:\/\/[^\s<]+/g, function (url) {
      return '<a href="' + url + '" target="_blank" rel="noopener">' + url + "</a>";
    });
  }
  function renderNotifList() {
    var unread = unreadNotifCount();
    var badge = $("notifCountBadge");
    if (badge) { badge.hidden = unread === 0; badge.textContent = unread + " nayi"; }
    var markAll = $("markAllReadBtn");
    if (markAll) markAll.hidden = unread === 0;
    document.querySelectorAll("[data-notif-filter]").forEach(function (b) {
      var f = b.getAttribute("data-notif-filter");
      var n = f === "unread" ? unread : f === "read" ? (notifs.length - unread) : notifs.length;
      b.textContent = (f === "all" ? tr("Sab") : f === "unread" ? "Naye" : "Parhe hue") + " (" + n + ")";
      b.classList.toggle("is-active", f === notifFilter);
    });
    var list = notifs.filter(function (x) {
      return notifFilter === "unread" ? !x.is_read : notifFilter === "read" ? x.is_read : true;
    });
    if (!list.length) {
      $("notifList").innerHTML = '<p class="empty">' +
        (notifFilter === "unread" ? tr("Koi nayi yaad dehani nahi — sab parha hua hai. ✓")
          : notifFilter === "read" ? tr("Abhi koi parhi hui notification nahi.")
          : tr("Abhi koi notification nahi.")) + "</p>";
      return;
    }
    var html = "";
    list.forEach(function (x) {
      var meta = notifKindMeta(x.kind);
      html += '<div class="notif' + (x.is_read ? "" : " unread") + '" data-notif="' + esc(x.id) + '">' +
        '<span class="notif-ic ' + meta.cls + '" aria-hidden="true">' + meta.ic + "</span>" +
        '<span class="notif-main"><span class="notif-title">' + esc(x.title || "") + (x.is_read ? "" : '<span class="notif-dot" aria-hidden="true"></span>') + "</span>" +
        '<span class="notif-body">' + linkifyNotifBody(x.body || "") + "</span>" +
        '<span class="notif-time">' + esc(fmtRelTime(x.created_at)) + " · " + esc(fmtNotifTime(x.created_at)) + "</span></span>" +
        '<span class="notif-go" aria-hidden="true">›</span></div>';
    });
    $("notifList").innerHTML = html;
  }
  function markNotifRead(id) {
    sb("khata_notifications?id=eq." + encodeURIComponent(id), { method: "PATCH", body: { is_read: true } })
      .then(function () { loadNotifs(); }).catch(function () {});
  }
  function markAllNotifRead() {
    sb("khata_notifications?user_id=eq." + encodeURIComponent(myId()) + "&is_read=eq.false", { method: "PATCH", body: { is_read: true } })
      .then(function () { loadNotifs(); }).catch(function () {});
  }
  function showNotifView() {
    showView("notifs");
    clearAppBadgeNow(); // v24.4: list kholi = dekh liya — icon badge clear
    loadNotifs();
  }

  /* ---------- manual contacts ---------- */
  var myContacts = [];
  function loadContacts() {
    if (guestMode || !session || !session.access_token) return Promise.resolve(0); // v71: guest mode mein kabhi account contacts nahi
    return sb("khata_contacts?select=*&workspace_id=eq." + encodeURIComponent(currentWorkspaceId) + "&owner_id=eq." + encodeURIComponent(myId()) + "&order=created_at.asc")
      .then(function (res) {
        if (!res.ok) return 0;
        myContacts = (Array.isArray(res.body) ? res.body : []).map(function (c) { c.manual = true; return c; });
        renderSummary(); // BUGFIX (v19): contacts Total Balance ko badalte hain — summary yahan dobara chahiye, warna manual dost (Ayaz) cards mein nahi aate
        renderPeople();
        renderSuggestions(); // v147: contacts aate hi exclusion set badalta hai — suggestions taaza karo
        renderPersonSelect();
        renderTxnFilterOptions();
        // BUGFIX (v21): ledger contacts se PEHLE render ho jata hai (loadAll mein
        // renderAll loadContacts se pehle chal jata hai), is liye manual doston
        // (Ayaz) ke naam pehle "Private contact" dikhte the aur wahi stuck rehta
        // tha — contacts aate hi ledger dobara render karein.
        renderTxns();
        // v154: boot race — renderAll (card) loadContacts se pehle chal jata
        // hai; contacts aate hi card dobara render karo taake "Pehle se
        // dost hain" sahi dikhe (warna pehle se dost ka card bhi "Dost add
        // karein" dikhata tha).
        if (currentView === "card" && currentCardPersonId) {
          var cp = null;
          (profiles || []).forEach(function (pr) { if (pr && pr.id === currentCardPersonId) cp = pr; });
          if (cp) renderCardView(cp);
        }
        saveCache();
        return maybeLinkContacts();
      }).catch(function () { return 0; });
  }
  function contactPhoneMatch(a, b) {
    var na = normPhone(a), nb = normPhone(b);
    return !!(na && nb && na === nb);
  }
  // v251 PERMANENT AUTO-LINK (Boss order 31 Dec 2026): manual contact
  // (phone/email) ke records khud-ba-khud asal account se jur jayein jab
  // wo shakhs account banaye/login kare — har user ke liye, hamesha,
  // bina manual kaam ke. Teen hifazati tehain:
  //  (1) Owner side: app khulte hi mere TAMAM workspaces ke manual
  //      contacts profiles se match (phone normalized +92/0, ya email);
  //      unique match ho to records profile id par move + contact linked.
  //  (2) User side: apna phone profile mein na ho to app khulte hi
  //      aik dafa prompt (promptMyPhoneIfMissing) — number save hotay hi
  //      owner ke agle app-open par link ho jata hai.
  //  (3) Cross-workspace: mere records doosri workspace (Power House)
  //      mein hon to Personal Space mein bhi dikhte hain
  //      (loadOwnCrossWorkspaceTxns) — link ke baad data ghayab nahi.
  // Ambiguous (aik number par 2+ profiles) ho to auto-link NAHI —
  // ghalat shakhs ko hisaab nahi jana chahiye; manual merge button
  // (detail page "Account se link karein") fallback hai.
  function contactLinkTargets(c) {
    var out = [];
    profiles.forEach(function (pr) {
      if (!pr || pr.id === myId() || pr.id === c.id) return;
      var byPhone = c.phone && contactPhoneMatch(c.phone, pr.phone);
      var byEmail = c.email && pr.email && String(c.email).trim().toLowerCase() === String(pr.email).trim().toLowerCase();
      if (byPhone || byEmail) out.push(pr);
    });
    return out;
  }
  function maybeLinkContacts() {
    if (guestMode || !session || !session.access_token) return Promise.resolve(0);
    // Sirf current workspace nahi — mere saaray workspaces ke contacts.
    return sb("khata_contacts?select=*&owner_id=eq." + encodeURIComponent(myId()) + "&order=created_at.asc")
      .then(function (res) {
        if (!res.ok || !Array.isArray(res.body)) return 0;
        var jobs = [];
        res.body.forEach(function (c) {
          if (c.linked_profile_id) {
            // v252: pehle se linked manual contact (phone wali row) —
            // manual list se hamesha ke liye bahar, permanent user mein.
            // Add-friend/rename rows (phone null) ko nahi chherna.
            if (c.phone) {
              var lt = null;
              profiles.forEach(function (pr) { if (pr.id === c.linked_profile_id) lt = pr; });
              if (lt) jobs.push(linkContactToProfile(c, lt));
            }
            return;
          }
          if (!c.phone && !c.email) return;
          var targets = contactLinkTargets(c);
          if (targets.length !== 1) return; // 0 = account nahi bana; 2+ = ambiguous, manual merge
          jobs.push(linkContactToProfile(c, targets[0]));
        });
        if (!jobs.length) return 0;
        return Promise.all(jobs).then(function (results) {
          var merged = results.filter(function (r) { return r; }).length;
          if (merged) refreshTxns();
          return merged;
        });
      }).catch(function () { return 0; });
  }
  function linkContactToProfile(c, target) {
    var me = myId();
    // Records move karo — pehle mere banaye hue, phir (split doosre ne
    // banaya ho to) workspace ke baaki matching rows. Har step par
    // row-count verify; adhoora move ho to contact delete/link NAHI.
    function moveParty(field) {
      var base = field + "=eq." + encodeURIComponent(c.id) +
        (c.workspace_id ? "&workspace_id=eq." + encodeURIComponent(c.workspace_id) : "");
      function moveWith(filter) {
        return sb("khata_transactions?select=id,note&" + filter).then(function (found) {
          if (!found.ok) throw new Error("contact-link-read-failed");
          var rows = Array.isArray(found.body) ? found.body : [];
          if (!rows.length) return rows;
          var body = {}; body[field] = target.id;
          return sb("khata_transactions?" + filter, {
            method: "PATCH", prefer: "return=representation", body: body
          }).then(function (updated) {
            if (!updated.ok || !Array.isArray(updated.body) || updated.body.length !== rows.length) {
              throw new Error("contact-link-update-incomplete");
            }
            return rows;
          });
        });
      }
      return moveWith(base + "&created_by=eq." + encodeURIComponent(me)).then(function (moved) {
        return moveWith(base).then(function (rest) { return moved.concat(rest); });
      });
    }
    // Split marker ke andar bhi purani contact id nayi profile id se
    // badlo, warna popup mein dost "Unknown" dikhega.
    function fixSplitMarkers() {
      if (!c.workspace_id) return Promise.resolve();
      return sb("khata_transactions?select=id,note&workspace_id=eq." + encodeURIComponent(c.workspace_id) +
        "&note=ilike.*" + encodeURIComponent("EK-SPLIT") + "*&limit=500")
        .then(function (res) {
          if (!res.ok || !Array.isArray(res.body)) return;
          var jobs = [];
          res.body.forEach(function (row) {
            var t = { note: row.note || "" };
            normalizeSplitTxn(t);
            if (!t.split_detail) return;
            var changed = false;
            t.split_detail.people = t.split_detail.people.map(function (pr) {
              if (pr[0] === c.id) { changed = true; return [target.id, pr[1] || target.name || "", pr[2], pr[3], pr[4]]; }
              return pr;
            });
            if (!changed) return;
            jobs.push(sb("khata_transactions?id=eq." + encodeURIComponent(row.id), {
              method: "PATCH", prefer: "return=minimal",
              body: { note: splitNoteWithDetail(t.note, t.split_detail) }
            }).then(function () {}, function () {}));
          });
          return Promise.all(jobs);
        }).catch(function () {});
    }
    return moveParty("payer_id").then(function () {
      return moveParty("receiver_id");
    }).then(fixSplitMarkers).then(function () {
      // v252 PERMANENT CONVERSION (Boss clarification): manual contact
      // row DELETE — shakhs manual friends list se bahar, sirf asal
      // registered/permanent user ki entry rahegi (profile naam/photo),
      // records/balance/history pehle hi profile id par move ho chuke.
      // Duplicate manual+permanent entry kabhi nahi.
      return sb("khata_contacts?id=eq." + encodeURIComponent(c.id) +
        "&owner_id=eq." + encodeURIComponent(me), { method: "DELETE", prefer: "return=representation" })
        .then(function (removed) {
          if (!removed.ok) throw new Error("contact-link-cleanup-failed");
          return true;
        });
    }).then(function () {
      myContacts = myContacts.filter(function (x) { return x.id !== c.id; }); renderAll();
      confirmRecordSaved(tr("Record link ho gaya!"),
        (c.name || target.name || "") + tr(" ke purane records un ke account se jur gaye hain."));
      return true;
    }).catch(function () { return false; });
  }
  // Manual merge fallback: detail page se admin/owner khud link kare
  // (ambiguous number ya phone profile mein na ho tab).
  function manualMergeContact(personId) {
    var c = contactForPerson(personId);
    if (!c || c.linked_profile_id) { setTxnMsg(tr("Ye dost pehle se account se linked hai."), true); return; }
    appPrompt(tr("Us shakhs ka account email ya phone number likhein:"), c.phone || "",
      { title: tr("Account se link karein") }).then(function (val) {
      if (val === null) return;
      val = String(val || "").trim();
      var matches = profiles.filter(function (pr) {
        return pr.id !== myId() && (contactPhoneMatch(val, pr.phone) ||
          (pr.email && pr.email.toLowerCase() === val.toLowerCase()));
      });
      if (matches.length !== 1) {
        setTxnMsg(matches.length ? tr("Is number/email par aik se zyada account hain — sahi email likhein.")
          : tr("Is email/phone par koi Easy Khata account nahi mila. Pehle un se account banwa kar aik dafa login karwayein."), false);
        return;
      }
      var target = matches[0];
      appConfirmDouble((c.name || "") + tr(" ke saaray records ") + (target.name || target.email) +
        tr(" ke account se link kar dein? Balance aur history waisi hi rahegi."),
        { title: tr("Account se link karein") },
        tr("Pakka link karein? Ye records ab un ke account mein bhi dikhenge."))
        .then(function (ok) {
          if (!ok) return;
          linkContactToProfile(c, target).then(function (done) {
            if (done) { loadContacts(); }
            else setTxnMsg(tr("Link nahi ho saka — internet check kar ke dobara try karein."), false);
          });
        });
    });
  }
  // User side self-heal: profile mein phone na ho to aik dafa prompt.
  var phonePromptShown = false;
  function promptMyPhoneIfMissing() {
    if (guestMode || phonePromptShown || !session) return;
    var me = myProfile();
    if (!me || (me.phone && normPhone(me.phone))) return;
    try { if (window.sessionStorage.getItem("ek_phone_prompt_" + myId())) return; } catch (e) {}
    phonePromptShown = true;
    try { window.sessionStorage.setItem("ek_phone_prompt_" + myId(), "1"); } catch (e) {}
    appPrompt(tr("Apna WhatsApp number likhein taake doston ke purane records aap ke account se khud jur jayein:"),
      "", { title: tr("Phone number add karein"), inputType: "tel", placeholder: "0300 1234567" })
      .then(function (val) {
        if (val === null || !String(val).trim()) return;
        var phone = normPhone(val);
        if (!phone) { setTxnMsg(tr("Sahi phone number likhein (example: 0300 1234567)."), false); return; }
        sb("khata_profiles?id=eq." + encodeURIComponent(myId()), {
          method: "PATCH", prefer: "return=minimal", body: { phone: phone }
        }).then(function (res) {
          if (!res.ok) { setTxnMsg(tr("Number save nahi hua — dobara try karein."), false); return; }
          if (me) me.phone = phone;
          myPhone = phone;
          confirmRecordSaved(tr("Number save ho gaya!"),
            tr("Doston ke purane records jald aap ke account mein nazar aayenge."));
        }).catch(function () { setTxnMsg(tr("Number save nahi hua — internet check karein."), false); });
      });
  }
  // Cross-workspace: mere records kisi aur workspace mein hon (maslan
  // Power House ka khana, main Personal Space mein hun) to wo bhi
  // balance/history mein shamil karo — sirf wo records jin mein main
  // khud payer/receiver hun (privacy). Cache mein save nahi hote.
  function loadOwnCrossWorkspaceTxns() {
    if (guestMode || !session || !currentWorkspaceId) return Promise.resolve();
    var me = myId();
    var q = "khata_transactions?select=*&workspace_id=neq." + encodeURIComponent(currentWorkspaceId) +
      "&or=(payer_id.eq." + encodeURIComponent(me) + ",receiver_id.eq." + encodeURIComponent(me) + ")" +
      "&order=txn_date.desc&limit=500";
    return sb(q).then(function (res) {
      if (!res.ok || !Array.isArray(res.body) || !res.body.length) return;
      var seen = {};
      txns.forEach(function (t) { seen[t.id] = true; });
      res.body.forEach(function (t) {
        if (!seen[t.id]) { t._crossWorkspace = true; txns.push(t); }
      });
      txns = sortTxnsDesc(txns);
    }).catch(function () {});
  }
  function refreshTxns() {
    if (guestMode) return Promise.resolve(); // v71: guest mode mein kabhi account txns fetch nahi
    return loadAllTransactions()
      .then(function (rows) {
        txns = rows;
        return loadHiddenIds().then(function () { renderAll(); });
      }).catch(function () {});
  }

  /* ---------- recurring records (v87) ----------
     Rule = aik record jo har mahina / har hafta khud ban jata hai.
     - Table khata_recurring (owner-only RLS); guest rules local store mein.
     - Due check loadAll par chalta hai: next_due <= aaj wale active rules
       ke liye txn banta hai (txn_date = due date, imandari se), phir
       next_due aik period aage. Aik run mein zyada se zyada 3 chhoote hue
       (lambi chhutti ke baad sailaab na aaye — baaki agle run mein).
     - Txn id deterministic hai (rule + due date) — dobara run ya khoi hui
       response par bhi duplicate nahi banta (POST 409 = pehle hi bana hua). */
  var WEEKDAYS_UR = ["Peer", "Mangal", "Budh", "Jumeraat", "Jumma", "Hafta", "Itwaar"];
  function loadRecurringRules() {
    if (guestMode) return Promise.resolve(recurringRules);
    if (!currentWorkspaceId) return Promise.resolve(recurringRules);
    return sb("khata_recurring?select=*&workspace_id=eq." + encodeURIComponent(currentWorkspaceId) + "&order=next_due.asc")
      .then(function (res) {
        if (res.ok) recurringRules = Array.isArray(res.body) ? res.body : [];
        return recurringRules;
      }).catch(function () { return recurringRules; });
  }
  function saveRecurringRule(rule) {
    if (guestMode) { saveGuestStore(); saveCache(); return Promise.resolve(true); }
    return sb("khata_recurring?id=eq." + encodeURIComponent(rule.id), { method: "PATCH", prefer: "return=minimal", body: { next_due: rule.next_due, last_run_at: rule.last_run_at, is_active: rule.is_active, updated_at: new Date().toISOString() } })
      .then(function (res) {
        if (res.ok) { saveCache(); return true; }
        if (isTransientResponse(res)) { queueOp({ key: newUuid(), op: "update", table: "khata_recurring", id: rule.id, body: { next_due: rule.next_due, last_run_at: rule.last_run_at, is_active: rule.is_active }, ts: Date.now() }); saveCache(); return true; }
        return false;
      }).catch(function () {
        queueOp({ key: newUuid(), op: "update", table: "khata_recurring", id: rule.id, body: { next_due: rule.next_due, last_run_at: rule.last_run_at, is_active: rule.is_active }, ts: Date.now() });
        saveCache();
        return true;
      });
  }
  function createRecurringTxn(rule, dueDate) {
    var id = recurringDueId(rule.id, dueDate);
    var exists = null;
    txns.forEach(function (t) { if (t.id === id) exists = t; });
    if (exists) return Promise.resolve(0);
    var body = { payer_id: rule.payer_id, receiver_id: rule.receiver_id, amount: rule.amount, note: rule.note, txn_date: dueDate, created_by: rule.owner_id, workspace_id: rule.workspace_id };
    if (guestMode) {
      txns.unshift(Object.assign({ id: id, created_at: new Date().toISOString() }, body));
      saveGuestStore();
      linkPersonalFromTxn(Object.assign({ id: id }, body)); // v232
      return Promise.resolve(1);
    }
    return sb("khata_transactions", { method: "POST", prefer: "return=representation", body: Object.assign({ id: id }, body) })
      .then(function (res) {
        if (res.ok) {
          var created = res.body && res.body[0];
          if (created) {
            txns.unshift(created);
            linkPersonalFromTxn(created); // v232
            var other = rule.payer_id === myId() ? rule.receiver_id : rule.payer_id;
            if (other && other !== myId()) { triggerPush(other, myName() + " ne record add kiya", notifBodyFor(created, other), created.id, "record"); }
          }
          return 1;
        }
        if (res.status === 409) return 0;
        if (isTransientResponse(res)) { offlineTxnInsert(Object.assign({ id: id }, body)); linkPersonalFromTxn(Object.assign({ id: id }, body)); return 1; } // v232
        return 0;
      }).catch(function () { offlineTxnInsert(Object.assign({ id: id }, body)); linkPersonalFromTxn(Object.assign({ id: id }, body)); return 1; }); // v232
  }
  function runRecurringDue() {
    if (recurringDueRunning) return Promise.resolve(0);
    if (!guestMode && !currentWorkspaceId) return Promise.resolve(0);
    recurringDueRunning = true;
    var today = todayLocal();
    var due = recurringRules.filter(function (r) { return r.is_active && r.next_due && r.next_due <= today; });
    if (!due.length) { recurringDueRunning = false; return Promise.resolve(0); }
    var created = 0;
    var jobs = due.map(function (rule) {
      var dates = [];
      var d = rule.next_due;
      while (d <= today && dates.length < 3) { dates.push(d); d = nextRecurringDate(rule.frequency, rule.day_value, d); }
      var chain = Promise.resolve();
      dates.forEach(function (dueDate) { chain = chain.then(function () { return createRecurringTxn(rule, dueDate); }); });
      return chain.then(function (n) {
        created += n;
        rule.next_due = d;
        rule.last_run_at = new Date().toISOString();
        return saveRecurringRule(rule);
      });
    });
    return Promise.all(jobs).then(function () {
      recurringDueRunning = false;
      if (created) { saveCache(); renderAll(); }
      return created;
    }).catch(function () { recurringDueRunning = false; return created; });
  }
  function renderRecurringList() {
    var box = $("recurringList");
    if (!box) return;
    // v153: Recurring page band ho to list rebuild mat karo — kholte hi acctRecurringBtn handler render karta hai.
    var rv = $("recurringView"); if (rv && rv.hidden) return;
    // v92: live stats — active/paused ginti + agla record (khud update hota hai).
    var stats = $("recurringStats");
    if (stats) {
      var active = 0, paused = 0, nextDue = null;
      recurringRules.forEach(function (r) {
        if (r.is_active) { active++; if (r.next_due && (!nextDue || r.next_due < nextDue)) nextDue = r.next_due; }
        else paused++;
      });
      stats.innerHTML = '<div class="rec-stat"><strong>' + active + '</strong><span>Active</span></div>'
        + '<div class="rec-stat"><strong>' + paused + '</strong><span>Paused</span></div>'
        + '<div class="rec-stat"><strong>' + esc(nextDue ? fmtDate(nextDue) : "—") + '</strong><span>Agla record</span></div>';
    }
    var list = recurringRules.slice().sort(function (a, b) { return (a.next_due || "") < (b.next_due || "") ? -1 : 1; });
    if (!list.length) {
      // v92: rich empty state — icon + wazeh text + seedha Khata form par le jane wala button.
      box.innerHTML = tr('<div class="rec-empty"><div class="rec-empty-ico">🔁</div><strong>Abhi koi recurring record nahi</strong><p class="muted">Naya record save karte waqt “Har dafa repeat karein” tick karein — phir har mahina ya har hafta record khud ban jayega.</p><button class="btn btn-primary" type="button" data-rec-new>➕ Naya record banayein</button></div>');
      return;
    }
    var html = "";
    list.forEach(function (r) {
      var other = r.payer_id === myId() ? r.receiver_id : r.payer_id;
      var name = profileName(other) || "—";
      var dir = r.payer_id === myId() ? tr("Diye") : tr("Liye");
      var freqTxt = r.frequency === "weekly"
        ? ("Har hafta · " + WEEKDAYS_UR[(r.day_value || 1) - 1])
        : (tr("Har mahina · ") + r.day_value + tr(" tareekh"));
      html += '<div class="rec-rule"><span class="rec-dot ' + (r.is_active ? "on" : "off") + '" aria-hidden="true"></span><div class="rec-rule-main"><strong>' + esc(name) + " — " + esc(fmtRs(r.amount)) + " (" + dir + ")</strong>"
        + '<span class="muted">' + esc(freqTxt) + " · Agla: " + esc(r.next_due || "—") + (r.is_active ? "" : " · ⏸ Paused") + "</span>"
        + (r.note ? '<span class="muted">' + esc(r.note) + "</span>" : "")
        + '</div><div class="rec-actions"><button class="btn btn-soft" type="button" data-rec-toggle="' + esc(r.id) + '">' + (r.is_active ? "Pause" : "Resume") + '</button>'
        + '<button class="btn btn-ghost" type="button" data-rec-del="' + esc(r.id) + '">Delete</button></div></div>';
    });
    box.innerHTML = html;
  }
  function toggleRecurringRule(id) {
    var rule = null;
    recurringRules.forEach(function (r) { if (r.id === id) rule = r; });
    if (!rule) return;
    rule.is_active = !rule.is_active;
    renderRecurringList();
    saveRecurringRule(rule).then(function (ok) {
      if (!ok) { rule.is_active = !rule.is_active; renderRecurringList(); crudFail(tr("Recurring update nahi hua."), ""); return; }
      setRecurringMsg(rule.is_active ? tr("Recurring dobara on ho gaya.") : tr("Recurring pause ho gaya — agla record nahi banega."), true);
      confirmRecordSaved(rule.is_active ? tr("Recurring on ho gaya!") : tr("Recurring pause ho gaya!"), fmtRs(rule.amount));
    });
  }
  function deleteRecurringRule(id) {
    var rule = null;
    recurringRules.forEach(function (r) { if (r.id === id) rule = r; });
    if (!rule) return;
    var other = rule.payer_id === myId() ? rule.receiver_id : rule.payer_id;
    askDoubleConfirm(tr("Recurring hatayein?"), tr("Ye repeat band ho jayega — ") + (profileName(other) || tr("dost")) + tr(" ke saath ") + fmtRs(rule.amount) + tr(" ka record ab khud nahi banega. Pehle se bane hue records nahi hatenge."), tr("Hata dein"), function () {
      recurringRules = recurringRules.filter(function (r) { return r.id !== id; });
      renderRecurringList();
      if (guestMode) { saveGuestStore(); setRecurringMsg("Recurring hata diya gaya.", true); return; }
      sb("khata_recurring?id=eq." + encodeURIComponent(id), { method: "DELETE" })
        .then(function (res) {
          if (res.ok) { saveCache(); setRecurringMsg("Recurring hata diya gaya.", true); confirmRecordSaved(tr("Recurring delete ho gaya!"), fmtRs(rule.amount)); return; }
          if (isTransientResponse(res)) { queueOp({ key: newUuid(), op: "delete", table: "khata_recurring", id: id, ts: Date.now() }); saveCache(); setRecurringMsg("Recurring hata diya gaya. Internet aate hi update ho jayega.", true); return; }
          recurringRules.push(rule); renderRecurringList();
          crudFail(tr("Recurring hataya nahi gaya."), serverReason(res));
        }).catch(function () {
          queueOp({ key: newUuid(), op: "delete", table: "khata_recurring", id: id, ts: Date.now() });
          saveCache();
          setRecurringMsg("Recurring hata diya gaya. Internet aate hi update ho jayega.", true);
        });
    });
  }
  function setRecurringMsg(text, ok) {
    var el = $("recurringMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function setContactMsg(text, ok) {
    var el = $("contactMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function addContact() {
    var name = $("newContactName").value.trim();
    var phoneRaw = $("newContactPhone").value.trim();
    if (!name) { setContactMsg(tr("Dost ka naam likhein."), false); return; }
    var phone = phoneRaw ? normPhone(phoneRaw) : "";
    if (phoneRaw && !phone) { setContactMsg(tr("Sahi phone number likhein (example: 0300 1234567)."), false); return; }
    var dupProfile = null;
    profiles.forEach(function (p) { if (phone && contactPhoneMatch(phone, p.phone)) dupProfile = p; });
    if (dupProfile) { setContactMsg(tr("Ye number pehle se app par hai (") + (dupProfile.name || dupProfile.email) + ") — unhein seedha chunein.", false); return; }
    var dupContact = null;
    myContacts.forEach(function (c) { if (phone && contactPhoneMatch(phone, c.phone)) dupContact = c; });
    if (dupContact) { setContactMsg(tr("Ye number pehle se aap ke contacts mein hai (") + (dupContact.name || "") + ").", false); return; }
    if (guestMode) {
      // v24: guest contact — sirf local store, server ko kuch nahi.
      var guestRec = { id: newUuid(), owner_id: guestMeId, name: name, phone: phone || null, created_at: new Date().toISOString(), manual: true };
      myContacts.push(guestRec);
      saveGuestStore();
      $("newContactName").value = "";
      $("newContactPhone").value = "";
      setContactMsg(tr("Dost add ho gaya!"), true);
      renderSummary();
      refreshPeopleUI();
      $("txnPerson").value = guestRec.id;
      cdSync($("txnPerson")); // v73: custom dropdown label bhi naye dost par le jao
      return;
    }
    var btn = $("saveContactBtn");
    btn.disabled = true;
    var contactBody = { id: newUuid(), owner_id: myId(), workspace_id: currentWorkspaceId, name: name, phone: phone || null };
    sb("khata_contacts", { method: "POST", prefer: "return=representation", body: contactBody }).then(function (res) {
      if (btn) btn.disabled = false;
      if (!res.ok) {
        if(isTransientResponse(res)){markConnectionIssue();var queued=offlineContactInsert(contactBody);$("newContactName").value="";$("newContactPhone").value="";setContactMsg(tr("Server se rabta nahi ho saka") + saveErrDetail(res) + tr(". Dost ka naam phone mein save ho gaya; thodi der mein khud update ho jayega."),true);renderSummary();refreshPeopleUI();$("txnPerson").value=queued.id;cdSync($("txnPerson"));return;}
        setContactMsg(tr("Dost save nahi hua (")+res.status+")" + saveErrDetail(res) + tr(" — dobara try karein."), false); return;
      }
      var created = res.body && res.body[0];
      if (!created) { crudFail(tr("Dost save nahi hua."), serverReason(res)); return; }
      created.manual = true; myContacts.push(created); saveCache();
      $("newContactName").value = "";
      $("newContactPhone").value = "";
      setContactMsg(tr("Dost add ho gaya!"), true); confirmRecordSaved(tr("Dost add ho gaya!"), name);
      renderSummary();
      refreshPeopleUI();
      $("txnPerson").value = created.id; cdSync($("txnPerson")); // v73: label sync
    }).catch(function () {
      if (btn) btn.disabled = false;
      var createdOffline = offlineContactInsert(contactBody);
      $("newContactName").value = "";
      $("newContactPhone").value = "";
      setContactMsg(tr("Dost ka naam save ho gaya. Internet aate hi update ho jayega."), true);
      renderSummary();
      refreshPeopleUI();
      $("txnPerson").value = createdOffline.id;
      cdSync($("txnPerson")); // v73: label sync
    });
  }
  function deleteContact(id) {
    var c = contactForPerson(id); // v154: linked row bhi mile (id ya linked_profile_id)
    if (!c) return;
    // v154: row operations (DELETE / outbox / local filter) ROW ki id (c.id)
    // se hote hain — linked row ki id UUID hai, person id nahi. Txn wale
    // hisaab (count/hide) person id se hi rehte hain (txns mein profile id hoti hai).
    // My own manual contact — can be deleted even with records (user request 2026-11-05).
    // If there are records, those are deleted first (only the ones I created), then the contact.
    // BUT: settled history can never be deleted — if any record is locked, refuse.
    var count = 0, hasLocked = false;
    visibleTxns().forEach(function (t) {
      if ((t.payer_id === id || t.receiver_id === id) && (t.payer_id === myId() || t.receiver_id === myId())) { count++; if (isTxnLocked(t)) hasLocked = true; }
    });
    if (hasLocked) { setPeopleMsg(tr("Is dost ka locked hisaab history mein save hai — usay delete nahi kar sakte."), false); return; }
    var text = count > 0
      ? "'" + (c.name || "") + tr("' — contacts se remove karein? Un ke ") + count + tr(" records sirf aapki history se hat jayenge — doosre dost ko koi fark nahi parega. Ye wapas nahi hoga.")
      : "'" + (c.name || "") + tr("' ko contacts se remove karein?");
    askDoubleConfirm(tr("Dost remove karein?"), text, tr("Remove karein"), function () {
      if (guestMode) {
        var guestDelIds = txns.filter(function (t) { return t.payer_id === id || t.receiver_id === id; }).map(function (t) { return t.id; }); // v232
        // v24: guest contact — sirf local: us ke saare records + contact
        // delete, koi server call, koi outbox nahi. Settled history pehle
        // hi upar rok di gayi hai (hasLocked check).
        txns = txns.filter(function (t) { return !(t.payer_id === id || t.receiver_id === id); });
        myContacts = myContacts.filter(function (x) { return x.id !== c.id; });
        saveGuestStore();
        guestDelIds.forEach(function (tid) { unlinkPersonalFromTxn(tid); }); // v232
        renderAll(); // v86: poora render — khata list + detail bhi taaza (stale rows na rahein)
        setPeopleMsg(tr("Contact remove ho gaya."), true);
        return;
      }
      var deleteRowOffline = function () {
        // Pending contact insert hai to use hata dein (delete op nahi chahiye).
        if (!removePendingInsert("khata_contacts", c.id)) {
          queueOp({ key: newUuid(), op: "delete", table: "khata_contacts", id: c.id, ts: Date.now() });
        }
        myContacts = myContacts.filter(function (x) { return x.id !== c.id; });
        saveCache();
        renderSummary();
        refreshPeopleUI();
        setPeopleMsg(tr("Dost ka naam remove ho gaya. Internet aate hi update ho jayega."), true);
      };
      var deleteTxnsOffline = function () {
        // v24.11: mere + is dost ke saare visible records (banane wala koi bhi ho) — sirf mere liye hide, delete nahi. Locked wale pehle hi rok diye gaye.
        var mine = visibleTxns().filter(function (t) { return (t.payer_id === id || t.receiver_id === id) && (t.payer_id === myId() || t.receiver_id === myId()); });
        mine.forEach(function (t) { offlineTxnHide(t.id); unlinkPersonalFromTxn(t.id); }); // v232
      };
      var deleteRow = function () {
        sb("khata_contacts?id=eq." + encodeURIComponent(c.id), { method: "DELETE" })
          .then(function (res) {
            if (!res.ok) {
              if (isTransientResponse(res)) { deleteTxnsOffline(); deleteRowOffline(); return; }
              crudFail(tr("Contact delete nahi hua."), serverReason(res)); return;
            }
            myContacts = myContacts.filter(function (x) { return x.id !== c.id; });
            saveCache(); renderSummary(); refreshPeopleUI();
            setPeopleMsg(tr("Contact remove ho gaya."), true); confirmRecordSaved(tr("Contact delete ho gaya!"), c.name || "");
          }).catch(function () {
            deleteTxnsOffline();
            deleteRowOffline();
          });
      };
      if (count === 0) { deleteRow(); return; }
      // v24.11: records DELETE nahi — har aik ko mere liye hide karein (khata_txn_hidden), phir contact row delete karein.
      var hideIds = visibleTxns().filter(function (t) { return (t.payer_id === id || t.receiver_id === id) && (t.payer_id === myId() || t.receiver_id === myId()); }).map(function (t) { return t.id; });
      Promise.all(hideIds.map(function (tid) {
        return sb("khata_txn_hidden", { method: "POST", prefer: "return=minimal", body: { txn_id: tid, user_id: myId() } })
          .then(function (r) { return (r.ok || r.status === 409) ? tid : null; })
          .catch(function () { return null; });
      })).then(function (done) {
        var failed = hideIds.filter(function (tid) { return done.indexOf(tid) === -1; });
        failed.forEach(function (tid) { offlineTxnHide(tid); });
        hideIds.forEach(function (tid) { if (done.indexOf(tid) !== -1) hiddenTxnIds[tid] = true; });
        saveCache();
        renderAll();
        hideIds.forEach(function (tid) { unlinkPersonalFromTxn(tid); }); // v232
        deleteRow();
      }).catch(function () {
        deleteTxnsOffline();
        deleteRowOffline();
      });
    });
  }
  function pickContact() {
    if (!navigator.contacts || !navigator.contacts.select) return;
    navigator.contacts.select(["name", "tel"], { multiple: false })
      .then(function (list) {
        if (!list || !list.length) return;
        var c = list[0];
        if (c.name && c.name.length) $("newContactName").value = c.name[0] || "";
        if (c.tel && c.tel.length) $("newContactPhone").value = c.tel[0] || "";
      }).catch(function () {});
  }

  /* ---------- push notifications (even when the app is closed) ---------- */
  var pushSupported = ("Notification" in window) && ("serviceWorker" in navigator) && ("PushManager" in window);
  var pushState = "unknown";
  // v187: native Android APK bridge — the APK bundles the web app in a
  // WebView (no Notification/PushManager/service-worker push there), but
  // native FCM works through EasyKhataNative. All guarded: absent on web.
  function nativeBridge() {
    try {
      var b = window.EasyKhataNative;
      return (b && typeof b.isFcmReady === "function") ? b : null;
    } catch (e) { return null; }
  }
  function nativeFcmReady() {
    try {
      var b = nativeBridge();
      return !!(b && b.isFcmReady());
    } catch (e) { return false; }
  }
  function nativeFcmToken() {
    try {
      var b = nativeBridge();
      if (!b || typeof b.getFcmToken !== "function") return "";
      var t = b.getFcmToken();
      return (typeof t === "string") ? t : "";
    } catch (e) { return ""; }
  }
  function pushVapidKey() { return (window.EASY_KHATA_CONFIG && window.EASY_KHATA_CONFIG.VAPID_PUBLIC_KEY) || ""; }
  function urlBase64ToUint8Array(base64) {
    var padding = "=".repeat((4 - base64.length % 4) % 4);
    var b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
    var raw = window.atob(b64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  // v24.5: per-USER subscription rows — on_conflict ab (endpoint, user_id)
  // hai, sirf endpoint nahi. Wajah (live sabit, Awais case): endpoint/token
  // DEVICE se bandha hota hai, account se nahi — ek hi phone par Asad ki
  // row pehle se hoti hai, to Awais ka upsert usi row ko UPDATE karne lagta
  // tha aur RLS (USING: user_id = auth.uid()) 403 deta tha. Composite
  // unique index (endpoint, user_id) ke saath har account ki apni row banti
  // hai. + res.ok check: pehle sb() ka resolve (403 par bhi) seedha "on"
  // kar deta tha — VAPID path par jhootha "On ✓" (FCM path par ye check
  // pehle se tha).
  function savePushSub(sub) {
    var k = sub.toJSON();
    return sb("khata_push_subs?on_conflict=endpoint,user_id", {
      method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
      body: { user_id: myId(), endpoint: sub.endpoint, p256dh: k.keys.p256dh, auth: k.keys.auth }
    }).then(function (res) {
      if (!res.ok) { var e = new Error("save failed: " + res.status); e.status = res.status; throw e; }
    });
  }
  // v22: Account mein "Notifications On karein" button wapas — user khud
  // on kar sakta hai (user gesture se Chrome permission prompt dikhata hai;
  // app open par bina gesture ke prompt aksar chhup jata hai — yahi asal
  // masla tha). Label pushState ke mutabiq badalta hai.
  function updatePushToggleLabel() {
    var el = $("acctPushLabel");
    if (!el) return;
    if (!pushSupported) {
      // v187: APK mein browser push nahi, native FCM hai — bridge se pata
      // chalta hai. "On" sirf tab jab save confirm ho (pushState); warna
      // neutral "available" — kabhi jhootha "On ✓" nahi.
      if (nativeFcmReady()) {
        if (pushState === "on") el.textContent = tr("Notifications: On ✓");
        else el.textContent = tr("Notifications: Android app mein available");
        return;
      }
      el.textContent = tr("Notifications: Is browser mein nahi"); return;
    }
    if (pushState === "on") el.textContent = tr("Notifications: On ✓");
    else if (pushState === "denied") el.textContent = tr("Notifications: Blocked — browser settings se on karein");
    else el.textContent = tr("Notifications On karein");
  }
  function setPushMsg(text, ok) {
    var el = $("pushMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  // serviceWorker.ready kabhi resolve na ho (SW register fail) to push flow
  // hang na ho — timeout ke baad null milta hai.
  function swReady(timeoutMs) {
    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise(function (resolve) { setTimeout(function () { resolve(null); }, timeoutMs || 4000); })
    ]);
  }
  // v23: Firebase Cloud Messaging (FCM) — closed-app popup ke liye.
  // Config config.js mein hai (public-by-design). Jab tak config ya SDK na
  // ho, ye branch bilkul inert hai aur VAPID path chalta hai.
  function fcmConfig() {
    var f = cfg.FIREBASE;
    if (!f || !f.apiKey || !f.projectId || !f.messagingSenderId || !f.appId) return null;
    return f;
  }
  function fcmSupported() {
    return !!(fcmConfig() && cfg.FCM_VAPID_KEY && window.firebase && window.firebase.messaging &&
      typeof window.firebase.messaging.isSupported === "function" && window.firebase.messaging.isSupported());
  }
  var fcmMsg = null;
  function fcmMessaging() {
    if (fcmMsg) return fcmMsg;
    var app = (window.firebase.apps && window.firebase.apps.length)
      ? window.firebase.app()
      : window.firebase.initializeApp(fcmConfig());
    fcmMsg = window.firebase.messaging(app);
    return fcmMsg;
  }
  var fcmReg = null;
  function fcmServiceWorker() {
    if (fcmReg) return Promise.resolve(fcmReg);
    return navigator.serviceWorker.register("firebase-messaging-sw.js", { scope: "/firebase-cloud-messaging-push-scope" })
      .then(function (reg) { fcmReg = reg; return reg; });
  }
  // v24.5: per-USER rows — on_conflict ab (fcm_token, user_id) hai (wajah
  // upar savePushSub wali: FCM token bhi device se bandha hota hai).
  // Error mein ab HTTP status bhi hota hai taake 401/403 (permission) ko
  // network failure se alag dikhaya ja sake.
  function saveFcmToken(token) {
    return sb("khata_push_subs?on_conflict=fcm_token,user_id", {
      method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
      body: { user_id: myId(), fcm_token: token }
    }).then(function (res) {
      if (!res.ok) { var e = new Error("save failed: " + res.status); e.status = res.status; throw e; }
    });
  }
  // v187: native Android APK bridge — APK apna FCM token web app ke apne
  // saver se save karta hai (session refresh ke saath; web par no-op).
  // v2.1 report ka one-liner, thin wrapper ke saath: save confirm hote hi
  // menu label bhi "On ✓" ho jata hai (native sync boot ke baad bhi aata
  // hai, is liye label yahin update hota hai).
  window.EASY_KHATA_SAVE_FCM_TOKEN = function (token) {
    return saveFcmToken(token).then(function () {
      pushState = "on"; updatePushToggleLabel();
    });
  };
  // FCM token ki maujoodgi check (self-heal: token milte hi DB mein save).
  // v23.1: "on" sirf tab jab DB save CONFIRM ho — pehle token milte hi
  // "on" set ho jata tha aur save error chhup jata tha, is liye UI jhootha
  // "On ✓" dikhata tha jab ke DB mein zero rows thi (Awais case).
  function fcmTokenState() {
    var messaging;
    try { messaging = fcmMessaging(); } catch (e) { return Promise.resolve("off"); }
    return fcmServiceWorker().then(function (reg) {
      return messaging.getToken({ vapidKey: cfg.FCM_VAPID_KEY, serviceWorkerRegistration: reg });
    }).then(function (token) {
      if (!token) return "off";
      return saveFcmToken(token).then(function () {
        pushState = "on"; updatePushToggleLabel();
        // v224: FCM on ho gaya to is device ki purani VAPID row hatao,
        // warna aik record par do channel se do popup aate thay (cleanup
        // pehle sirf enablePushFcm mein tha, boot wale is raste mein nahi).
        try {
          swReady(4000).then(function (reg) {
            if (!reg) return null;
            return reg.pushManager.getSubscription();
          }).then(function (sub) {
            if (!sub || !sub.endpoint) return;
            var ep = sub.endpoint;
            return sub.unsubscribe().catch(function () {}).then(function () {
              return sb("khata_push_subs?endpoint=eq." + encodeURIComponent(ep) + "&user_id=eq." + encodeURIComponent(myId()), { method: "DELETE" }).catch(function () {});
            });
          }).catch(function () {});
        } catch (e) {}
        return "on";
      }, function () {
        pushState = "off"; updatePushToggleLabel();
        return "off";
      });
    }).catch(function () { return "off"; });
  }
  // v133: FCM fail ho to VAPID rasta try karo (plain pushManager.subscribe —
  // Firebase ki zaroorat nahi). Yasir case: getToken us ke phone par fail
  // hota hai, lekin VAPID subscribe usi device par chal sakta hai. VAPID
  // bhi fail ho to FCM ki ASAL wajah (detail ke saath) dikhao — generic
  // "internet check" message kabhi nahi.
  function fcmFallback(fcmReason, fcmDetail) {
    return enablePushVapid().then(function (r) {
      if (r.ok) return { ok: true };
      if (fcmReason === "fcm-token-failed") {
        var d = fcmDetail || "";
        if (r.detail) d = d ? d + " | VAPID: " + r.detail : "VAPID: " + r.detail;
        else if (r.reason) d = d ? d + " | VAPID: " + r.reason : "VAPID: " + r.reason;
        return { ok: false, reason: "fcm-token-failed", detail: d || null };
      }
      return { ok: false, reason: fcmReason };
    });
  }
  function enablePushFcm() {
    var p = (window.Notification && Notification.permission === "granted")
      ? Promise.resolve("granted")
      : Notification.requestPermission();
    return p.then(function (perm) {
      if (perm !== "granted") {
        if (perm === "denied") { pushState = "denied"; updatePushToggleLabel(); }
        return { ok: false, reason: perm === "denied" ? "permission-denied" : "permission-default" };
      }
      var messaging;
      try { messaging = fcmMessaging(); } catch (e) {
        return { ok: false, reason: "fcm-init-failed", detail: String((e && e.message) || e) };
      }
      return fcmServiceWorker().then(function (reg) {
        return messaging.getToken({ vapidKey: cfg.FCM_VAPID_KEY, serviceWorkerRegistration: reg });
      }).then(function (token) {
        if (!token) return fcmFallback("fcm-token-failed", null);
        return saveFcmToken(token).then(function () {
          pushState = "on"; updatePushToggleLabel();
          // v131 M5: is device ki purani VAPID row hatao (doosra channel) taake
          // aik hi record par do popup na aayen. Cleanup fail ho to bhi On hi rahe.
          try {
            swReady(4000).then(function (reg) {
              if (!reg) return null;
              return reg.pushManager.getSubscription();
            }).then(function (sub) {
              if (!sub || !sub.endpoint) return;
              var ep = sub.endpoint;
              return sub.unsubscribe().catch(function () {}).then(function () {
                return sb("khata_push_subs?endpoint=eq." + encodeURIComponent(ep) + "&user_id=eq." + encodeURIComponent(myId()), { method: "DELETE" }).catch(function () {});
              });
            }).catch(function () {});
          } catch (e) {}
          return { ok: true };
        }, function (e) { return fcmFallback(saveReason(e), null); });
      }).catch(function (e) {
        return fcmFallback("fcm-token-failed", String((e && e.message) || e));
      });
    }).catch(function () { return { ok: false, reason: "permission-default" }; });
  }
  // v24.5: save fail ki ASAL wajah — fetch throw (network, status nahi) vs
  // HTTP 401/403 (permission). 403 ka matlab "internet nahi" NAHI hota —
  // yehi ghalat message Awais ke case mein dikh raha tha.
  function saveReason(e) {
    if (e && (e.status === 401 || e.status === 403)) return "save-denied";
    return "save-failed";
  }
  // Har failure ki ASAL wajah — v22 ka generic "dobara khol kar try karein"
  // chhupa deta tha ke kaunsa step fail hua (user ko 23:11 PKT wahi mila tha).
  function pushReasonText(reason, detail) {
    if (reason === "unsupported") return tr("Is browser mein notifications available nahi hain. Chrome mein app khol kar try karein.");
    if (reason === "permission-denied") return tr("Notifications block hain — Chrome ki site settings mein ja kar Easy Khata ke liye Notifications allow karein.");
    if (reason === "permission-default") return tr("Chrome ne permission ka popup nahi dikhaya — aap ne pehle kai dafa mana kiya hoga, is liye Chrome ne prompt band kar diya hai. Chrome ke address bar mein lock 🔒 icon par tap karein → Site settings → Notifications → Allow karein, phir dobara try karein.");
    if (reason === "sw-not-ready") return tr("Service worker ready nahi hua — app band kar ke dobara kholein, phir try karein.");
    if (reason === "subscribe-failed") {
      var d = detail || "";
      // v191: "push service error" ka matlab browser Google push service se
      // rabta nahi kar saka (purani tooti subscription, Play Services, ya
      // in-app browser) — app pehle hi unsubscribe + dobara try kar chuka hai.
      if (/push service error/i.test(d)) return tr("Push service se rabta nahi ho raha (Google push service) — purani subscription saaf karke dobara try kiya, phir bhi nahi bani. Chrome mein kholein (WhatsApp/Facebook ke andar wale browser se nahi), phone restart karein aur Google Play Services update check karein, phir dobara try karein.");
      return tr("Subscription nahi bani") + (detail ? " (" + detail + ")" : "") + tr(" — Chrome mein kholein (WhatsApp/Facebook ke andar wale browser se nahi), internet check karein, phir try karein.");
    }
    if (reason === "fcm-init-failed") return tr("Firebase start nahi hua") + (detail ? " (" + detail + ")" : "") + tr(" — app refresh kar ke dobara try karein.");
    if (reason === "fcm-token-failed") return tr("FCM token nahi mila") + (detail ? " (" + detail + ")" : "") + tr(" — internet check karein aur app refresh kar ke dobara try karein.");
    if (reason === "save-failed") return tr("Internet se rabta nahi ho raha. Dobara try karein.");
    if (reason === "save-denied") return tr("Notifications on nahi ho sakin. App dobara khol kar try karein.");
    return tr("Notifications on nahi hui — dobara try karein.");
  }
  // v187: APK native push state — bridge se token lo, web saver se save
  // karo (idempotent upsert). Token na ho (abhi fetch ho raha ho) to
  // "off" — label neutral "available" dikhata hai; token aate hi native
  // sync (EASY_KHATA_SAVE_FCM_TOKEN wrapper) pushState "on" kar deta hai.
  function nativePushState() {
    var token = nativeFcmToken();
    if (!token) { pushState = "off"; updatePushToggleLabel(); return Promise.resolve(pushState); }
    return saveFcmToken(token).then(function () {
      pushState = "on"; updatePushToggleLabel(); return pushState;
    }, function () {
      pushState = "off"; updatePushToggleLabel(); return pushState;
    });
  }
  function refreshPushState() {
    if (!pushSupported) {
      // v187: APK — native FCM token hi source of truth hai. Token ho to
      // dobara save karo (idempotent upsert) taake "on" ka matlab DB row
      // maujood ho — web FCM wala hi standard.
      if (nativeFcmReady()) return nativePushState();
      pushState = "unsupported"; updatePushToggleLabel(); return Promise.resolve(pushState);
    }
    if (window.Notification && Notification.permission === "denied") {
      pushState = "denied"; updatePushToggleLabel(); return Promise.resolve(pushState);
    }
    // FCM configured + permission granted: FCM token hi source of truth hai.
    if (fcmSupported() && window.Notification && Notification.permission === "granted") {
      return fcmTokenState().then(function (st) {
        if (st === "on") return pushState;
        // FCM token nahi mila — VAPID subscription bhi check kar lein.
        return vapidPushState();
      });
    }
    return vapidPushState();
  }
  function vapidPushState() {
    return swReady(4000).then(function (reg) {
      if (!reg) return null;
      return reg.pushManager.getSubscription();
    }).then(function (sub) {
      if (!sub) { pushState = "off"; updatePushToggleLabel(); return pushState; }
      // v23.1: "on" sirf tab jab DB save CONFIRM ho — pehle subscription
      // milte hi "on" set ho jata tha aur save error chhup jata tha (FCM
      // wala hi bug). Save fail ho to "off" taake user dobara try kar sake.
      return savePushSub(sub).then(function () {
        pushState = "on"; updatePushToggleLabel();
        return pushState;
      }, function () {
        pushState = "off"; updatePushToggleLabel();
        return pushState;
      });
    }).catch(function () { return pushState; });
  }
  // v190: boot par notification permission KABHI nahi poochte — Chrome ka
  // popup khulte hi aata tha, aur dismiss karne par permission "default"
  // rehti hai, is liye har dafa app kholne par popup wapas aata tha.
  // Permission sirf Settings mein Notifications toggle dabane par mangte hain
  // (enablePushFromButton → enablePush — user ka apna action). Boot-time
  // poochne wala maybeAskPushPermission hata diya (dead code na chhodein).
  // v23: enablePush ab {ok, reason, detail} batata hai — kaunsa step fail
  // hua, ye chhupaya nahi jata. FCM configured ho to FCM path, warna VAPID.
  // v133: VAPID enable flow — FCM se alag rasta (plain pushManager.subscribe,
  // Firebase ki zaroorat nahi). enablePush ka VAPID branch aur enablePushFcm
  // ka fallback (fcmFallback) dono isi ko use karte hain.
  // v191: aik dafa subscribe + save. Kamyabi par sub bhi wapas (purani
  // endpoint row saaf karne ke liye).
  function vapidSubscribeOnce(reg) {
    return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(pushVapidKey()) }).then(function (sub) {
      if (!sub) return { ok: false, reason: "subscribe-failed" };
      return savePushSub(sub).then(function () {
        pushState = "on"; updatePushToggleLabel();
        return { ok: true, sub: sub };
      }, function (e) { return { ok: false, reason: saveReason(e) }; });
    }, function (e) { return { ok: false, reason: "subscribe-failed", detail: String((e && e.message) || e) }; });
  }
  function enablePushVapid() {
    var p = (window.Notification && Notification.permission === "granted")
      ? Promise.resolve("granted")
      : Notification.requestPermission();
    return p.then(function (perm) {
      if (perm !== "granted") {
        if (perm === "denied") { pushState = "denied"; updatePushToggleLabel(); }
        return { ok: false, reason: perm === "denied" ? "permission-denied" : "permission-default" };
      }
      return swReady(5000).then(function (reg) {
        if (!reg) return { ok: false, reason: "sw-not-ready" };
        return vapidSubscribeOnce(reg).then(function (r) {
          if (r.ok || r.reason !== "subscribe-failed") return r;
          // v191: purani (tooti hui) subscription subscribe() ko fail karwati
          // hai ("Registration failed - push service error") — pehle usay
          // unsubscribe karo, phir aik dafa fresh subscribe karo.
          return reg.pushManager.getSubscription().then(function (old) {
            if (!old) return r;
            var oldEp = old.endpoint;
            return old.unsubscribe().catch(function () {}).then(function () {
              return vapidSubscribeOnce(reg).then(function (r2) {
                if (r2.ok && r2.sub && oldEp && r2.sub.endpoint !== oldEp) {
                  sb("khata_push_subs?endpoint=eq." + encodeURIComponent(oldEp) + "&user_id=eq." + encodeURIComponent(myId()), { method: "DELETE" }).catch(function () {});
                }
                return r2;
              });
            });
          }).catch(function () { return r; });
        });
      });
    }).catch(function () {
      return { ok: false, reason: "permission-default" };
    });
  }
  // v187: APK native enable — bridge se fresh token mangwao, phir web
  // saver se save karo. Token aane mein waqt lag sakta hai (Firebase
  // getToken async hai), is liye poll karo; timeout par asal wajah.
  function enablePushNative(timeoutMs) {
    var bridge = nativeBridge();
    if (!bridge) return Promise.resolve({ ok: false, reason: "unsupported" });
    try { bridge.requestFcmToken(); } catch (e) {}
    var deadline = Date.now() + (timeoutMs || 8000);
    return new Promise(function (resolve) {
      (function wait() {
        var token = nativeFcmToken();
        if (token) {
          saveFcmToken(token).then(function () {
            pushState = "on"; updatePushToggleLabel();
            resolve({ ok: true });
          }, function (e) { resolve({ ok: false, reason: saveReason(e) }); });
          return;
        }
        if (Date.now() >= deadline) {
          resolve({ ok: false, reason: "fcm-token-failed", detail: "native" });
          return;
        }
        setTimeout(wait, 500);
      })();
    });
  }
  function enablePush() {
    if (nativeFcmReady()) return enablePushNative();
    if (!pushSupported) return Promise.resolve({ ok: false, reason: "unsupported" });
    if (fcmSupported()) return enablePushFcm();
    return enablePushVapid();
  }
  // v22: Account menu ka "Notifications On karein" button — user gesture se
  // chalti hai, is liye Chrome prompt dikhata hai. v23: asal wajah dikhata hai.
  // v23.1: "on" par early return HATA DIYA — button dabane se enablePush()
  // HAMESHA dobara chalta hai (token/sub dobara save hota hai). Pehle ye
  // shortcut save fail ko hamesha chhupa deta tha (Awais case: UI "On ✓",
  // DB mein zero rows). "pehle se on hain" sirf tab jab save pehle se
  // confirm ho (pushState "on" = save confirm, fcmTokenState/vapidPushState
  // ke baad) — aur phir bhi dobara save karke confirm kiya jata hai.
  // v133: "default on" — permission granted hai lekin koi subscription save
  // nahi (Yasir case: getToken pehle fail hua tha) to app khud enable karne
  // ki koshish kare (FCM → VAPID fallback). Prompt nahi chahiye (permission
  // pehle se granted hai), is liye gesture ka intezar nahi. Har app open par
  // dobara koshish hoti hai; pehle tap par bhi aik retry. No setTimeout
  // retry chain (timer pollution + battery) — retry sirf app open aur pehle
  // tap par. Guest mode mein kabhi nahi (push wahan band hai).
  var pushAutoTries = 0;
  var pushAutoBusy = false;
  var pushNativeRetryArmed = false;
  // v200: default-ON — notifications khud on honi chahiye, user ko
  // settings mein dhoondna na pare. allowPrompt=true sirf user gesture
  // (pehla tap) se aata hai — boot par bina gesture prompt nahi (Chrome
  // bina gesture prompt chhupa deta hai). "denied" par kabhi prompt nahi
  // (woh sirf browser settings se on hoga).
  function autoEnablePush(allowPrompt) {
    if (guestMode) return;
    // v200: APK — Firebase abhi init ho raha ho to aik dafa 5s baad dobara
    // dekho (native token tab tak aa jata hai); baar baar timer nahi.
    if (!nativeFcmReady() && window.EasyKhataNative && !pushNativeRetryArmed) {
      pushNativeRetryArmed = true;
      setTimeout(function () { autoEnablePush(allowPrompt); }, 5000);
    }
    // v187: APK — browser permission ka intezar nahi; native token se
    // seedha enable karo.
    if (!nativeFcmReady()) {
      if (!pushSupported) return;
      if (!window.Notification) return;
      if (Notification.permission === "denied") return;
      if (Notification.permission !== "granted" && !allowPrompt) return;
    }
    if (pushState === "on" || pushState === "denied" || pushState === "unsupported") return;
    if (pushAutoBusy || pushAutoTries >= 2) return;
    pushAutoTries++;
    pushAutoBusy = true;
    enablePush().then(function () { pushAutoBusy = false; }, function () { pushAutoBusy = false; });
  }
  var pushGestureHookDone = false;
  function armPushGestureRetry() {
    if (pushGestureHookDone) return;
    pushGestureHookDone = true;
    document.addEventListener("click", function onFirstPushGesture() {
      document.removeEventListener("click", onFirstPushGesture);
      autoEnablePush(true);
    });
  }
  function enablePushFromButton() {
    if (!pushSupported && !nativeFcmReady()) { setPushMsg(pushReasonText("unsupported"), false); return; }
    if (window.Notification && Notification.permission === "denied") {
      setPushMsg(pushReasonText("permission-denied"), false);
      return;
    }
    var wasOn = (pushState === "on");
    setPushMsg(tr("Notifications on ho rahi hain…"), true);
    enablePush().then(function (r) {
      if (r.ok) {
        if (wasOn) setPushMsg(tr("Notifications pehle se on hain ✓"), true);
        else setPushMsg(tr("Notifications on ho gayi! ✓ Ab jab koi record save karega to popup aayega — app band ho to bhi."), true);
      } else {
        // v191: fail = On nahi — jhootha "On ✓" label na rahe. "denied"
        // apni state rakhta hai, baaki sab "off" (dobara "On karein" dikhe).
        if (r.reason === "permission-denied") pushState = "denied";
        else pushState = "off";
        updatePushToggleLabel();
        setPushMsg(pushReasonText(r.reason, r.detail), false);
      }
    });
  }
  // v200: /api/notify ka ABSOLUTE URL — APK file:// origin par relative
  // "/api/notify" file:///api/notify ban jata hai aur fetch fail ho jata
  // hai (is liye APK se record-save push kabhi nahi gaya; v199 ki ghanti
  // bhi APK par isi liye fail hoti thi). APP_URL live site hai — web par
  // bhi same origin, is liye hamesha absolute istemal karo.
  function notifyApiUrl() { return APP_URL + "/api/notify"; }
  function triggerPush(recipientId, title, text, txnId, kind) {
    // Fire-and-forget: the server function sends the push to the recipient.
    // v200: kind bhi bhejo — server ab in-app khata_notifications row bhi
    // khud insert karta hai (service-role key; client-side insert RLS
    // rokta hai). The save flow never waits on this.
    if (!recipientId || recipientId === myId() || !session || !session.access_token) return;
    var real = false;
    profiles.forEach(function (p) { if (p.id === recipientId) real = true; });
    if (!real) return; // a manual contact has no account
    // v223: keepalive — record save karke foran app band karne par browser
    // ye fetch abort kar deta tha, is liye server ko kabhi pata hi nahi
    // chalta tha aur doosre user ko band-app notification nahi aata tha.
    // keepalive fetch ko page band honay ke baad bhi mukammal karta hai.
    // Aik retry bhi (network jhatka ho to) — server dedupe karta hai.
    var notifyBody = JSON.stringify({ recipientId: recipientId, title: title, body: text, txnId: txnId || null, kind: kind || "record" });
    var notifyToken = session.access_token;
    var sendNotify = function (triesLeft) {
      fetch(notifyApiUrl(), {
        method: "POST", keepalive: true,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + notifyToken },
        body: notifyBody
      }).then(function (r) {
        if (!r.ok && r.status >= 500 && triesLeft > 0) setTimeout(function () { sendNotify(triesLeft - 1); }, 3000);
      }).catch(function () {
        if (triesLeft > 0) setTimeout(function () { sendNotify(triesLeft - 1); }, 3000);
      });
    };
    sendNotify(1);
  }

  /* ---------- admin panel ---------- */
  function setAdminMsg(text, ok) {
    var el = $("adminMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  // v134: adminMsg panel ke top par hai — phone par member list se Save
  // dabane par message screen se bahar rehta tha, is liye user ko lagta tha
  // Save ne kuch kiya hi nahi. Message dikhane ke liye us tak scroll karo.
  function scrollAdminMsgIntoView() {
    var el = $("adminMsg");
    if (el && el.scrollIntoView) el.scrollIntoView();
  }
  function adminDateKey(value) { return String(value || "").slice(0, 10); }
  function adminChartBars(items, formatter, showValues) {
    if (!items.length) return tr('<p class="empty">Abhi chart ke liye data nahi.</p>');
    var max = Math.max.apply(Math, items.map(function (x) { return Number(x.value) || 0; }).concat([1]));
    return '<div class="admin-bars">' + items.map(function (x) {
      var value = Number(x.value) || 0;
      var height = Math.max(4, Math.round(value / max * 100));
      var fullLabel = x.title || x.label || "";
      var shortLabel = x.shortLabel || x.label || "";
      return '<div class="admin-bar-col"><div class="admin-bar-value">' + (showValues ? esc(formatter(value)) : '') + '</div><div class="admin-bar-track"><span style="height:' + height + '%"></span></div><div class="admin-bar-label" title="' + esc(fullLabel) + '"><span class="admin-bar-label-full">' + esc(x.label) + '</span><span class="admin-bar-label-short">' + esc(shortLabel) + '</span></div></div>';
    }).join('') + '</div>';
  }
  // v200: KPI card se aane wala Recent-list filter — latest (default) /
  // amount (volume: sab se barri raqam pehle) / today (aaj ki transactions).
  var adminRecentMode = "latest";
  // v201: Recent list bhi users list jaisi Show-more pagination (20 aik dafa)
  // — KPI card se aane par poori exact list milti hai, 7-row cap khatam.
  var adminRecentShown = 20;
  // v201: KPI card tap — seedha EXACT records par (card ne jo gina wahi):
  // users → User management list (saare users); records → poori records list
  // (latest first); volume → poori list amount ke hisab se; today → aaj ki
  // transactions, aur agar sirf EIK record ho to seedha us record par.
  function scrollAdminPanel(panel) {
    if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function flashAdminPanel(panel) {
    if (!panel || !panel.classList) return;
    panel.classList.remove("admin-flash");
    void panel.offsetWidth;
    panel.classList.add("admin-flash");
    setTimeout(function () { panel.classList.remove("admin-flash"); }, 1800);
  }
  function flashDetailTxn(txnId) {
    var row = document.querySelector ? document.querySelector('[data-txn-id="' + txnId + '"]') : null;
    if (!row) return;
    if (row.scrollIntoView) row.scrollIntoView({ behavior: "smooth", block: "center" });
    row.classList.remove("txn-flash");
    void row.offsetWidth;
    row.classList.add("txn-flash");
    setTimeout(function () { row.classList.remove("txn-flash"); }, 2000);
  }
  function adminOpenSingleTxn(t) {
    // v201: aaj ka waahid record — seedha us record par: payer/receiver mein
    // se jo "dost" hai us ka ledger detail page kholo aur us row ko flash karo.
    var me = myId();
    var otherId = t.payer_id === me ? t.receiver_id : t.payer_id;
    if (otherId && findPerson(otherId)) {
      openPersonDetail(otherId);
      setTimeout(function () { flashDetailTxn(t.id); }, 60);
      return true;
    }
    // dost na mile to aaj ki list dikhao (khaali nahi — record yaheen hai).
    adminRecentMode = "today"; adminRecentShown = 20;
    renderAdminDashboard();
    flashAdminPanel($("adminRecentPanel"));
    scrollAdminPanel($("adminRecentPanel"));
    return false;
  }
  function adminKpiGo(key) {
    if (key === "today") {
      var todayKey = todayLocal();
      var todays = (txns || []).filter(function (t) { return adminDateKey(t.txn_date) === todayKey; });
      if (todays.length === 1) { adminOpenSingleTxn(todays[0]); return; }
      adminRecentMode = "today"; adminRecentShown = 20;
      renderAdminDashboard();
      flashAdminPanel($("adminRecentPanel"));
      scrollAdminPanel($("adminRecentPanel"));
      return;
    }
    adminRecentMode = key === "volume" ? "amount" : "latest";
    adminRecentShown = 20;
    if (key === "users") adminUserShown = 20;
    renderAdminDashboard();
    var target = key === "users" ? $("adminUserList") : $("adminRecentActivity");
    var panel = target && target.closest ? target.closest("article") : null;
    if (panel) { scrollAdminPanel(panel); flashAdminPanel(panel); }
    if (key === "users") { var s = $("adminUserSearch"); if (s) s.focus({ preventScroll: true }); }
    else { var rp = $("adminRecentPanel"); if (rp) rp.focus({ preventScroll: true }); }
  }
  function renderAdminDashboard() {
    var users = adminUsers || [], rows = txns || [];
    var blocked = users.filter(function (u) { return !!u.blocked; }).length;
    var active = users.length - blocked;
    var totalAmountMinor = rows.reduce(function (sum, t) { return sum + moneyToMinor(t.amount); }, 0);
    var totalAmount = moneyFromMinor(totalAmountMinor);
    var today = todayLocal();
    var todayCount = rows.filter(function (t) { return adminDateKey(t.txn_date) === today; }).length;
    var kpis = [
      {key:"users",label:"Total users",value:users.length,meta:active+" active · "+blocked+" blocked",icon:"♙",tone:"blue"},
      {key:"records",label:"Ledger records",value:rows.length,meta:"Latest records loaded",icon:"▤",tone:"violet"},
      {key:"volume",label:"Recorded volume",value:fmtRs(totalAmount),meta:"Across loaded records",icon:"↗",tone:"green"},
      {key:"today",label:"Today’s activity",value:todayCount,meta:"Transactions dated today",icon:"◷",tone:"amber"}
    ];
    $("adminKpis").innerHTML = kpis.map(function (k) {
      return '<article class="admin-kpi" role="button" tabindex="0" data-admin-kpi="'+k.key+'" aria-label="'+esc(k.label+tr(" — kholein"))+'"><div class="admin-kpi-top"><span>'+esc(k.label)+'</span><span class="admin-kpi-top-right"><i class="admin-kpi-icon '+k.tone+'">'+k.icon+'</i><span class="admin-kpi-go" aria-hidden="true">›</span></span></div><strong>'+esc(k.value)+'</strong><small>'+esc(k.meta)+'</small></article>';
    }).join('');
    var dayItems=[];
    for(var d=13;d>=0;d--){
      var date=new Date(); date.setDate(date.getDate()-d);
      var key=date.getFullYear()+"-"+pad(date.getMonth()+1)+"-"+pad(date.getDate());
      var count=rows.filter(function(t){return adminDateKey(t.txn_date)===key;}).length;
      var dayMonth = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][date.getMonth()];
      dayItems.push({label:pad(date.getDate())+" "+dayMonth,shortLabel:String(date.getDate()),title:pad(date.getDate())+" "+dayMonth+" "+date.getFullYear(),value:count});
    }
    $("adminDailyChart").innerHTML=adminChartBars(dayItems,function(v){return String(v);},true);
    var monthItems=[];
    for(var m=5;m>=0;m--){
      var md=new Date(); md.setDate(1); md.setMonth(md.getMonth()-m);
      var mk=md.getFullYear()+"-"+pad(md.getMonth()+1);
      var amountMinor=rows.filter(function(t){return adminDateKey(t.txn_date).slice(0,7)===mk;}).reduce(function(s,t){return s+moneyToMinor(t.amount);},0);
      var amount=moneyFromMinor(amountMinor);
      monthItems.push({label:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][md.getMonth()],value:amount});
    }
    $("adminMonthlyChart").innerHTML=adminChartBars(monthItems,function(v){return v>=100000?(v/1000).toFixed(0)+"k":v.toLocaleString("en-US");},true);
    // v200: KPI card se aane wala filter — latest (default) / amount (volume)
    // / today (aaj ki transactions). "All" wapas ke liye clear button.
    // v201: 7-row cap khatam — poori filtered list, 20 aik dafa (Show more),
    // subtitle mein EXACT count taake pata chale ye poori list hai.
    var recentAll=rows.slice().sort(function(x,y){return String(y.created_at||y.txn_date).localeCompare(String(x.created_at||x.txn_date));});
    var recentFull;
    if (adminRecentMode === "amount") recentFull = rows.slice().sort(function (x, y) { return moneyToMinor(y.amount) - moneyToMinor(x.amount); });
    else if (adminRecentMode === "today") recentFull = recentAll.filter(function (t) { return adminDateKey(t.txn_date) === today; });
    else recentFull = recentAll;
    var recent = recentFull.slice(0, adminRecentShown);
    var recentSub = $("adminRecentSub");
    if (recentSub) recentSub.textContent = recentFull.length + (recentFull.length === 1 ? " record — " : " records — ") + (adminRecentMode === "amount" ? tr("Largest amounts first") : adminRecentMode === "today" ? tr("Today's transactions") : tr("Latest first"));
    var recentClear = $("adminRecentClearBtn");
    if (recentClear) recentClear.hidden = (adminRecentMode === "latest");
    $("adminRecentActivity").innerHTML=recent.length?recent.map(function(t){
      var p=profileName(t.payer_id),r=profileName(t.receiver_id);
      return '<div class="admin-recent-row"><span class="admin-activity-icon">↔</span><div class="admin-recent-main"><strong>'+esc(p)+' → '+esc(r)+'</strong><small>'+esc(t.note||"Ledger entry")+' · '+esc(fmtDate(t.txn_date))+'</small></div><b>'+esc(fmtRs(t.amount))+'</b></div>';
    }).join('')+(recentFull.length>recent.length?'<button class="btn btn-soft btn-block" id="adminRecentMoreBtn" type="button">Show more — '+(recentFull.length-recent.length)+' baqi</button>':""):(adminRecentMode === "today" ? '<p class="empty">'+esc(tr("Aaj koi transaction nahi."))+'</p>' : '<p class="empty">No recent transactions.</p>');
    var recentMoreBtn = $("adminRecentMoreBtn");
    if (recentMoreBtn) recentMoreBtn.addEventListener("click", function () { adminRecentShown += 20; renderAdminDashboard(); });
    var top=users.slice().sort(function(x,y){return (Number(y.records)||0)-(Number(x.records)||0);}).slice(0,6);
    $("adminTopUsers").innerHTML=top.length?top.map(function(u,i){
      var count=Number(u.records)||0, max=Math.max(1,Number(top[0].records)||0);
      return '<div class="admin-top-row"><span class="admin-rank">'+(i+1)+'</span><div class="admin-top-main"><strong>'+esc(u.name||u.email||"Unknown")+'</strong><div class="admin-mini-track"><span style="width:'+Math.round(count/max*100)+'%"></span></div></div><b>'+count+'</b></div>';
    }).join(''):'<p class="empty">No users found.</p>';
    var recordTotal=users.reduce(function(s,u){return s+(Number(u.records)||0);},0);
    $("adminStats").textContent=users.length+" accounts · "+recordTotal+" user-linked records (may count a shared record for both participants)";
    renderAdminUserList();
  }
  function renderAdminUserList() {
    var list=(adminUsers||[]).slice(), query=String(adminUserSearchText||"").toLowerCase();
    if(adminUserStatusFilter==="active") list=list.filter(function(u){return !u.blocked;});
    if(adminUserStatusFilter==="blocked") list=list.filter(function(u){return !!u.blocked;});
    if(query) list=list.filter(function(u){return [u.name,u.email,u.phone,u.id].join(" ").toLowerCase().indexOf(query)!==-1;});
    list.sort(function(x,y){
      if(adminUserSortMode==="records") return (Number(y.records)||0)-(Number(x.records)||0);
      if(adminUserSortMode==="name") return String(x.name||x.email||"").localeCompare(String(y.name||y.email||""));
      return String(y.created_at||"").localeCompare(String(x.created_at||""));
    });
    var shown=list.slice(0,adminUserShown);
    $("adminUserCount").textContent="Showing "+shown.length+" of "+list.length+" users";
    if(!list.length){$("adminUserList").innerHTML=tr('<p class="empty">Is filter ke mutabiq koi user nahi mila.</p>');return;}
    var me=myId();
    $("adminUserList").innerHTML=shown.map(function(u){
      var isMe=u.id===me;
      return '<article class="admin-user-card"><button class="admin-user-open" type="button" data-admin-open="'+esc(u.id)+'"><span class="admin-user-avatar">'+esc(initials(u.name||u.email))+'</span><span class="admin-user-copy"><strong>'+esc(u.name||u.email||"Unknown")+'</strong><small>'+esc(u.email||"No email")+'</small><small>'+esc(u.phone||"Phone not added")+'</small></span><span class="admin-user-status '+(u.blocked?'blocked':'active')+'">'+(u.blocked?'Blocked':'Active')+'</span></button><div class="admin-user-meta"><span>'+esc(Number(u.records)||0)+' records</span><span>Joined '+esc(fmtDate(u.created_at)||"—")+'</span><span>'+(isMe?'Administrator':'Member')+'</span></div><div class="admin-user-actions"><button class="btn btn-soft btn-mini" type="button" data-admin-open="'+esc(u.id)+'">Manage account →</button>'+(isMe?'':'<button class="btn btn-soft btn-mini" type="button" data-admin-block="'+esc(u.id)+'">'+(u.blocked?'Unblock':'Block')+'</button><button class="btn btn-danger btn-mini" type="button" data-admin-del="'+esc(u.id)+'">Delete</button>')+'</div></article>';
    }).join('')+(list.length>shown.length?'<button class="btn btn-soft btn-block" id="adminUserMoreBtn" type="button">Show more — '+(list.length-shown.length)+' baqi</button>':"");
    var moreBtn=$("adminUserMoreBtn");
    if(moreBtn)moreBtn.addEventListener("click",function(){adminUserShown+=20;renderAdminUserList();});
  }
  function exportAdminUsers() {
    if(!isAdmin()) return;
    var rows=[["Name","Email","Phone","Status","Records","Joined"]];
    (adminUsers||[]).forEach(function(u){rows.push([u.name||"",u.email||"",u.phone||"",u.blocked?"Blocked":"Active",Number(u.records)||0,u.created_at||""]);});
    var csv=rows.map(function(row){return row.map(function(v){return '"'+String(v==null?"":v).replace(/"/g,'""')+'"';}).join(",");}).join("\r\n");
    var blob=new Blob(["\uFEFF"+csv],{type:"text/csv;charset=utf-8"});
    var url=URL.createObjectURL(blob), link=document.createElement("a");
    link.href=url;link.download="easy-khata-users-"+todayLocal()+".csv";document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
  }
  function renderAdminBtn() { // v153: sirf admin button toggle — network nahi, har renderAll par sasta
    var b = $("navAdminBtn"); if (b) b.hidden = !isAdmin();
  }
  // v248: admin har module ka apna page — aik lambi column nahi.
  var adminPageCurrent="dashboard";
  function updateAdminTabCounts(){
    var counts={users:(adminUsers||[]).length,groups:(typeof adminWorkspaces!=="undefined"?adminWorkspaces:[]).filter(function(w){return w.type==="business";}).length,members:(typeof adminWorkspaceMembers!=="undefined"?adminWorkspaceMembers:[]).length};
    document.querySelectorAll("[data-admin-count]").forEach(function(el){var n=counts[el.getAttribute("data-admin-count")];el.textContent=n||"";el.hidden=!n;});
  }
  function showAdminPage(page,skipBack) {
    adminPageCurrent=page||"dashboard";
    document.querySelectorAll("[data-admin-page]").forEach(function(el){
      var show=el.getAttribute("data-admin-page")===adminPageCurrent;
      if(el.id==="bizAdminBizSection"&&show&&typeof renderAdminBusiness==="function"){try{renderAdminBusiness();}catch(e){}}
      el.hidden=!show;
    });
    document.querySelectorAll("[data-admin-page-btn]").forEach(function(b){
      var on=b.getAttribute("data-admin-page-btn")===adminPageCurrent;
      b.classList.toggle("is-active",on);b.setAttribute("aria-current",on?"page":"false");
    });
    var back=$("adminPageBackBtn");if(back)back.hidden=adminPageCurrent==="dashboard";
    if(!skipBack&&adminPageCurrent!=="dashboard")backPush({kind:"adminPage"});
    try{window.scrollTo({top:0,behavior:"smooth"});}catch(e){}
  }
  // v258: deleted-user marker server par hai (auth app_metadata,
  // /api/admin-deleted-users). List load par ids lao taake deleted user
  // refetch/reload ke baad bhi wapas na aaye; Blocked user par marker
  // nahi hota, wo Blocked hi dikhta hai aur unblock ho sakta hai.
  function adminDeletedApi(body) {
    return fetch(APP_URL + "/api/admin-deleted-users", {
      method: "POST",
      headers: { "Authorization": "Bearer " + authToken(), "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (data) {
        return { ok: r.ok, status: r.status, body: data };
      });
    });
  }
  function fetchAdminDeletedIds() {
    return adminDeletedApi({ action: "list" }).then(function (res) {
      if (!res.ok || !res.body || !Array.isArray(res.body.deletedIds)) return null;
      var map = {};
      res.body.deletedIds.forEach(function (id) { map[id] = true; });
      return map;
    }).catch(function () { return null; });
  }
  function renderAdmin() {
    renderAdminBtn();
    renderAdminBusiness(); // v176: local-only business controls — network se pehle, offline bhi
    // v153: RPCs sirf tab jab admin page khula ho — boot/har save par nahi.
    var av = $("adminView"), auv = $("adminUserView");
    if (av && av.hidden && auv && auv.hidden) return;
    setAdminMsg(tr("Dashboard data load ho raha hai…"),true);
    // v258: deleted users ka server marker bhi saath lao — warna
    // admin_list_users unhein Blocked bana kar wapas le aata hai.
    Promise.all([
      sb("rpc/admin_list_users", { method: "POST", body: {} }),
      fetchAdminDeletedIds()
    ]).then(function (results) {
        var res = results[0];
        if (!res.ok) { setAdminMsg(tr("Users load nahi hue (")+res.status+tr(") — dobara try karein."), false); return; }
        if (results[1]) adminDeletedIds = results[1];
        adminUsers = (Array.isArray(res.body) ? res.body : []).filter(function (u) { return !adminDeletedIds[u.id]; });
        renderAdminDashboard();updateAdminTabCounts();
        loadAdminWorkspaceManagement();
        setAdminMsg(tr("Dashboard update ho gaya · ")+new Date().toLocaleTimeString(), true);
      }).catch(function () { setAdminMsg(tr("Internet connection nahi mil raha. Dobara koshish karein."), false); });
  }
  function adminSetCommunityEditMsg(message, ok) {
    var el=$("adminCommunityEditMsg"); if(!el)return;
    el.textContent=message||"";el.className="msg"+(ok?" ok":message?" err":"");
  }
  function loadAdminWorkspaceManagement() {
    if(!isAdmin())return Promise.resolve(false);
    return Promise.all([
      sb("rpc/admin_list_workspaces",{method:"POST",body:{}}),
      sb("rpc/admin_list_workspace_members",{method:"POST",body:{}})
    ]).then(function(results){
      if(!results[0].ok||!results[1].ok)throw new Error("Group management data could not load");
      adminWorkspaces=Array.isArray(results[0].body)?results[0].body:[];
      adminWorkspaceMembers=Array.isArray(results[1].body)?results[1].body:[];
      var memberFilter=$("adminMemberCommunityFilter"),previousCommunity=memberFilter?memberFilter.value:"";
      if(memberFilter){memberFilter.innerHTML='<option value="">All groups</option>'+adminWorkspaces.filter(function(w){return w.type==="business";}).map(function(w){return '<option value="'+esc(w.id)+'">'+esc(w.name)+'</option>';}).join("");if(adminWorkspaces.some(function(w){return w.id===previousCommunity;}))memberFilter.value=previousCommunity;cdSync(memberFilter);}
      renderAdminCommunities();renderAdminCommunityMembers();updateAdminTabCounts();
      return true;
    }).catch(function(){
      // v260: refetch fail par purani list mat mitao — kamyab op ke baad
      // khaali list data-loss lagti thi. Sirf khabar do.
      setAdminMsg(tr("Groups/members refresh nahi hue — purani list hi dikh rahi hai."),false);
      return false;
    });
  }
  function renderAdminCommunities() {
    var box=$("adminCommunityList");if(!box)return;
    var q=String($("adminCommunitySearch").value||"").trim().toLowerCase();
    var status=$("adminCommunityStatus").value||"all";
    var groups=adminWorkspaces.filter(function(w){return w.type==="business";});
    var summary=$("adminCommunitySummary");
    if(summary){var active=groups.filter(function(w){return w.status==="active";}).length;var listed=groups.filter(function(w){return !!w.community_listed;}).length;var members=groups.reduce(function(n,w){return n+Number(w.member_count||0);},0);summary.innerHTML=[{label:"Total groups",value:groups.length},{label:"Active",value:active},{label:"Directory listed",value:listed},{label:"Group members",value:members}].map(function(x){return '<div class="admin-community-stat"><span>'+esc(x.label)+'</span><strong>'+esc(x.value)+'</strong></div>';}).join("");}
    var rows=groups.filter(function(w){
      if(status!=="all"&&w.status!==status)return false;
      return !q||[w.name,w.community_username,w.id].join(" ").toLowerCase().indexOf(q)!==-1;
    });
    if(!rows.length){box.innerHTML=tr('<p class="empty">Koi group nahi mila.</p>');return;}
    var shown=rows.slice(0,adminCommunityShown);
    box.innerHTML=shown.map(function(w){
      var suspended=w.status!=="active";
      return '<article class="admin-user-card admin-community-card">'+
        '<div class="admin-community-head"><div><strong>'+esc(w.name)+'</strong><small>@'+esc(w.community_username||"not-set")+'</small></div><span class="admin-user-status '+(suspended?'blocked':'active')+'">'+esc(w.status)+'</span></div>'+
        '<div class="admin-user-meta"><span>'+Number(w.member_count||0)+' members</span><span>'+Number(w.transaction_count||0)+' records</span><span>'+esc(fmtRs(w.transaction_volume||0))+'</span></div>'+
        '<div class="admin-user-meta"><span>'+(w.password_configured?'Password protected':'Password missing')+'</span><span>'+(w.community_listed?'Directory listed':'Unlisted')+'</span><span>'+Number(w.contact_count||0)+' contacts</span></div>'+
        '<div class="admin-user-actions"><button class="btn btn-soft btn-mini" data-admin-community-edit="'+esc(w.id)+'" type="button">Edit</button>'+
        '<button class="btn btn-soft btn-mini" data-admin-community-members="'+esc(w.id)+'" type="button">👥 Members</button>'+
        '<button class="btn btn-soft btn-mini" data-admin-community-status="'+esc(w.id)+'" data-next-status="'+(suspended?'active':'suspended')+'" type="button">'+(suspended?'Restore':'Suspend')+'</button>'+
        '<button class="btn btn-danger btn-mini" data-admin-community-delete="'+esc(w.id)+'" type="button">Delete if empty</button>'+'<button class="btn btn-soft btn-mini" data-admin-community-password="'+esc(w.id)+'" type="button">🔐 '+tr("Password")+'</button></div>'+
        '<div class="admin-community-add-member"><input type="email" data-admin-add-email="'+esc(w.id)+'" value="'+esc(adminInviteDrafts[w.id]||"")+'" placeholder="Existing user email" list="adminUserEmailList" autocomplete="off">'+
        '<select data-admin-add-role="'+esc(w.id)+'"><option value="staff">Staff</option><option value="accountant">Accountant</option><option value="viewer">Viewer</option><option value="admin">Admin</option></select>'+
        '<button class="btn btn-primary btn-mini" data-admin-add-member="'+esc(w.id)+'" type="button">Add member</button></div>'+
        '<div class="admin-community-invite"><button class="btn btn-soft btn-mini" data-admin-member-link="'+esc(w.id)+'" type="button">🔗 '+tr("Member link (password lazmi)")+'</button>'+
        '<button class="btn btn-soft btn-mini" data-admin-invite-link="'+esc(w.id)+'" type="button">👑 '+tr("Admin link (password nahi)")+'</button></div></article>';
    }).join("")+'<datalist id="adminUserEmailList">'+(adminUsers||[]).filter(function(u){return u.email&&!u.blocked;}).map(function(u){return '<option value="'+esc(normalizeAdminEmail(u.email))+'">'+esc(u.name||"")+'</option>';}).join("")+'</datalist>'+(rows.length>shown.length?'<button class="btn btn-soft btn-block" id="adminCommunityMoreBtn" type="button">Show more — '+(rows.length-shown.length)+' baqi</button>':"");
    var commMoreBtn=$("adminCommunityMoreBtn");
    if(commMoreBtn)commMoreBtn.addEventListener("click",function(){adminCommunityShown+=20;renderAdminCommunities();});
    cdAttachIn(box); // v73: per-row role picker bhi custom dropdown
  }
  function renderAdminCommunityMembers() {
    var box=$("adminCommunityMemberList");if(!box)return;
    var q=String($("adminMemberSearch").value||"").trim().toLowerCase();
    var communityId=$("adminMemberCommunityFilter")?$("adminMemberCommunityFilter").value:"";
    var rows=adminWorkspaceMembers.filter(function(m){
      if(communityId&&m.workspace_id!==communityId)return false;
      return !q||[m.workspace_name,m.user_name,m.user_email,m.user_phone,m.role,m.member_status].join(" ").toLowerCase().indexOf(q)!==-1;
    });
    var countEl=$("adminCommunityMemberCount");
    if(countEl)countEl.textContent=rows.length?rows.length+" members"+(q||communityId?" — filtered":""):"";
    if(!rows.length){box.innerHTML=tr('<p class="empty">Koi group member nahi mila.</p>');return;}
    var shown=rows.slice(0,adminCommunityMemberShown);
    box.innerHTML=shown.map(function(m){
      var owner=m.role==="owner";
      var initial=String(m.user_name||m.user_email||"?").trim().charAt(0).toUpperCase()||"?";
      return '<article class="admin-user-card admin-community-member-card">'+
        '<div class="admin-community-head"><span class="cm-avatar">'+initial+'</span><div><strong>'+esc(m.user_name||m.user_email||"Member")+'</strong><small>'+esc(m.user_email||"")+' · '+esc(m.workspace_name)+'</small></div><span class="cm-role-chip role-'+esc(String(m.role||"staff").toLowerCase())+'">'+esc(m.role)+'</span><span class="admin-user-status '+(m.member_status==="active"?"active":"blocked")+'">'+esc(m.member_status)+'</span></div>'+
        '<div class="admin-user-meta"><span>Joined '+esc(fmtDate(m.joined_at))+'</span><span>'+(m.blocked?'Account blocked':'Account active')+'</span></div>'+
        '<div class="admin-community-member-controls"><select aria-label="Role for '+esc(m.user_name||m.user_email||"member")+'" data-admin-member-role="'+esc(m.workspace_id+"|"+m.user_id)+'">'+(owner?'<option value="owner" selected>owner</option>':'')+["admin","accountant","staff","viewer"].map(function(role){return '<option value="'+role+'" '+(m.role===role?'selected':'')+'>'+role+'</option>';}).join("")+'</select>'+
        '<select data-admin-member-status="'+esc(m.workspace_id+"|"+m.user_id)+'">'+["active","suspended","removed"].map(function(st){return '<option value="'+st+'" '+(m.member_status===st?'selected':'')+'>'+st+'</option>';}).join("")+'</select>'+
        '<button class="btn btn-primary btn-mini" data-admin-member-save="'+esc(m.workspace_id+"|"+m.user_id)+'" type="button">Save</button>'+
        (owner?'':'<button class="btn btn-soft btn-mini" data-admin-member-owner="'+esc(m.workspace_id+"|"+m.user_id)+'" type="button">Make owner</button>')+
        '</div></article>';
    }).join("")+(rows.length>shown.length?'<button class="btn btn-soft btn-block" id="adminCommunityMemberMoreBtn" type="button">Show more — '+(rows.length-shown.length)+' baqi</button>':"");
    var moreBtn=$("adminCommunityMemberMoreBtn");
    if(moreBtn)moreBtn.addEventListener("click",function(){adminCommunityMemberShown+=20;renderAdminCommunityMembers();});
    cdAttachIn(box); // v73: per-row role/status picker bhi custom dropdown
  }
  function editAdminCommunity(id) {
    var w=adminWorkspaces.filter(function(x){return x.id===id;})[0];if(!w)return;
    adminEditingWorkspace=w;
    $("adminCommunityName").value=w.name||"";
    $("adminCommunityUsername").value=w.community_username||"";
    $("adminCommunityDescription").value=w.community_description||"";
    $("adminCommunityListed").checked=!!w.community_listed;
    $("adminCommunityPassword").value="";$("adminCommunityPasswordConfirm").value="";
    $("adminCommunityPassword").type="password";$("adminCommunityPasswordConfirm").type="password";
    var pwStatus=$("adminCommunityPasswordStatus");if(pwStatus)pwStatus.textContent=w.password_configured?tr("🔐 Password laga hua hai — naya likh kar badal sakte hain."):tr("🔓 Abhi password nahi laga — neeche naya password likh kar laga dein.");
    adminSetCommunityEditMsg("");
    $("adminCommunityEditOverlay").hidden=false;
    backPush({ kind: "adminEdit" }); // v213: back par edit overlay band ho
  }
  function saveAdminCommunity() {
    if(!isAdmin()||!adminEditingWorkspace)return;
    var name=$("adminCommunityName").value.trim();
    var username=$("adminCommunityUsername").value.trim().toLowerCase();
    var description=$("adminCommunityDescription").value.trim();
    var password=$("adminCommunityPassword").value;
    if(name.length<2||name.length>100||!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)){adminSetCommunityEditMsg(tr("Group name ya username sahi nahi."),false);return;}
    if(password&&password.length<10){adminSetCommunityEditMsg(tr("Naya password kam az kam 10 characters ka ho."),false);return;}
    if(password&&password!==$("adminCommunityPasswordConfirm").value){adminSetCommunityEditMsg(tr("Dono password aik jaise hon."),false);return;}
    var btn=$("adminCommunityEditSave");btn.disabled=true;
    sb("rpc/admin_update_workspace",{method:"POST",body:{
      p_workspace_id:adminEditingWorkspace.id,p_name:name,p_username:username,
      p_description:description,p_listed:$("adminCommunityListed").checked,p_password:password||null
    }}).then(function(res){
      btn.disabled=false;
      if(!res.ok){adminSetCommunityEditMsg((res.body&&res.body.message)||tr("Group update nahi hua."),false);return;}
      var ew=adminEditingWorkspace;
      if(ew){ew.name=name;ew.community_username=username;ew.community_description=description;ew.community_listed=$("adminCommunityListed").checked;if(password)ew.password_configured=true;}
      $("adminCommunityEditOverlay").hidden=true;adminEditingWorkspace=null;
      renderAdminCommunities();
      setAdminMsg(password?tr("Group password badal gaya — purana password ab nahi chalega."):tr("Group update ho gaya."),true);
      confirmRecordSaved(password?tr("Password badal gaya!"):tr("Group update ho gaya!"),name+" · @"+username);
      /* v262 local state sahi, refetch nahi */
    }).catch(function(){btn.disabled=false;adminSetCommunityEditMsg(tr("Connection issue — changes save nahi huay."),false);});
  }
  async function setAdminCommunityStatus(id,status) {
    var w=adminWorkspaces.filter(function(x){return x.id===id;})[0];if(!w)return;
    if(status==="suspended"){if(!(await appConfirmDouble(tr("Group suspend karein? Ledger history delete nahi hogi."))))return;}
    else if(!(await appConfirm(tr("Group restore karein? Ledger history delete nahi hogi."))))return;
    sb("rpc/admin_set_workspace_status",{method:"POST",body:{p_workspace_id:id,p_status:status}}).then(function(res){
      if(!res.ok){crudFail(tr("Group status update nahi hua."),serverReason(res));return;}
      w.status=status;renderAdminCommunities();updateAdminTabCounts();
      setAdminMsg(tr("Group status update ho gaya."),true);confirmRecordSaved(tr("Group status update ho gaya!"),w.name);/* v262 local state sahi, refetch nahi */
    }).catch(function(e){crudFail(tr("Group status update nahi hua."),String(e&&e.message||e));});
  }
  async function deleteAdminCommunity(id) {
    var w=adminWorkspaces.filter(function(x){return x.id===id;})[0];if(!w)return;
    if(!(await appConfirmDouble("'"+w.name+tr("' permanently delete sirf tab hoga jab is mein transactions aur contacts na hon aur sirf ek active member ho. Financial data wala group delete nahi hoga. Continue?"))))return;
    sb("rpc/admin_delete_workspace",{method:"POST",body:{p_workspace_id:id}}).then(function(res){
      if(!res.ok){crudFail(tr("Group delete nahi hua. Data wale group ko suspend karein."),serverReason(res));return;}
      adminWorkspaces=adminWorkspaces.filter(function(x){return x.id!==id;});
      adminWorkspaceMembers=adminWorkspaceMembers.filter(function(m){return m.workspace_id!==id;});
      renderAdminCommunities();renderAdminCommunityMembers();updateAdminTabCounts();
      setAdminMsg(tr("Empty group delete ho gaya."),true);confirmRecordSaved(tr("Group delete ho gaya!"),w.name);/* v262 local state sahi, refetch nahi */
    }).catch(function(e){crudFail(tr("Group delete nahi hua."),String(e&&e.message||e));});
  }
  // v96: group card se seedha us group ke members — filter set +
  // list render + member panel tak scroll (admin panel se user manage).
  function adminShowCommunityMembers(id) {
    var f=$("adminMemberCommunityFilter");if(!f)return;
    f.value=id;cdSync(f);
    adminCommunityMemberShown=20;renderAdminCommunityMembers();
    showAdminPage("members");
  }
  // v248: direct add member — email normalize (trim/lowercase, darmiyan
  // ki spaces khatam), pehle se member/blocked ki saaf khabar, aur
  // server "not found" de to asal wajah samjhao: RPC sirf usi account ko
  // manta hai jis ka Easy Khata profile ho ya signup par app=easy-khata
  // laga ho. Doosri app (shared auth) par bana account, ya sirf signup
  // kar ke kabhi login na karne wala user, is check mein nahi aata.
  function normalizeAdminEmail(v){return String(v||"").trim().toLowerCase().replace(/\s+/g,"");}
  function adminAddCommunityMember(id) {
    var input=$("adminCommunityList").querySelector('[data-admin-add-email="'+id+'"]');
    var email=normalizeAdminEmail(input.value);
    input.value=email;
    var role=$("adminCommunityList").querySelector('[data-admin-add-role="'+id+'"]').value;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){setAdminMsg(tr("Registered user ka valid email likhein."),false);scrollAdminMsgIntoView();return;}
    var already=(adminWorkspaceMembers||[]).filter(function(m){return m.workspace_id===id&&normalizeAdminEmail(m.user_email)===email&&m.member_status==="active";})[0];
    if(already){setAdminMsg(tr("Ye user pehle se is group ka member hai."),false);scrollAdminMsgIntoView();return;}
    var known=(adminUsers||[]).filter(function(u){return normalizeAdminEmail(u.email)===email;})[0];
    if(known&&known.blocked){setAdminMsg(tr("Ye user blocked hai — pehle unblock karein, phir add karein."),false);scrollAdminMsgIntoView();return;}
    // v262 optimistic member row (known user) — fail par rollback.
    var optimisticMember=null, wsRow=adminWorkspaces.filter(function(w){return w.id===id;})[0];
    if(known){optimisticMember={workspace_id:id,workspace_name:wsRow?wsRow.name:"",user_id:known.id,user_name:known.name,user_email:email,user_phone:known.phone,role:role,member_status:"active",joined_at:new Date().toISOString(),blocked:false};
      adminWorkspaceMembers.push(optimisticMember);if(wsRow)wsRow.member_count=Number(wsRow.member_count||0)+1;
      renderAdminCommunities();renderAdminCommunityMembers();updateAdminTabCounts();}
    function rollbackMember(){if(!optimisticMember)return;adminWorkspaceMembers=adminWorkspaceMembers.filter(function(m){return m!==optimisticMember;});if(wsRow)wsRow.member_count=Math.max(0,Number(wsRow.member_count||1)-1);renderAdminCommunities();renderAdminCommunityMembers();updateAdminTabCounts();}
    sb("rpc/admin_add_workspace_member",{method:"POST",body:{p_workspace_id:id,p_email:email,p_role:role}}).then(function(res){
      if(!res.ok){rollbackMember();
        var msg=(res.body&&res.body.message)||"";
        if(/was not found/i.test(msg))setAdminMsg(tr("Is email ka Easy Khata account nahi mila. Email ki spelling check karein — aur user ko kahein Easy Khata mein isi email se account bana kar aik dafa login kare, phir add karein. Doosri app par bana account yahan nahi chalta."),false);
        else setAdminMsg(msg||tr("Member add nahi hua. Email account registered hona chahiye."),false);
        scrollAdminMsgIntoView();return;
      }
      saveAdminInviteDraft(id,email); // v250: email box mein likha rahe jab tak app on hai
      setAdminMsg(tr("User group mein add ho gaya."),true);scrollAdminMsgIntoView();
      confirmRecordSaved(tr("Member add ho gaya!"),email);
      if(!optimisticMember)loadAdminWorkspaceManagement(); // unknown user: asal row server se
    }).catch(function(){rollbackMember();setAdminMsg(tr("Connection issue — member add nahi hua."),false);scrollAdminMsgIntoView();});
  }
  // v249: Admin Groups page se dono invite links.
  function adminCopyMemberLink(id){
    var w=adminWorkspaces.filter(function(x){return x.id===id;})[0];
    if(!w||!w.community_username){setAdminMsg(tr("Group username set nahi hai."),false);return;}
    var link=window.location.origin+window.location.pathname+"?community="+encodeURIComponent(w.community_username)+"&via=member";
    copyText(link).then(function(){setAdminMsg(tr("Member link copy ho gaya — link kholne wale ko group password likhna hoga."),true);copiedPopup(tr("Member link copy ho gaya!")+" "+tr("Password lazmi hoga."));})
      .catch(function(){setAdminMsg(tr("Member link: ")+link,true);});
  }
  function adminCreateInviteLink(id){
    var input=$("adminCommunityList").querySelector('[data-admin-add-email="'+id+'"]');
    var email=normalizeAdminEmail(input?input.value:"");
    if(input)input.value=email;saveAdminInviteDraft(id,email); // v250: copy ke baad bhi email rahe
    var roleEl=$("adminCommunityList").querySelector('[data-admin-add-role="'+id+'"]');
    var role=roleEl?roleEl.value:"staff";
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){setAdminMsg(tr("Admin link ke liye pehle user ka email upar wale box mein likhein."),false);scrollAdminMsgIntoView();if(input)input.focus();return;}
    sb("rpc/khata_create_workspace_invite",{method:"POST",body:{p_workspace_id:id,p_email:email,p_role:role}}).then(function(res){
      if(!res.ok||!res.body){setAdminMsg(tr("Admin invite link nahi bana. Ye link sirf group owner/admin bana sakta hai — agar aap is group ke owner/admin nahi, to pehle khud ko member add karein ya group owner se link banwayein."),false);scrollAdminMsgIntoView();return;}
      var token=typeof res.body==="string"?res.body:(Array.isArray(res.body)?res.body[0]:res.body);
      if(token&&typeof token==="object")token=token.khata_create_workspace_invite;
      if(!token){setAdminMsg(tr("Admin invite link nahi bana. Dobara try karein."),false);return;}
      var link=window.location.origin+window.location.pathname+"?invite="+encodeURIComponent(token);
      copyText(link).then(function(){setAdminMsg(tr("Admin invite link copy ho gaya — bina group password, sirf ")+email+tr(" ke liye, 7 din valid, aik dafa use hoga."),true);copiedPopup(email+tr(" · bina group password · 7 din valid"));})
        .catch(function(){setAdminMsg(tr("Admin invite link: ")+link,true);confirmRecordSaved(tr("Admin invite link tayyar!"),email+tr(" · bina group password · 7 din valid"));});
      scrollAdminMsgIntoView();
    }).catch(function(){setAdminMsg(tr("Connection issue — admin invite link nahi bana."),false);});
  }
  async function adminSaveCommunityMember(key) {
    var parts=key.split("|"),id=parts[0],user=parts[1];
    var role=$("adminCommunityMemberList").querySelector('[data-admin-member-role="'+key+'"]').value;
    var status=$("adminCommunityMemberList").querySelector('[data-admin-member-status="'+key+'"]').value;
    var cur=adminWorkspaceMembers.filter(function(m){return m.workspace_id===id&&m.user_id===user;})[0];
    if((status==="removed"||status==="suspended"||(cur&&cur.role==="owner"&&role!=="owner"))&&cur&&(cur.member_status!==status||cur.role!==role)){
      if(!(await appConfirmDouble(tr("Member ka access band / role kam karein? Purana hisaab mehfooz rahega.")))){renderAdminCommunityMembers();return;}
    }
    sb("rpc/admin_update_workspace_member",{method:"POST",body:{p_workspace_id:id,p_user_id:user,p_role:role,p_status:status}}).then(function(res){
      if(!res.ok){renderAdminCommunityMembers();crudFail(tr("Member update nahi hua. Last owner ko transfer kiye baghair remove nahi kar sakte."),serverReason(res));return;}
      // v134: badge foran update karo — server reload ka intezar na karo,
      // warna phone par Save kaam karta hua nazar nahi aata tha.
      adminWorkspaceMembers.forEach(function(m){if(m.workspace_id===id&&m.user_id===user){m.role=role;m.member_status=status;}});
      renderAdminCommunityMembers();updateAdminTabCounts();
      setAdminMsg(tr("Group member update ho gaya."),true);confirmRecordSaved(tr("Member update ho gaya!"),role+" · "+status);/* v262 local state sahi, refetch nahi */
    }).catch(function(e){renderAdminCommunityMembers();crudFail(tr("Member update nahi hua."),String(e&&e.message||e));});
  }
  // v135: multiple owners — "Make owner" ab naya owner ADD karta hai,
  // baaki owners owner hi rehte hain (SQL 20261117173000 live). Is liye
  // confirm/success text mein "transfer" wali baat khatam.
  async function adminMakeCommunityOwner(key) {
    var parts=key.split("|");
    if(!(await appConfirm(tr("Is member ko group owner banayein? Baaki owners owner hi rahenge — ek group mein kayi owner ho sakte hain."))))return;
    sb("rpc/admin_transfer_workspace_owner",{method:"POST",body:{p_workspace_id:parts[0],p_new_owner:parts[1]}}).then(function(res){
      if(!res.ok){crudFail(tr("Owner add nahi hua."),serverReason(res));return;}
      adminWorkspaceMembers.forEach(function(m){if(m.workspace_id===parts[0]&&m.user_id===parts[1])m.role="owner";});
      renderAdminCommunityMembers();
      setAdminMsg(tr("Naya owner add ho gaya."),true);confirmRecordSaved(tr("Naya owner add ho gaya!"),"");/* v262 local state sahi, refetch nahi */
    }).catch(function(e){crudFail(tr("Owner add nahi hua."),String(e&&e.message||e));});
  }

  async function deleteUser(id) {
    var p = null, pIndex = -1;
    adminUsers.forEach(function (x, i) { if (x.id === id) { p = x; pIndex = i; } });
    if (!p) p = findPerson(id);
    if (!p || id === myId()) return;
    if (p.pending) { setAdminMsg(tr("User abhi save ho raha hai — aik lamha ruk kar try karein."), false); return; }
    if (!(await appConfirmDouble("'" + (p.name || p.email) + tr("' — account deactivate karein?\n\nUn ka login band ho jayega aur group ka access ruk jayega. Purane hisaab mehfooz rahenge.")))) return;
    // v262 OPTIMISTIC: double confirm ke foran baad user list se gayab +
    // count kam + popup/sound. Server kaam background mein; fail ho to
    // user wapas list mein + popup mein asal wajah. Pehle UI ~10 sequential
    // server calls + loadAll/renderAdmin refetch ka intezar karti thi.
    var memberSnapshot = adminWorkspaceMembers.filter(function (m) { return m.user_id === id; })
      .map(function (m) { return { m: m, status: m.member_status }; });
    adminDeletedIds[id] = true;
    adminUsers = adminUsers.filter(function (x) { return x.id !== id; });
    adminWorkspaceMembers.forEach(function (m) { if (m.user_id === id && m.member_status === "active") m.member_status = "suspended"; });
    var wasCurrent = adminCurrentUser && adminCurrentUser.id === id;
    if (wasCurrent) {
      adminCurrentUser = null;
      navNoPush = true; try { showView("admin"); } finally { navNoPush = false; }
    }
    renderAdminDashboard(); renderAdminCommunityMembers(); updateAdminTabCounts();
    setAdminMsg(tr("User delete ho gaya. Un ka ledger data mehfooz hai."), true);
    confirmRecordSaved(tr("User delete ho gaya!"), (p.name || p.email || "") + tr(" · purana hisaab mehfooz hai"));
    // Background server delete (API pehle, fallback RPC + marker).
    var apiErr = "", rpcErr = "", done = false, transferredCount = 0;
    try {
      var delRes = await adminDeletedApi({ action: "delete", targetId: id });
      if (delRes && delRes.ok) { done = true; transferredCount = Number(delRes.body && delRes.body.transferredCount) || 0; }
      else apiErr = (delRes && delRes.body && (delRes.body.detail || delRes.body.error)) || ("HTTP " + (delRes && delRes.status));
    } catch (e) { apiErr = String(e && e.message || e); }
    if (!done) {
      try {
        var res = await sb("rpc/admin_delete_user", { method: "POST", body: { target_id: id } });
        if (res.ok) {
          var markRes = null;
          for (var attempt = 0; attempt < 2 && !(markRes && markRes.ok); attempt++) {
            try { markRes = await adminDeletedApi({ action: "mark", targetId: id }); }
            catch (e2) { markRes = { ok: false, body: { detail: String(e2 && e2.message || e2) } }; }
          }
          if (markRes && markRes.ok) done = true;
          else rpcErr = "marker: " + ((markRes && markRes.body && (markRes.body.detail || markRes.body.error)) || "failed");
        } else rpcErr = (res.body && res.body.message) || ("HTTP " + res.status);
      } catch (e3) { rpcErr = String(e3 && e3.message || e3); }
    }
    if (!done) {
      // Rollback: user wapas wahi jagah, memberships bhi wapas.
      delete adminDeletedIds[id];
      if (!adminUsers.some(function (x) { return x.id === id; })) {
        adminUsers.splice(Math.max(0, Math.min(pIndex, adminUsers.length)), 0, p);
      }
      memberSnapshot.forEach(function (snap) { snap.m.member_status = snap.status; });
      renderAdminDashboard(); renderAdminCommunityMembers(); updateAdminTabCounts();
      var why = [apiErr ? "API: " + apiErr : "", rpcErr ? "RPC: " + rpcErr : ""].filter(Boolean).join(" · ");
      setAdminMsg(tr("User delete nahi hua") + (why ? " — " + why : ""), false);
      appDialog(tr("User delete nahi hua — user list mein wapas aa gaya hai.") + (why ? "\n\n" + why : "") + "\n\n" + tr("Ye wajah screenshot karke bhej dein."), { mode: "notice", title: tr("Delete fail") });
      return;
    }
    if (transferredCount > 0) setAdminMsg(tr("User delete ho gaya · workspace ownership aap ko transfer ho gayi. Ledger mehfooz hai."), true);
    // v262: koi loadAll/renderAdmin refetch nahi — local state pehle hi sahi hai.
  }
  function setAdminAddMsg(text, ok) {
    var el = $("adminAddMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  // v22: admin user bana sakta hai (full CRUD — CREATE). Server par
  // admin_create_user RPC auth user + profile banata hai; naya user
  // foran login kar sakta hai. Admin ka kaam online-only hai.
  function createAdminUser() {
    if (!isAdmin()) return;
    var name = $("adminAddName").value.trim();
    var email = $("adminAddEmail").value.trim().toLowerCase();
    var phone = $("adminAddPhone").value.trim();
    var pass = $("adminAddPass").value;
    if (!name) { setAdminAddMsg(tr("Naam likhein."), false); return; }
    if (email.indexOf("@") === -1 || email.indexOf(".") === -1) { setAdminAddMsg(tr("Sahi email likhein."), false); return; }
    if (!pass || pass.length < 8) { setAdminAddMsg(tr("Password kam se kam 8 harf ka ho."), false); return; }
    var btn = $("adminAddSaveBtn");
    btn.disabled = true;
    // v262 optimistic: naya user foran list mein (pending), server background.
    var tempUser = { id: "pending-" + Date.now(), name: name, email: email, phone: phone || null,
      created_at: new Date().toISOString(), blocked: false, records: 0, pending: true };
    adminUsers.push(tempUser); renderAdminDashboard(); updateAdminTabCounts();
    sb("rpc/admin_create_user", { method: "POST", body: { p_name: name, p_email: email, p_phone: phone, p_password: pass } })
      .then(function (res) {
        if (btn) btn.disabled = false;
        if (!res.ok) {
          adminUsers = adminUsers.filter(function (x) { return x.id !== tempUser.id; });
          renderAdminDashboard(); updateAdminTabCounts();
          var msg = (res.body && res.body.message) || "";
          if (msg.indexOf("email already registered") !== -1) setAdminAddMsg(tr("Ye email pehle se registered hai."), false);
          else if (msg.indexOf("not admin") !== -1) setAdminAddMsg(tr("Sirf admin user bana sakta hai."), false);
          else if (msg.indexOf("password too short") !== -1) setAdminAddMsg(tr("Password kam se kam 8 harf ka ho."), false);
          else if (msg.indexOf("valid email") !== -1) setAdminAddMsg(tr("Sahi email likhein."), false);
          else if (msg.indexOf("name required") !== -1) setAdminAddMsg(tr("Naam likhein."), false);
          else setAdminAddMsg(tr("User nahi bana") + (msg ? " — " + msg : tr(" — dobara try karein.")), false);
          return;
        }
        $("adminAddName").value = "";
        $("adminAddEmail").value = "";
        $("adminAddPhone").value = "";
        $("adminAddPass").value = "";
        $("adminAddUserBox").hidden = true;
        tempUser.pending = false;
        confirmRecordSaved(tr("User ban gaya!"), name + " · " + email);
        // v262: refetch nahi — row pehle se list mein hai. Asal id agli
        // admin load par aa jayegi; tab tak pending guard actions rokta hai.
        tempUser.pending = true;
      }).catch(function () { if (btn) btn.disabled = false;
        adminUsers = adminUsers.filter(function (x) { return x.id !== tempUser.id; });
        renderAdminDashboard(); updateAdminTabCounts();
        setAdminAddMsg(tr("Internet connection nahi mil raha. Dobara koshish karein."), false); });
  }
  function setAdminUserMsg(text, ok) {
    var el = $("adminUserMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function setAdminEditMsg(text, ok) {
    var el = $("adminEditMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function setAdminPassMsg(text, ok) {
    var el = $("adminPassMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  var adminHiddenByTxn = {}, adminHiddenStatusLoaded = false;
  function renderAdminUserTxnRows(u, mine) {
    if (!mine.length) { $("adminUserTxns").innerHTML = tr('<p class="empty">Is user ka koi record nahi.</p>'); return; }
    var html = "";
    mine.forEach(function (t) {
      var other = t.payer_id === u.id ? profileName(t.receiver_id) : profileName(t.payer_id);
      var dir = t.payer_id === u.id ? "→ " + other + tr(" (diye)") : "← " + other + tr(" (liye)");
      var lock = isTxnLocked(t), hidden = adminHiddenByTxn[t.id] || [];
      var hiddenText = hidden.length ? '<div class="t-sub">Hidden by: ' + esc(hidden.join(", ")) + '</div>' : (adminHiddenStatusLoaded ? '<div class="t-sub">Visible in both histories</div>' : '<div class="t-sub">Hidden status unavailable</div>');
      var controls = lock ? '<span class="t-lock">🔒 ' + esc(tr("Locked")) + '</span>' : '<span class="t-btns"><button class="btn-danger" type="button" data-admin-txn-edit="' + esc(t.id) + '">Edit</button><button class="btn-danger" type="button" data-admin-txn-del="' + esc(t.id) + '">Delete permanently</button></span>';
      html += '<div class="txn"><div class="t-main">' + esc(dir) + '</div><div class="t-sub">' + esc(t.note || "Food") + ' · ' + esc(fmtDate(t.txn_date)) + txnExtraMarkup(t) + ' · By: ' + esc(profileName(t.created_by)) + '</div>' + hiddenText + '<div class="t-foot"><span class="t-amt">' + esc(fmtRs(t.amount)) + '</span>' + controls + '</div></div>';
    });
    $("adminUserTxns").innerHTML = html;
  }
  async function adminEditTxn(id) {
    if (!isAdmin()) return;
    var t = txns.find(function (x) { return x.id === id; }); if (!t) return;
    if (isTxnLocked(t)) { setAdminUserMsg(LOCK_MSG, false); return; }
    var amount = await appPrompt(tr("Nayi raqam (Rs):"), String(t.amount), {title:"Edit transaction",inputType:"number"}); if (amount === null) return;
    var note = await appPrompt("Note:", t.note || "Food", {title:"Transaction note"}); if (note === null) return;
    var date = await appPrompt("Date (YYYY-MM-DD):", String(t.txn_date || todayLocal()), {title:"Transaction date"}); if (date === null) return;
    amount = roundRs(Number(amount)); // v209: admin edit bhi poora rupee
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(amount) || amount <= 0 || amount > 10000000 || !note.trim() || note.trim().length > 500) { setAdminUserMsg(tr("Raqam poore rupay mein (zyada se zyada Rs 10,000,000), note 500 harf tak, aur date sahi likhein."), false); return; }
    sb("rpc/admin_update_txn", { method: "POST", body: { p_txn_id: id, p_amount: amount, p_note: note.trim(), p_txn_date: date } }).then(function (res) {
      if (!res.ok) { crudFail(tr("Admin update nahi ho saki."), serverReason(res)); return; }
      t.amount = amount; t.note = note.trim(); t.txn_date = date;
      saveCache(); renderAll(); openAdminUser(adminCurrentUser.id);
      setAdminUserMsg(tr("Record update ho gaya."), true); confirmRecordSaved(tr("Record update ho gaya!"), fmtRs(amount));
    }).catch(function (e) { crudFail(tr("Record update nahi ho saka."), String(e && e.message || e)); });
  }
  async function adminDeleteTxn(id) {
    if (!isAdmin()) return;
    var t = txns.find(function (x) { return x.id === id; }); if (!t) return;
    if (isTxnLocked(t)) { setAdminUserMsg(LOCK_MSG, false); return; }
    if (!(await appConfirmDouble(tr("Ye record dono users ki history se hamesha ke liye delete ho jayega. Isay wapas nahi la sakenge. Kya aap jari rakhna chahte hain?")))) return;
    sb("rpc/admin_delete_txn", { method: "POST", body: { p_txn_id: id } }).then(function (res) {
      if (!res.ok) { crudFail(tr("Delete nahi ho saka."), serverReason(res)); return; }
      txns = txns.filter(function (x) { return x.id !== id; });
      saveCache(); // v86: cache base bhi foran saaf — delta merge row wapas na laye
      renderAll(); openAdminUser(adminCurrentUser.id);
      setAdminUserMsg(tr("Record hamesha ke liye delete ho gaya."), true); confirmRecordSaved(tr("Record delete ho gaya!"), fmtRs(t.amount));
    }).catch(function (e) { crudFail(tr("Record delete nahi ho saka."), String(e && e.message || e)); });
  }
  function openAdminUser(id) {
    if (!isAdmin()) return;
    var u = null;
    adminUsers.forEach(function (x) { if (x.id === id) u = x; });
    if (!u) return;
    adminCurrentUser = u;
    $("adminUserTitle").textContent = u.name || u.email;
    $("adminUserBadges").innerHTML = (u.id === myId() ? '<span class="badge-admin">Admin (you)</span> ' : '') +
      (u.blocked ? '<span class="badge-blocked">Blocked</span>' : '<span class="badge-admin">Active</span>');
    $("adminUserEmail").textContent = u.email || "—";
    $("adminUserPhone").textContent = u.phone || "—";
    $("adminUserJoined").textContent = fmtDate(u.created_at);
    $("adminUserId").textContent = u.id;
    $("adminEditName").value = u.name || "";
    $("adminEditPhone").value = u.phone || "";
    $("adminEditBox").hidden = true;
    $("adminPassBox").hidden = true;
    $("adminNewPass1").value = "";
    $("adminNewPass2").value = "";
    setAdminEditMsg("");
    setAdminPassMsg("");
    setAdminUserMsg("");
    $("adminBlockBtn").textContent = u.blocked ? "Unblock" : "Block";
    var mine = txns.filter(function (t) { return t.payer_id === u.id || t.receiver_id === u.id; });
    var givenMinor = 0, takenMinor = 0;
    mine.forEach(function (t) {
      var a = moneyToMinor(t.amount);
      if (t.payer_id === u.id) givenMinor += a;
      if (t.receiver_id === u.id) takenMinor += a;
    });
    var given = moneyFromMinor(givenMinor), taken = moneyFromMinor(takenMinor);
    var net = moneyFromMinor(givenMinor - takenMinor);
    $("adminUserSummary").innerHTML =
      tr('<div class="sum-card"><span class="sum-label">Diye</span><strong>') + esc(fmtRs(given)) + '</strong></div>' +
      tr('<div class="sum-card"><span class="sum-label">Liye</span><strong>') + esc(fmtRs(taken)) + '</strong></div>' +
      tr('<div class="sum-card net"><span class="sum-label">Net (diye − liye)</span><strong>') + esc(fmtRs(net)) + '</strong></div>';
    adminHiddenStatusLoaded = false;
    renderAdminUserTxnRows(u, mine);
    sb("rpc/admin_list_txn_hides", { method: "POST", body: {} }).then(function (res) {
      if (!res.ok) return;
      adminHiddenByTxn = {};
      (res.body || []).forEach(function (row) { if (!adminHiddenByTxn[row.txn_id]) adminHiddenByTxn[row.txn_id] = []; adminHiddenByTxn[row.txn_id].push(row.user_name || row.user_id); });
      adminHiddenStatusLoaded = true;
      if (adminCurrentUser && adminCurrentUser.id === u.id) renderAdminUserTxnRows(u, mine);
    }).catch(function () {});
    showView("adminUser");
  }
  function saveAdminEdit() {
    if (!isAdmin() || !adminCurrentUser) return;
    var name = $("adminEditName").value.trim();
    var phone = $("adminEditPhone").value.trim();
    if (!name) { setAdminEditMsg(tr("Naam khaali nahi ho sakta."), false); return; }
    var btn = $("adminEditSaveBtn");
    btn.disabled = true;
    var prevName = adminCurrentUser.name, prevPhone = adminCurrentUser.phone;
    adminCurrentUser.name = name; adminCurrentUser.phone = phone || null;
    $("adminUserTitle").textContent = name; $("adminUserPhone").textContent = phone || "—";
    renderAdminUserList();
    sb("rpc/admin_update_user", { method: "POST", body: { p_target: adminCurrentUser.id, p_name: name, p_phone: phone } })
      .then(function (res) {
        if (btn) btn.disabled = false;
        if (!res.ok) { adminCurrentUser.name = prevName; adminCurrentUser.phone = prevPhone;
          $("adminUserTitle").textContent = prevName || ""; $("adminUserPhone").textContent = prevPhone || "—"; renderAdminUserList();
          setAdminEditMsg(tr("Update nahi hua") + (serverReason(res) ? " — " + serverReason(res) : ""), false); return; }
        setAdminEditMsg(tr("User update ho gaya."), true);
        confirmRecordSaved(tr("User update ho gaya!"), name);
      }).catch(function () { if (btn) btn.disabled = false;
        adminCurrentUser.name = prevName; adminCurrentUser.phone = prevPhone;
        $("adminUserTitle").textContent = prevName || ""; $("adminUserPhone").textContent = prevPhone || "—"; renderAdminUserList();
        setAdminEditMsg(tr("Internet connection nahi mil raha. Dobara koshish karein."), false); });
  }
  function saveAdminPass() {
    if (!isAdmin() || !adminCurrentUser) return;
    var p1 = $("adminNewPass1").value;
    var p2 = $("adminNewPass2").value;
    if (!p1 || p1.length < 8) { setAdminPassMsg(tr("Password kam se kam 8 harf ka ho."), false); return; }
    if (p1 !== p2) { setAdminPassMsg("Dono password aik jaise hon.", false); return; }
    var btn = $("adminPassSaveBtn");
    btn.disabled = true;
    sb("rpc/admin_set_user_password", { method: "POST", body: { p_target: adminCurrentUser.id, p_password: p1 } })
      .then(function (res) {
        if (btn) btn.disabled = false;
        if (!res.ok) { setAdminPassMsg(tr("Password nahi badla") + (serverReason(res) ? " — " + serverReason(res) : ""), false); return; }
        $("adminNewPass1").value = "";
        $("adminNewPass2").value = "";
        setAdminPassMsg(tr("Password badal gaya — user naye password se login kar sakta hai."), true); confirmRecordSaved(tr("Password badal gaya!"), adminCurrentUser.email || "");
      }).catch(function () { if (btn) btn.disabled = false; setAdminPassMsg(tr("Internet connection nahi mil raha. Dobara koshish karein."), false); });
  }
  async function toggleAdminBlock() {
    if (!isAdmin() || !adminCurrentUser) return;
    var u = adminCurrentUser;
    if (u.id === myId()) { setAdminUserMsg(tr("Khud ko block nahi kar sakte."), false); return; }
    var blocking = !u.blocked;
    if (blocking) { if (!(await appConfirmDouble("'" + (u.name || u.email) + tr("' — BLOCK karein?\n\nWo dobara login nahi kar sakega (un ka data mehfooz rahega).")))) return; }
    else if (!(await appConfirm("'" + (u.name || u.email) + tr("' — UNBLOCK karein?")))) return;
    // v262 optimistic block/unblock — fail par rollback.
    u.blocked = blocking;
    $("adminBlockBtn").textContent = blocking ? "Unblock" : "Block";
    $("adminUserBadges").innerHTML = (u.id === myId() ? '<span class="badge-admin">Admin (you)</span> ' : '') +
      (blocking ? '<span class="badge-blocked">Blocked</span>' : '<span class="badge-admin">Active</span>');
    renderAdminDashboard(); updateAdminTabCounts();
    confirmRecordSaved(blocking ? tr("User block ho gaya!") : tr("User unblock ho gaya!"), u.name || u.email || "");
    sb("rpc/admin_set_user_blocked", { method: "POST", body: { p_target: u.id, p_blocked: blocking } })
      .then(function (res) {
        if (!res.ok) { u.blocked = !blocking; $("adminBlockBtn").textContent = blocking ? "Block" : "Unblock";
          $("adminUserBadges").innerHTML = (blocking ? '<span class="badge-admin">Active</span>' : '<span class="badge-blocked">Blocked</span>');
          renderAdminDashboard(); updateAdminTabCounts();
          crudFail(tr("Block update nahi hua — status wapas kar diya."), serverReason(res)); return; }
        setAdminUserMsg(blocking ? tr("User block ho gaya — ab login nahi kar sakega.") : tr("User unblock ho gaya."), true);
      }).catch(function () { u.blocked = !blocking; renderAdminDashboard(); updateAdminTabCounts();
        setAdminUserMsg(tr("Internet connection nahi mil raha. Dobara koshish karein."), false); });
  }

  // v93: list se seedha Block/Unblock — detail khole baghair. Wahi RPC +
  // wahi confirm jo detail view (toggleAdminBlock) use karta hai.
  async function blockUserById(id) {
    if (!isAdmin()) return;
    var u = null;
    adminUsers.forEach(function (x) { if (x.id === id) u = x; });
    if (!u || u.id === myId()) return; // khud ko block nahi kar sakte
    var blocking = !u.blocked;
    if (blocking) { if (!(await appConfirmDouble("'" + (u.name || u.email) + tr("' — BLOCK karein?\n\nWo dobara login nahi kar sakega (un ka data mehfooz rahega).")))) return; }
    else if (!(await appConfirm("'" + (u.name || u.email) + tr("' — UNBLOCK karein?")))) return;
    // v262 optimistic (list se) — fail par rollback.
    u.blocked = blocking; renderAdminDashboard(); updateAdminTabCounts();
    confirmRecordSaved(blocking ? tr("User block ho gaya!") : tr("User unblock ho gaya!"), u.name || u.email || "");
    sb("rpc/admin_set_user_blocked", { method: "POST", body: { p_target: u.id, p_blocked: blocking } })
      .then(function (res) {
        if (!res.ok) { u.blocked = !blocking; renderAdminDashboard(); updateAdminTabCounts();
          crudFail(tr("Block update nahi hua — status wapas kar diya."), serverReason(res)); return; }
        renderAdminUserList();
        if (adminCurrentUser && adminCurrentUser.id === id) {
          adminCurrentUser.blocked = blocking;
          $("adminBlockBtn").textContent = blocking ? "Unblock" : "Block";
          $("adminUserBadges").innerHTML = (id === myId() ? '<span class="badge-admin">Admin (you)</span> ' : '') +
            (blocking ? '<span class="badge-blocked">Blocked</span>' : '<span class="badge-admin">Active</span>');
        }
        setAdminMsg(blocking ? tr("User block ho gaya — ab login nahi kar sakega.") : tr("User unblock ho gaya."), true);
      }).catch(function () { u.blocked = !blocking; renderAdminDashboard(); updateAdminTabCounts();
        setAdminMsg(tr("Internet connection nahi mil raha. Dobara koshish karein."), false); });
  }

  function setAdminSetMsg(text, ok) {
    var el = $("adminSetMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function saveAdminSet() {
    if (!isAdmin() || !adminCurrentUser) return;
    var amount = parseFloat($("adminSetAmount").value);
    if (!amount || amount <= 0) { setAdminSetMsg(tr("Raqam 0 se zyada honi chahiye."), false); return; }
    if (amount > 10000000) { setAdminSetMsg(tr("Raqam Rs 10,000,000 se zyada nahi ho sakti."), false); return; }
    amount = roundRs(amount); // v209: poora rupee
    var dir = (document.querySelector('input[name="adminSetDir"]:checked') || {}).value || "take";
    var note = ($("adminSetNote").value.trim() || "Admin ne raqam set ki").slice(0, 500);
    var me = myId();
    var u = adminCurrentUser;
    var body = {
      payer_id: dir === "take" ? u.id : me,
      receiver_id: dir === "take" ? me : u.id,
      amount: amount, note: note, txn_date: todayLocal(), created_by: me, workspace_id: currentWorkspaceId
    };
    var btn = $("adminSetSaveBtn");
    btn.disabled = true;
    sb("khata_transactions", { method: "POST", prefer: "return=representation", body: body })
      .then(function (res) {
        if (btn) btn.disabled = false;
        if (!res.ok) { setAdminSetMsg(tr("Raqam set nahi hui — dobara try karein."), false); return; }
        var created = res.body && res.body[0];
        if (created) {
          triggerPush(u.id, "Admin ne record add kiya", notifBodyFor(created, u.id), created.id, "admin");
          txns.unshift(created);
        }
        $("adminSetAmount").value = "";
        $("adminSetNote").value = "";
        setAdminSetMsg(tr("Raqam set ho gayi!"), true);
        saveCache(); renderAll(); openAdminUser(u.id);
      }).catch(function () { if (btn) btn.disabled = false; setAdminSetMsg(tr("Internet connection nahi mil raha. Dobara koshish karein."), false); });
  }

  function renderMonthStats() {
    var el = $("monthStats");
    if (!visibleTxns().length) { el.hidden = true; return; }
    var s = monthStats(); // v69: computation shared with the share sheet
    el.hidden = false;
    el.innerHTML =
      tr('<div class="khata-stat-head"><span class="khata-stat-icon" aria-hidden="true">📅</span><div><strong>Is mahine ka hisaab</strong><small>') + esc(s.label) + '</small></div></div>' +
      '<div class="khata-stat-grid">' +
        tr('<div class="khata-stat-cell is-given"><span>Diye</span><strong>') + esc(fmtRs(s.given)) + '</strong></div>' +
        tr('<div class="khata-stat-cell is-taken"><span>Liye</span><strong>') + esc(fmtRs(s.taken)) + '</strong></div>' +
        '<div class="khata-stat-cell"><span>Records</span><strong>' + s.count + '</strong></div>' +
      '</div>';
  }

  function renderInsights() {
    var el = $("insightStats");
    var me = myId();
    var mine = balanceTxns().filter(function (t) { return t.payer_id === me || t.receiver_id === me; });
    if (!mine.length) { el.hidden = true; return; }
    var biggest = mine[0], totalMinor = 0;
    var counts = {};
    mine.forEach(function (t) {
      var a = moneyToMinor(t.amount);
      totalMinor += a;
      if (a > moneyToMinor(biggest.amount)) biggest = t;
      var other = t.payer_id === me ? t.receiver_id : t.payer_id;
      counts[other] = (counts[other] || 0) + 1;
    });
    var topId = null, topN = 0;
    Object.keys(counts).forEach(function (id) { if (counts[id] > topN) { topN = counts[id]; topId = id; } });
    var avg = moneyFromMinor(Math.round(totalMinor / mine.length));
    el.hidden = false;
    el.innerHTML =
      tr('<div class="khata-stat-head"><span class="khata-stat-icon" aria-hidden="true">📊</span><div><strong>Hisaab ki jhalak</strong><small>Aap ke tamam records</small></div></div>') +
      '<div class="khata-insight-grid">' +
        tr('<div class="khata-insight-cell"><span>Sab se bara record</span><strong>') + esc(fmtRs(biggest.amount)) + '</strong><small>' + esc(biggest.note || tr("Detail nahi")) + ' · ' + esc(fmtDate(biggest.txn_date)) + '</small></div>' +
        tr('<div class="khata-insight-cell"><span>Sab se zyada len-den</span><strong>') + esc(profileName(topId) || "—") + '</strong><small>' + topN + ' dafa</small></div>' +
        tr('<div class="khata-insight-cell"><span>Aosat raqam</span><strong>') + esc(fmtRs(avg)) + tr('</strong><small>Har record ki average</small></div>') +
      '</div>';
  }

  function fillMyPhone() {
    var me = null;
    profiles.forEach(function (p) { if (p.id === myId()) me = p; });
    myPhone = (me && me.phone) || "";
    var input = $("myPhone");
    if (input && document.activeElement !== input) input.value = myPhone;
  }

  /* ---------- profile edit (v23: user apni profile khud A to Z badal sakta hai) ---------- */
  var pendingAvatarFile = null;
  var removeAvatar = false;
  function myProfile() {
    var me = null;
    profiles.forEach(function (p) { if (p.id === myId()) me = p; });
    return me;
  }
  // v24.4: tooti/khali pic par initials fallback — kabhi toota image icon na
  // dikhe (header, account card, person detail, DOST list — har jagah).
  function avatarHtml(url, initial) {
    var ini = initial || "?";
    // v82: CSP — inline onerror attribute hata diya; fallback data-fallback
    // par hai, document-level error listener (capture) img ko initial se badalta hai
    if (url) return '<img src="' + esc(url) + '" alt="" data-fallback="' + esc(ini) + '">';
    return esc(ini);
  }
  document.addEventListener("error", function (e) {
    var t = e.target;
    if (t && t.tagName === "IMG" && t.getAttribute && t.getAttribute("data-fallback") != null) {
      var ini = t.getAttribute("data-fallback");
      if (t.parentNode) t.parentNode.replaceChild(document.createTextNode(ini), t);
    }
  }, true); // capture — img error events bubble nahi karte
  function setAvatarEl(el, url, initial) {
    if (!el) return;
    el.innerHTML = avatarHtml(url, initial);
  }
  // Auth user_metadata sync (GoTrue PUT /auth/v1/user, data = user_metadata).
  function updateUserMeta(data) {
    return fetch(API + "/auth/v1/user", {
      method: "PUT",
      headers: { "apikey": ANON, "Authorization": "Bearer " + authToken(), "Content-Type": "application/json" },
      body: JSON.stringify({ data: data })
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; })
        .catch(function () { return { ok: r.ok, status: r.status, body: null }; });
    });
  }
  function fillProfileForm() {
    var me = myProfile();
    var meta = (session.user && session.user.user_metadata) || {};
    var name = (me && me.name) || meta.full_name || myName() || "";
    $("myNameInput").value = name;
    $("myUsername").value = (me && me.username) || "";
    $("myEmailView").value = (session.user && session.user.email) || "";
    if ($("myPhone") && document.activeElement !== $("myPhone")) $("myPhone").value = myPhone || (me && me.phone) || "";
    // v144: role (custom dropdown — cdSync label taaza kare) + address.
    var roleSel = $("myRole");
    if (roleSel) { roleSel.value = (me && me.business_role) || ""; cdSync(roleSel); }
    if ($("myAddress")) $("myAddress").value = (me && me.address) || "";
    // v148: business name + bio (proper profile).
    if ($("myBizName")) $("myBizName").value = (me && me.business_name) || "";
    if ($("myBio")) $("myBio").value = (me && me.bio) || "";
    pendingAvatarFile = null; removeAvatar = false;
    if ($("profilePicInput")) $("profilePicInput").value = "";
    var initial = (name || "?").trim().charAt(0).toUpperCase() || "?";
    setAvatarEl($("profilePicPreview"), me && me.avatar_url, initial);
    $("removePicBtn").hidden = !(me && me.avatar_url);
    setPhoneMsg("");
  }
  function downscaleImage(file) {
    // Phone photos 5MB+ hote hain — 512px JPEG (0.85) bana kar upload tez + sasta.
    // Canvas na mile (purana browser) to original file hi upload hogi.
    return new Promise(function (resolve) {
      try {
        var img = new Image();
        var url = URL.createObjectURL(file);
        img.onload = function () {
          try {
            var max = 512;
            var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
            if (!w || !h) { URL.revokeObjectURL(url); resolve(file); return; }
            var s = Math.min(1, max / Math.max(w, h));
            var cw = Math.max(1, Math.round(w * s)), ch = Math.max(1, Math.round(h * s));
            var cv = document.createElement("canvas");
            cv.width = cw; cv.height = ch;
            var ctx = cv.getContext("2d");
            if (!ctx) { URL.revokeObjectURL(url); resolve(file); return; }
            ctx.drawImage(img, 0, 0, cw, ch);
            URL.revokeObjectURL(url);
            if (cv.toBlob) cv.toBlob(function (b) { resolve(b || file); }, "image/jpeg", 0.85);
            else resolve(file);
          } catch (e) { try { URL.revokeObjectURL(url); } catch (e2) {} resolve(file); }
        };
        img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) {} resolve(file); };
        img.src = url;
      } catch (e) { resolve(file); }
    });
  }
  // v24.11: access token 1 ghante ka hota hai. Save se pehle check karein —
  // expired ho to refresh_token se naya lein (authValidate wala flow);
  // refresh na ho to false (caller dobara login ka message dikhaye).
  function ensureFreshToken() {
    if (!session || !session.access_token) return Promise.resolve(false);
    var expMs = Number(session.expires_at) || 0;
    if (expMs && expMs < 1e12) expMs *= 1000; // GoTrue expires_at seconds mein deta hai
    if (expMs && expMs - Date.now() > 60000) return Promise.resolve(true);
    if (!session.refresh_token) {
      // Expiry unknown aur refresh ka rasta nahi — save try karein, 401 par
      // dobara-login ka message aayega (token shayad abhi valid ho).
      return Promise.resolve(!expMs);
    }
    return authCall("/token?grant_type=refresh_token", { refresh_token: session.refresh_token })
      .then(function (res) {
        if (res.ok && res.body && res.body.access_token) {
          if (!res.body.user && session.user) res.body.user = session.user;
          saveSession(res.body);
          return true;
        }
        return false;
      });
    // NOTE: yahan .catch nahi — refresh ka network throw caller tak jaye
    // (saveProfile ka isNetErr mapping), taake network failure kabhi
    // "session khatam" na dikhe.
  }
  function isNetErr(e) {
    return !!e && (e.name === "TypeError" || e.message === "request-timeout" || /failed to fetch|networkerror|network request failed|load failed|network offline/i.test(String(e.message || "")));
  }
  function isTransientResponse(res) {
    return !!res && (res.status === 408 || res.status === 429 || res.status >= 500);
  }
  function saveErrDetail(res) {
    // Server ne save kyun mana kiya — asal wajah dikhao, sirf
    // "dobara try karein" nahi (v68: Personal save ka 403 isi liye
    // ghanton chhupa raha).
    var m = res && res.body && (res.body.message || res.body.error);
    m = m ? String(m).slice(0, 120) : "";
    return m ? ": " + m : "";
  }
  function markConnectionIssue() {
    // v68: server ne jawab de diya (408/429/5xx) = internet maujood hai,
    // is liye offlineMode NAHI lagate — pehle yehi ghalat badge
    // "Internet nahi hai" lagata tha. Sirf pending count update karo;
    // record waise bhi outbox mein queue ho jata hai.
    renderOffline();
  }
  // v24.11: network throw par aik dafa retry (upload + PATCH dono idempotent
  // hain — upload path pehle se fixed hai, PATCH/upsert dobara safe hai).
  function withNetRetry(fn, triesLeft) {
    return fn().catch(function (e) {
      if (triesLeft > 0 && isNetErr(e)) return withNetRetry(fn, triesLeft - 1);
      throw e;
    });
  }

  function uploadAvatar(file, path) {
    return downscaleImage(file).then(function (blob) {
      path = path || (myId() + "/" + Date.now() + ".jpg");
      return fetch(API + "/storage/v1/object/avatars/" + path, {
        method: "POST",
        headers: { "apikey": ANON, "Authorization": "Bearer " + authToken(), "Content-Type": "image/jpeg", "x-upsert": "true" },
        body: blob
      }).then(function (r) {
        if (!r.ok) throw new Error("upload failed " + r.status);
        return API + "/storage/v1/object/public/avatars/" + path;
      });
    });
  }
  // ---------- v159: profile pic crop editor ----------
  // Photo chunte hi khulta hai — zoom in/out + drag + square crop, gol
  // mask hi preview hai (andar wala hissa avatar banta hai). Save sirf
  // crop stage karta hai (pendingAvatarFile = cropped 512px JPEG blob);
  // asal upload "Profile save karein" se hota hai (pehle jaisa flow).
  // Math pure hai (harness se test hoti hai): cover-fit + clamp + source rect.
  function cropCoverScale(imgW, imgH, area) {
    if (!imgW || !imgH || !area) return 1;
    return Math.max(area / imgW, area / imgH);
  }
  function cropClampOffset(x, y, dispW, dispH, area) {
    var mx = Math.max(0, (dispW - area) / 2), my = Math.max(0, (dispH - area) / 2);
    return { x: Math.max(-mx, Math.min(mx, x)), y: Math.max(-my, Math.min(my, y)) };
  }
  function cropSourceRect(imgW, imgH, area, scale, x, y) {
    var base = cropCoverScale(imgW, imgH, area);
    var k = base * scale;
    var dw = imgW * k, dh = imgH * k;
    var c = cropClampOffset(x, y, dw, dh, area);
    var left = (area - dw) / 2 + c.x, top = (area - dh) / 2 + c.y;
    return { sx: (0 - left) / k, sy: (0 - top) / k, s: area / k, dw: dw, dh: dh, x: c.x, y: c.y };
  }
  var cropState = null; // { dataUrl, fileName, natW, natH, scale, x, y }
  function cropAreaSize() { var a = $("cropArea"); return a ? (a.clientWidth || 300) : 300; }
  function cropApply() {
    if (!cropState || !cropState.natW) return;
    var img = $("cropImg"); if (!img) return;
    var area = cropAreaSize();
    var base = cropCoverScale(cropState.natW, cropState.natH, area);
    var r = cropSourceRect(cropState.natW, cropState.natH, area, cropState.scale, cropState.x, cropState.y);
    cropState.x = r.x; cropState.y = r.y;
    img.style.width = (cropState.natW * base) + "px";
    img.style.height = (cropState.natH * base) + "px";
    img.style.transform = "translate(-50%,-50%) translate(" + r.x + "px," + r.y + "px) scale(" + cropState.scale + ")";
    var zr = $("cropZoomRange"); if (zr) zr.value = String(Math.round(cropState.scale * 100));
  }
  function cropSetScale(s) {
    if (!cropState) return;
    cropState.scale = Math.max(1, Math.min(3, s));
    cropApply();
  }
  function openCropEditor(dataUrl, fileName) {
    var ov = $("cropOverlay"), img = $("cropImg");
    if (!ov || !img) return false;
    cropState = { dataUrl: dataUrl, fileName: fileName || "avatar.jpg", natW: 0, natH: 0, scale: 1, x: 0, y: 0 };
    img.onload = function () {
      if (!cropState) return;
      cropState.natW = img.naturalWidth || img.width || 0;
      cropState.natH = img.naturalHeight || img.height || 0;
      if (!cropState.natW || !cropState.natH) { closeCropEditor(); setPhoneMsg(tr("Photo load nahi hui — dobara try karein."), false); return; }
      cropState.scale = 1; cropState.x = 0; cropState.y = 0;
      cropApply();
    };
    img.onerror = function () { closeCropEditor(); setPhoneMsg(tr("Photo load nahi hui — dobara try karein."), false); };
    try { img.removeAttribute("src"); } catch (e) {}
    img.src = dataUrl;
    var wasHidden = ov.hidden;
    ov.hidden = false;
    document.body.classList.add("dialog-open");
    var cm = $("cropMsg"); if (cm) cm.textContent = "";
    if (wasHidden) backPush({ kind: "crop" }); // v213: back par editor band ho
    return true;
  }
  function closeCropEditor() {
    backRemoveKind("crop");
    var ov = $("cropOverlay"); if (ov) ov.hidden = true;
    document.body.classList.remove("dialog-open");
    cropState = null;
  }
  function cropExportCanvas() {
    if (!cropState || !cropState.natW) return null;
    var area = cropAreaSize();
    var r = cropSourceRect(cropState.natW, cropState.natH, area, cropState.scale, cropState.x, cropState.y);
    var cv = document.createElement("canvas");
    cv.width = 512; cv.height = 512;
    var g = cv.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, 512, 512); // v156: transparency safed, kaali nahi
    var img = $("cropImg");
    try { g.drawImage(img, r.sx, r.sy, r.s, r.s, 0, 0, 512, 512); } catch (e) { return null; }
    return cv;
  }
  function cropSave() {
    if (!cropState) return;
    var fileName = cropState.fileName;
    var cv = cropExportCanvas();
    if (!cv) { setPhoneMsg(tr("Photo load nahi hui — dobara try karein."), false); return; }
    var done = function (blob) {
      if (!blob) { setPhoneMsg(tr("Photo load nahi hui — dobara try karein."), false); return; }
      try { pendingAvatarFile = new File([blob], fileName, { type: "image/jpeg" }); }
      catch (e) { pendingAvatarFile = blob; }
      removeAvatar = false;
      try {
        var url = cv.toDataURL("image/jpeg", 0.85);
        var prev = $("profilePicPreview"); if (prev) prev.innerHTML = '<img src="' + esc(url) + '" alt="">';
      } catch (e) {}
      var rb = $("removePicBtn"); if (rb) rb.hidden = false;
      closeCropEditor();
      setPhoneMsg(tr("Crop tayyar hai — ab 'Profile save karein' dabayein."), true);
    };
    if (cv.toBlob) cv.toBlob(function (b) { done(b); }, "image/jpeg", 0.85);
    else {
      try {
        var parts = cv.toDataURL("image/jpeg", 0.85).split(","), bin = atob(parts[1]), arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        done(new Blob([arr], { type: "image/jpeg" }));
      } catch (e) { done(null); }
    }
  }
  function cropWireDrag() {
    var area = $("cropArea"); if (!area) return;
    var dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    area.addEventListener("pointerdown", function (e) {
      if (!cropState) return;
      dragging = true; sx = e.clientX; sy = e.clientY; ox = cropState.x; oy = cropState.y;
      area.classList.add("dragging");
      try { if (e.pointerId !== undefined) area.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    area.addEventListener("pointermove", function (e) {
      if (!dragging || !cropState) return;
      cropState.x = ox + (e.clientX - sx); cropState.y = oy + (e.clientY - sy);
      cropApply();
    });
    var end = function () { dragging = false; area.classList.remove("dragging"); };
    area.addEventListener("pointerup", end);
    area.addEventListener("pointercancel", end);
  }
  function saveProfile() {
    var name = $("myNameInput").value.trim();
    var username = $("myUsername").value.trim();
    var phone = $("myPhone").value.trim();
    var role = $("myRole") ? $("myRole").value : "";
    var address = $("myAddress") ? $("myAddress").value.trim() : "";
    var bizName = $("myBizName") ? $("myBizName").value.trim() : "";
    var bio = $("myBio") ? $("myBio").value.trim() : "";
    var ROLES = ["Businessman", "Supplier", "Customer", "Dealer"]; // v144: map popup badge
    if (!name) { setPhoneMsg(tr("Apna naam likhein."), false); return; }
    if (name.length > 80) { setPhoneMsg(tr("Naam 80 harf se zyada nahi ho sakta."), false); return; }
    if (username && !/^[A-Za-z0-9_.]{3,30}$/.test(username)) { setPhoneMsg(tr("Username 3–30 harf ka ho — sirf harf, number, _ aur . chalenge."), false); return; }
    if (phone && !normPhone(phone)) { setPhoneMsg(tr("Sahi phone number likhein (example: 0300 1234567)."), false); return; }
    if (role && ROLES.indexOf(role) === -1) { setPhoneMsg(tr("Role galat hai — list se chunein."), false); return; }
    if (address.length > 200) { setPhoneMsg(tr("Pata 200 harf se zyada nahi ho sakta."), false); return; }
    if (bizName.length > 80) { setPhoneMsg(tr("Business ka naam 80 harf se zyada nahi ho sakta."), false); return; }
    if (bio.length > 200) { setPhoneMsg(tr("Bio 200 harf se zyada nahi ho sakta."), false); return; }
    // v24.11: offline pre-check hata diya — navigator.onLine ka ghalat false
    // flag save rok deta tha jabke internet theek tha (yehi Toseef ke case
    // ka sab se likely cause hai: koi network call hue baghair hi "internet
    // check karein" dikh gaya). Ab seedha save try hota hai; network throw
    // par aik dafa retry, aur har failure ki ASLI wajah dikhai jati hai
    // (session khatam / permission / network) — 401/403 kabhi "internet"
    // ka message nahi banenge.
    var btn = $("savePhoneBtn");
    btn.disabled = true;
    setPhoneMsg(tr("Profile save ho rahi hai…"), true);
    // Upload path aik dafa banayein — retry par wahi path dobara use ho
    // (x-upsert se dobara upload safe hai).
    var avatarPath = pendingAvatarFile ? (myId() + "/" + Date.now() + ".jpg") : null;
    ensureFreshToken().then(function (fresh) {
      if (!fresh) throw new Error("session-expired");
      var doSave = function () {
        var checkUsername = username
          ? sb("khata_profiles?select=id&username=ilike." + encodeURIComponent(username.replace(/%/g, "\\%").replace(/_/g, "\\_")) + "&id=neq." + encodeURIComponent(myId()), {})
            .then(function (res) {
              if (res.ok && res.body && res.body.length) throw new Error("username-taken");
            })
          : Promise.resolve();
        return checkUsername.then(function () {
          if (pendingAvatarFile) return uploadAvatar(pendingAvatarFile, avatarPath);
          if (removeAvatar) return "__REMOVE__";
          return null;
        }).then(function (avatarUrl) {
          var body = { name: name, phone: phone || null, username: username || null, business_role: role || null, address: address || null, business_name: bizName || null, bio: bio || null };
          if (avatarUrl === "__REMOVE__") body.avatar_url = null;
          else if (avatarUrl) body.avatar_url = avatarUrl;
          // v148: DO-STEP retry — pehla 400 aam tor par sirf v148 columns
          // (business_name/bio) ki wajah se hota hai jab v144 migration
          // chali ho lekin v148 na chali ho; is liye pehle dobara try karo
          // sirf business_name/bio hata kar (role/address salamat — warna
          // role kabhi save hi na hota), phir bhi 400 ho to minimal body.
          var bizColsOk = true, roleColsOk = true;
          var patchOnce = function (b) {
            return sb("khata_profiles?id=eq." + encodeURIComponent(myId()), {
              method: "PATCH",
              prefer: "return=representation",
              body: b
            });
          };
          var withoutBiz = function () {
            var b = { name: name, phone: phone || null, username: username || null, business_role: role || null, address: address || null };
            if (avatarUrl === "__REMOVE__") b.avatar_url = null;
            else if (avatarUrl) b.avatar_url = avatarUrl;
            return b;
          };
          var minimalBody = function () {
            var b = { name: name, phone: phone || null, username: username || null };
            if (avatarUrl === "__REMOVE__") b.avatar_url = null;
            else if (avatarUrl) b.avatar_url = avatarUrl;
            return b;
          };
          return patchOnce(body).then(function (res) {
            if (!res.ok && res.status === 400) {
              bizColsOk = false;
              return patchOnce(withoutBiz());
            }
            return res;
          }).then(function (res) {
            if (!res.ok && res.status === 400) {
              roleColsOk = false;
              return patchOnce(minimalBody());
            }
            return res;
          }).then(function (res) {
            if (!res.ok) throw new Error("profile-save-failed " + res.status);
            if (res.body && res.body.length) return res.body[0];
            // No profile row exists — PATCH silently does nothing, so create it.
            var up = { id: myId(), name: name, email: (session.user && session.user.email) || "", phone: phone || null, username: username || null };
            if (roleColsOk) { up.business_role = role || null; up.address = address || null; }
            if (bizColsOk) { up.business_name = bizName || null; up.bio = bio || null; }
            if (body.avatar_url) up.avatar_url = body.avatar_url;
            return sb("khata_profiles?on_conflict=id", {
              method: "POST",
              prefer: "resolution=merge-duplicates,return=minimal",
              body: up
            }).then(function (res2) {
              if (!res2.ok) throw new Error("profile-save-failed " + res2.status);
              return up;
            });
          }).then(function (saved) {
            // Auth metadata bhi sync karein (header ka naam wahi se aata hai).
            return updateUserMeta({ full_name: name, phone: phone || "" }).then(function () { return saved; }, function () { return saved; });
          });
        });
      };
      return withNetRetry(doSave, 1);
    }).then(function (saved) {
      if (btn) btn.disabled = false;
      var me = myProfile();
      if (me) {
        me.name = name; me.phone = phone || null; me.username = username || null;
        if (saved && "avatar_url" in saved) me.avatar_url = saved.avatar_url;
        else if (removeAvatar) me.avatar_url = null;
        if (saved && "business_role" in saved) me.business_role = saved.business_role;
        if (saved && "address" in saved) me.address = saved.address;
        if (saved && "business_name" in saved) me.business_name = saved.business_name;
        if (saved && "bio" in saved) me.bio = saved.bio;
      }
      myPhone = phone;
      if (session.user) {
        session.user.user_metadata = session.user.user_metadata || {};
        session.user.user_metadata.full_name = name;
        session.user.user_metadata.phone = phone || "";
        saveSession(session);
      }
      pendingAvatarFile = null; removeAvatar = false;
      renderAccount(); renderPeople(); fillMyPhone();
      var initial = (name || "?").trim().charAt(0).toUpperCase() || "?";
      setAvatarEl($("profilePicPreview"), me && me.avatar_url, initial);
      $("removePicBtn").hidden = !(me && me.avatar_url);
      setPhoneMsg(tr("Profile save ho gaya! ✓"), true);
    }).catch(function (e) {
      if (btn) btn.disabled = false;
      var m = (e && e.message) || "";
      if (m === "username-taken") setPhoneMsg(tr("Ye username kisi aur ne liya hua hai — koi aur chunein."), false);
      // v24.11 (v24.5 wala saveReason pattern): 401/403 = session khatam —
      // kabhi "internet check karein" nahi; network throw = internet;
      // baaki = dobara try karein (bina internet ka ilzaam).
      else if (m === "session-expired" || /^profile-save-failed (401|403)/.test(m) || /^upload failed (401|403)/.test(m)) setPhoneMsg(tr("Session khatam ho gaya — dobara login karein."), false);
      else if (/^upload failed/.test(m)) setPhoneMsg(tr("Photo upload nahi hui — dobara try karein."), false);
      else if (isNetErr(e)) setPhoneMsg(tr("Internet se rabta nahi ho raha — dobara try karein."), false);
      else setPhoneMsg(tr("Profile save nahi hui — dobara try karein."), false);
    });
  }
  function setPhoneMsg(text, ok) {
    var el = $("phoneMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function setPeopleMsg(text, ok) {
    var el = $("peopleMsg");
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }

  /* ---------- Balance hide/show (v66) ---------- */
  // TOTAL BALANCE ke upar chhota eye button: tap karo to dono cardon ki
  // raqam chhup jati hai ("Rs ••••••") — aas-paas koi dekh raha ho to kaam
  // aata hai. Pasand is device par save rehti hai (localStorage), dobara
  // kholo to wahi haal milta hai. Sirf TOTAL BALANCE card chhupte hain;
  // DOST list ki raqam waisi hi dikhti hai.
  var BALANCE_HIDE_KEY = "easykhata_hide_balance";
  function balanceHidden() {
    try { return window.localStorage.getItem(BALANCE_HIDE_KEY) === "1"; } catch (e) { return false; }
  }
  function renderBalanceEye() {
    var btn = $("balanceEyeBtn");
    if (!btn) return;
    var hidden = balanceHidden();
    // v171: emoji (👁️/🙈) hata diya — button mein ab SVG eye / eye-off icon
    // hai; kaun sa dikhe, woh .is-hidden class tay karti hai (CSS).
    btn.classList.toggle("is-hidden", hidden);
    btn.setAttribute("aria-pressed", hidden ? "true" : "false");
    btn.setAttribute("aria-label", hidden ? "Balance dikhayein" : "Balance chhupayein");
    btn.title = hidden ? "Balance dikhayein" : "Balance chhupayein";
  }
  function toggleBalanceEye() {
    try { window.localStorage.setItem(BALANCE_HIDE_KEY, balanceHidden() ? "0" : "1"); } catch (e) {}
    renderBalanceEye();
    renderSummary();
    renderPeople(); // v76: eye DOST list ki raqam bhi chhupata/dikhata hai
  }

  function renderSummary() {
    // TOTAL BALANCE: two cards — what I have to receive (lene hain, green)
    // and what I have to give (dene hain, red). Per-person nets, not totals.
    var map = peopleMap();
    var toReceiveMinor = 0, toPayMinor = 0, rc = 0, pc = 0;
    Object.keys(map).forEach(function (id) {
      // v209: gintee aur jama dono gol rupay se — jo dikhta hai wahi gina jaye
      // (0.40 jaisi baaqi paisa na dost ginwaye na total mein aaye).
      var netRs = Math.round((map[id].givenMinor - map[id].takenMinor) / 100);
      if (netRs > 0) { toReceiveMinor += netRs * 100; rc++; }
      else if (netRs < 0) { toPayMinor += -netRs * 100; pc++; }
    });
    var hide = balanceHidden();
    $("sumReceive").textContent = hide ? "Rs ••••••" : fmtRs(moneyFromMinor(toReceiveMinor));
    $("sumReceiveCount").textContent = rc ? rc + (rc === 1 ? tr(" dost se") : tr(" doston se")) : tr("Koi nahi");
    $("sumPay").textContent = hide ? "Rs ••••••" : fmtRs(moneyFromMinor(toPayMinor));
    $("sumPayCount").textContent = pc ? pc + (pc === 1 ? tr(" dost ko") : tr(" doston ko")) : tr("Koi nahi");
    renderBalanceEye();
  }

  function personStats(id) {
    var givenMinor = 0, takenMinor = 0;
    balanceTxns().forEach(function (t) {
      var a = moneyToMinor(t.amount);
      if (t.payer_id === myId() && t.receiver_id === id) givenMinor += a;
      if (t.receiver_id === myId() && t.payer_id === id) takenMinor += a;
    });
    var given = moneyFromMinor(givenMinor), taken = moneyFromMinor(takenMinor);
    return { given: given, taken: taken, net: moneyFromMinor(givenMinor - takenMinor) }; // +: they owe me, -: I owe them
  }
  function latestTxnWith(id) {
    // Most recent record between me and this person (by date, then by creation time).
    var me = myId(), best = null;
    visibleTxns().forEach(function (t) {
      var mine = (t.payer_id === me && t.receiver_id === id) || (t.receiver_id === me && t.payer_id === id);
      if (!mine) return;
      if (!best) { best = t; return; }
      var d = String(t.txn_date || ""), bd = String(best.txn_date || "");
      if (d > bd || (d === bd && String(t.created_at || "") > String(best.created_at || ""))) best = t;
    });
    return best;
  }
  function latestTxn() {
    // Most recent record involving me (any person).
    var me = myId(), best = null;
    visibleTxns().forEach(function (t) {
      var mine = t.payer_id === me || t.receiver_id === me;
      if (!mine) return;
      if (!best) { best = t; return; }
      var d = String(t.txn_date || ""), bd = String(best.txn_date || "");
      if (d > bd || (d === bd && String(t.created_at || "") > String(best.created_at || ""))) best = t;
    });
    return best;
  }
  function latestLine(t) {
    // One line carrying the note written in the box (khana / cash / anything),
    // so it is shared with the balance. "" when there is no record.
    if (!t) return "";
    var dir = t.payer_id === myId() ? "I gave " : "I took ";
    return "Latest: " + (t.note || "Food") + " · " + dir + fmtRs(t.amount) + " · " + fmtDateLong(t.txn_date);
  }
  function personShareText(p) {
    var s = personStats(p.id);
    var netLine = s.net > 0 ? "Net: " + fmtRs(s.net) + " — you have to pay me."
      : s.net < 0 ? "Net: " + fmtRs(-s.net) + " — I have to pay you." : "Net: settled up — no balance.";
    var latest = latestLine(latestTxnWith(p.id));
    return "Easy Khata — Food Balance\n" +
      myName() + " & " + (p.name || p.email) + "\n\n" +
      "Debit (I gave): " + fmtRs(s.given) + "\n" +
      "Credit (I took): " + fmtRs(s.taken) + "\n\n" +
      netLine + "\n" +
      (latest ? "\n" + latest + "\n" : "") +
      "\nEasy Khata: " + APP_SHORT_URL;
  }
  function personShortText(p) {
    // WhatsApp message: SIRF current balance — koi Debit/Credit, koi Latest,
    // koi history nahi. Share button poora detailed message bhejta hai
    // (personShareText), WhatsApp sirf ye chhota balance message.
    var s = personStats(p.id);
    var head = "Hi " + (p.name || "") + ",\n\n";
    var line;
    if (s.net > 0) line = "As per Easy Khata, you have to pay me " + fmtRs(s.net) + " (food balance).";
    else if (s.net < 0) line = "As per Easy Khata, I have to pay you " + fmtRs(-s.net) + " (food balance).";
    else line = "As per Easy Khata, our food balance is settled up — no balance.";
    return head + line + "\n\n— " + myName() + "\nEasy Khata: " + APP_SHORT_URL;
  }
  function shareText(text) {
    if (navigator.share) return navigator.share({ text: text }).catch(function () {});
    return copyText(text).then(function () { setPeopleMsg(tr("Text copy ho gaya — WhatsApp ya kisi bhi app mein paste karein."), true); });
  }
  function findPerson(id) {
    var found = null;
    profiles.forEach(function (p) { if (p.id === id) found = p; });
    if (!found) myContacts.forEach(function (c) { if (c.id === id || c.linked_profile_id === id) found = c; }); // v154: linked row bhi naam deti hai
    return found;
  }
  function sharePerson(id) {
    var p = findPerson(id);
    if (!p) return;
    shareText(personShareText(p));
  }
  // v84: aik hi alert-box design — legacy confirmOverlay hata diya; sab
  // confirmations appDialog (app-styled, z-3000, blur backdrop) se hote hain.
  function askConfirm(title, text, okLabel, cb, cancelLabel) {
    appDialog(text, { mode: "confirm", title: title, okText: okLabel || tr("Confirm"), cancelText: cancelLabel || tr("Cancel") }).then(function (v) { if (v && cb) cb(); });
  }
  // v240: delete/destructive ke liye dohri confirmation (Boss order).
  function askDoubleConfirm(title, text, okLabel, cb, cancelLabel) {
    appConfirmDouble(text, { title: title, okText: okLabel || tr("Confirm"), cancelText: cancelLabel || tr("Cancel") })
      .then(function (v) { if (v && cb) cb(); });
  }
  function openWaLink(url) {
    // window.open often does nothing in a PWA — clicking a real link is more reliable.
    var a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); }, 500);
  }
  function openAppLink(scheme) {
    // v130: custom-scheme deep links (jazzcash://, easypaisa://) — naye tab mein
    // kholne se browser kaala khaali page dikhata hai (user ke screenshots).
    // Chhupa iframe sirf app kholne ki koshish karta hai; ye page wahin rehta hai.
    var f = document.createElement("iframe");
    f.style.display = "none";
    f.src = scheme;
    document.body.appendChild(f);
    setTimeout(function () { if (f.parentNode) f.parentNode.removeChild(f); }, 2000);
  }
  function remindPerson(id) {
    var p = findPerson(id);
    if (!p) return;
    var text = personShortText(p); // WhatsApp: sirf current balance (chhota message)
    var s = personStats(id);
    var real = false;
    profiles.forEach(function (x) { if (x.id === id) real = true; });
    if (p.phone && normPhone(p.phone)) {
      copyText(text).catch(function () {});
      openWaLink(waLink(p.phone, text));
      setPeopleMsg(tr("WhatsApp khul raha hai — agar na khule to text copy hai, WhatsApp mein paste karein."), true);
      if (real && s.net) triggerPush(id, myName() + tr(" ne yaad dilaya"), text, null, "remind"); // v224: server path (client insert RLS rokta tha)
      return;
    }
    copyText(text).then(function () {
      setPeopleMsg(tr("Is dost ka WhatsApp number nahi hai — reminder text copy ho gaya, khud bhej dein."), true);
      if (real && s.net) triggerPush(id, myName() + tr(" ne yaad dilaya"), text, null, "remind"); // v224: server path (client insert RLS rokta tha)
    }).catch(function () {
      setPeopleMsg(tr("Copy nahi hua — number save karein ya text khud likh kar bhej dein."), false);
    });
  }
  // v198: chhota toast (neeche, khud ghaib) — bell ki confirmation ke liye.
  var appToastTimer = null;
  function showAppToast(msg) {
    var el = $("appToast");
    if (!el) return;
    el.textContent = msg || "";
    el.hidden = false;
    if (appToastTimer) clearTimeout(appToastTimer);
    appToastTimer = setTimeout(function () { el.hidden = true; }, 2600);
  }
  // v240: delete ke baad Undo toast — galti ho jaye to kuch seconds ke
  // andar "Wapis lao" dabane se entry restore ho jati hai (Boss order).
  function showUndoToast(msg, undoLabel, onUndo) {
    var el = $("appToast");
    if (!el) return;
    el.textContent = "";
    var span = document.createElement("span");
    span.textContent = msg || "";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "app-toast-undo";
    btn.textContent = undoLabel || tr("Wapis lao");
    btn.addEventListener("click", function () {
      if (appToastTimer) clearTimeout(appToastTimer);
      el.hidden = true;
      if (onUndo) onUndo();
    });
    el.appendChild(span);
    el.appendChild(btn);
    el.hidden = false;
    if (appToastTimer) clearTimeout(appToastTimer);
    appToastTimer = setTimeout(function () { el.hidden = true; }, 8000);
  }
  // v199: ghanti ab server se bhejti hai — POST /api/notify
  // {kind:"remind"} (service-role key se row insert + push). v198 ka
  // client-side sb() insert RLS ne roka tha ("Notification nahi ja saki"),
  // aur triggerPush(null txn) par /api/notify 400 deta tha — dono ab
  // theek hain: khuli app ko foran popup (Realtime + loadNotifs), band
  // app ko FCM push + row. Bell bhejte waqt disabled rehti hai
  // (double-tap se duplicate nahi); server ki anti-spam (unread reminder
  // ho to already_sent) bhi lagti hai.
  function sendDetailBellNotif() {
    var id = detailPersonId;
    if (!id) return;
    if (guestMode) { appDialog(tr("Login karein — guest mode mein notification nahi bhej sakte."), { mode: "notice", title: tr("Yaad dilayein") }); return; }
    var real = false;
    profiles.forEach(function (x) { if (x.id === id) real = true; });
    if (!real) { appDialog(tr("Is dost ka Easy Khata account link nahi hai — notification nahi ja sakti. Unhein app ka link bhej dein taake woh join karein."), { mode: "notice", title: tr("Yaad dilayein") }); return; }
    var s = personStats(id);
    if (!s.net) { appDialog(tr("Hisaab barabar hai — yaad dilane ke liye koi baaqi rakam nahi."), { mode: "notice", title: tr("Yaad dilayein") }); return; }
    var btn = $("detailBellBtn");
    if (btn && btn.disabled) return; // double-tap guard
    if (btn) btn.disabled = true;
    var text = autoRemindTextFor(id, s.net);
    if (!session || !session.access_token) { if (btn) if (btn) btn.disabled = false; showAppToast(tr("Notification nahi ja saki — dobara try karein")); return; }
    fetch(notifyApiUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
      body: JSON.stringify({ kind: "remind", recipientId: id, title: myName() + tr(" ne yaad dilaya"), body: text })
    }).then(function (res) {
      return res.json().then(function (b) { return { ok: res.ok, body: b || {} }; }).catch(function () { return { ok: res.ok, body: {} }; });
    }).then(function (r) {
      if (btn) if (btn) btn.disabled = false;
      if (r.ok && r.body && r.body.reason === "already_sent") showAppToast(tr("Pehle se aik yaad-dihani bheji hui hai"));
      else if (r.ok && r.body && (r.body.sent > 0 || r.body.reason === "sent")) showAppToast(tr("Notification bhej di gayi"));
      else showAppToast(tr("Notification nahi ja saki — dobara try karein"));
    }).catch(function () {
      if (btn) if (btn) btn.disabled = false;
      showAppToast(tr("Notification nahi ja saki — dobara try karein"));
    });
  }
  // v180: auto yaad-dihani (Boss order 25 Nov 14:33 PKT).
  // Boot par (loadAll ke baad, aik dafa): jin doston ka udhaar baaqi hai,
  // un mein se jin ki random muddat (1-3 din) poori ho gayi — un ko
  // notification + push, aur mujhe aik popup mein list. Guest mein sirf
  // popup (push ke liye login + asli profile chahiye). Har dost ko baar
  // baar nahi — aik dafa bhejne ke baad agli random muddat set ho jati hai.
  // Server (kind remind) khud anti-spam karta hai (unread reminder ho to skip).
  var AUTO_REMIND_STATE_KEY = "easykhata_autoremind_v1";
  var autoRemindRan = false;
  function autoRemindStateKey() { return AUTO_REMIND_STATE_KEY + "_ws_" + (currentWorkspaceId || "default"); }
  function autoRemindLoadState() {
    try { return JSON.parse(window.localStorage.getItem(autoRemindStateKey()) || "{}") || {}; } catch (e) { return {}; }
  }
  function autoRemindSaveState(s) {
    try { window.localStorage.setItem(autoRemindStateKey(), JSON.stringify(s || {})); } catch (e) {}
  }
  // Pure: due list + nayi state. rand: 0..1 (test ke liye injectable).
  function autoRemindDue(nets, state, nowMs, rand) {
    var due = [];
    var next = {};
    var i;
    for (i = 0; i < nets.length; i++) {
      var id = nets[i].id, net = nets[i].net;
      if (!net) continue;
      var rec = (state && state[id]) || {};
      if (rec.next && nowMs < rec.next) { next[id] = rec; continue; }
      due.push({ id: id, net: net });
      var gapDays = 1 + (rand == null ? Math.random() : rand) * 2;
      next[id] = { last: nowMs, next: nowMs + Math.round(gapDays * 24 * 3600 * 1000) };
    }
    return { due: due, state: next };
  }
  function autoRemindTextFor(id, net) {
    // net > 0: dost ko mujhe dene hain. net < 0: mujhe dost ko dene hain.
    var amt = fmtRs(Math.abs(net));
    if (net > 0) return tr("Aap ko ") + myName() + tr(" ko ") + amt + tr(" dene hain — Easy Khata par hisaab dekhein.");
    return myName() + tr(" ne aap ko ") + amt + tr(" dene hain — Easy Khata par hisaab dekhein.");
  }
  function autoRemindMyLine(id, net) {
    var name = profileName(id);
    var amt = fmtRs(Math.abs(net));
    if (net > 0) return name + " se " + amt + tr(" lene hain");
    return name + " ko " + amt + tr(" dene hain");
  }
  // v194: popup ek waqt par SIRF aik shakhs dikhata hai — har user ka
  // alag reminder (Boss order 2 Dec 19:30 PKT: "Har user ka alag alag
  // reminder ho, pop-up ho"). Counter "1 / 3" + "Agla" button se agle
  // shakhs par jao; aakhri par "Theek hai" se band hota hai. X / ESC /
  // backdrop se band karna v190 jaisa hi hai.
  var autoRemindRows = [], autoRemindIdx = 0;
  function renderAutoRemindCurrent() {
    var list = $("autoRemindList"); if (!list) return;
    var r = autoRemindRows[autoRemindIdx];
    if (!r) { hideAutoRemindPopup(); return; }
    list.innerHTML = '<button type="button" class="remind-row" data-remind-person="' + esc(r.id) + '"><span>' + esc(r.line) + '</span><span class="remind-row-go">›</span></button>';
    var counter = $("autoRemindCounter");
    if (counter) counter.textContent = autoRemindRows.length > 1 ? ((autoRemindIdx + 1) + " / " + autoRemindRows.length) : "";
    var ok = $("autoRemindOkBtn");
    if (ok) ok.textContent = autoRemindIdx < autoRemindRows.length - 1 ? tr("Agla") : tr("Theek hai");
  }
  function autoRemindOkNext() {
    if (autoRemindIdx < autoRemindRows.length - 1) { autoRemindIdx++; renderAutoRemindCurrent(); return; }
    hideAutoRemindPopup();
  }
  function showAutoRemindPopup(rows) {
    var ov = $("autoRemindOverlay"); if (!ov) return;
    // v190: koi aur dialog khula ho (PIN lock, save popup...) to is dafa na
    // dikhao — peeche chhupa popup bekaar hai; agli muddat par phir aayega.
    var others = document.querySelectorAll(".app-dialog-overlay:not([hidden])");
    for (var i = 0; i < others.length; i++) { if (others[i] !== ov) return; }
    var list = $("autoRemindList"); if (!list) return;
    if (!rows || !rows.length) return;
    autoRemindRows = rows;
    autoRemindIdx = 0;
    renderAutoRemindCurrent();
    var wasHidden = ov.hidden;
    ov.hidden = false;
    if (wasHidden) backPush({ kind: "autoRemind" }); // v213: back par popup band ho
    playSaveSound();
  }
  function hideAutoRemindPopup() { backRemoveKind("autoRemind"); var ov = $("autoRemindOverlay"); if (ov) ov.hidden = true; autoRemindRows = []; autoRemindIdx = 0; }
  function maybeAutoRemind() {
    if (autoRemindRan) return;
    autoRemindRan = true;
    if (!autoRemindEnabled()) return;
    try {
      var nets = [];
      var seen = {};
      profiles.forEach(function (p) { if (p.id !== myId() && !seen[p.id]) { seen[p.id] = true; nets.push({ id: p.id, net: personStats(p.id).net }); } });
      myContacts.forEach(function (c) {
        var id = c.linked_profile_id || c.id;
        if (id === myId() || seen[id]) return;
        seen[id] = true;
        nets.push({ id: id, net: personStats(id).net });
      });
      var res = autoRemindDue(nets, autoRemindLoadState(), Date.now());
      autoRemindSaveState(res.state);
      if (!res.due.length) return;
      var rows = [];
      res.due.forEach(function (d) {
        rows.push({ id: d.id, net: d.net, line: autoRemindMyLine(d.id, d.net) });
        if (!guestMode) {
          var real = false;
          profiles.forEach(function (p) { if (p.id === d.id) real = true; });
          if (real) {
            var text = autoRemindTextFor(d.id, d.net);
            // v224: kind "remind" lazmi — pehle null txn + kind "record"
            // jata tha, server 400 bad_txn deta tha aur auto-remind push
            // kabhi nahi gaya. Server hi row + push + anti-spam karta hai.
            triggerPush(d.id, myName() + tr(" ne yaad dilaya"), text, null, "remind");
          }
        }
      });
      showAutoRemindPopup(rows);
    } catch (e) {}
  }
  function settlePerson(id) {
    var p = findPerson(id);
    if (!p) return;
    var s = personStats(id);
    if (!s.net) return;
    var amt = roundRs(Math.abs(s.net)); // v209: settle poore rupay mein
    var who = (p.name || p.email) + ": " + fmtRs(amt) + " — " + (s.net > 0 ? tr("mujhe denge") : tr("main dunga"));
    askConfirm(tr("Hisaab barabar karein?"), who + ". " + tr("Settlement record ban jayega."), tr("Confirm karein"), function () {
      saveSettleRecord(id, amt, "Settled up — settlement", s.net < 0);
    }, tr("Cancel karein"));
  }
  // v130: settlement record banane ka shared helper — manual "Hisaab barabar"
  // aur JazzCash/Easypaisa payment-confirm dono yahi use karte hain, taake
  // record hamesha ek hi tareeqe se (aur sirf kamyab payment par) bane.
  function saveSettleRecord(id, amount, note, iOwe) {
    // v131 L8: defensive validation (settleVia pehle se validate karta hai,
    // lekin helper ko seedha call karne par bhi ghalat amount na jaye).
    amount = roundRs(Number(amount)); // v209: settle raqam bhi poora rupee
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) return;
    var me = myId();
    var body = {
      id: newUuid(),
      payer_id: iOwe ? me : id,
      receiver_id: iOwe ? id : me,
      amount: amount,
      note: note,
      txn_date: todayLocal(),
      created_by: me,
      workspace_id: currentWorkspaceId
    };
    if (guestMode) {
      // v24: guest settlement — sirf local; settled-lock yahan bhi lagta hai.
      txns.unshift(Object.assign({ created_at: new Date().toISOString() }, body));
      saveGuestStore();
      linkPersonalFromTxn(body); // v232: settle cash personal mein bhi
      renderAll();
      setPeopleMsg(tr("Hisaab barabar ho gaya!"), true);
      confirmRecordSaved(tr("Hisaab barabar ho gaya!"), saveSuccessDetailText(tr("%1 se hisaab barabar — %2"), profileName(id), fmtRs(amount)));
      return;
    }
    // v212: OPTIMISTIC SETTLE — settlement record foran dikhao (unshift +
    // renderAll — settled-lock bhi foran lagta hai, guest path jaisa), POST
    // peeche se. Pehle: POST + loadAll ke baad hi "Settled" nazar aata tha.
    txns.unshift(Object.assign({ created_at: new Date().toISOString() }, body));
    saveCache();
    renderAll();
    linkPersonalFromTxn(body); // v232
    setPeopleMsg(tr("Hisaab barabar ho gaya!"), true);
    confirmRecordSaved(tr("Hisaab barabar ho gaya!"), saveSuccessDetailText(tr("%1 se hisaab barabar — %2"), profileName(id), fmtRs(amount)));
    sb("khata_transactions", { method: "POST", prefer: "return=representation", body: body })
      .then(function (res) {
        if (!res.ok) {
          if(isTransientResponse(res)){
            markConnectionIssue();
            // v212: row pehle se local hai — sirf outbox mein queue karo.
            queueOp({ key: newUuid(), op: "insert", table: "khata_transactions", id: body.id, body: body, ts: Date.now() });
            saveCache();
            setPeopleMsg(tr("Server se rabta nahi ho saka") + saveErrDetail(res) + ". " + tr("Hisaab phone mein save ho gaya; thodi der mein khud update ho jayega."), true);
            return;
          }
          // v212: rollback — settlement record wapas lo (lock bhi khul jayega).
          txns = txns.filter(function (x) { return x.id !== body.id; });
          unlinkPersonalFromTxn(body.id); // v232
          saveCache();
          renderAll();
          setPeopleMsg(tr("Hisaab barabar nahi ho saka") + saveErrDetail(res) + " — " + tr("dobara try karein."), false); return;
        }
        var created = res.body && res.body[0];
        if (created) {
          for (var j = 0; j < txns.length; j++) { if (txns[j].id === body.id) { txns[j] = created; break; } }
          saveCache();
          triggerPush(id, tr("Hisaab barabar ho gaya"), notifBodyFor(created, id), created.id, "settle");
        }
      }).catch(function () {
        // v212: network fail = aarzi — row local rehti hai, sirf queue karo.
        queueOp({ key: newUuid(), op: "insert", table: "khata_transactions", id: body.id, body: body, ts: Date.now() });
        saveCache();
        setPeopleMsg(tr("Hisaab save ho gaya. Internet aate hi update ho jayega."), true);
      });
  }
  function shareAll() {
    // v62.1 (user order 2026-11-08): "Share Easy Khata" mein SIRF link + chhota
    // message jaye — poora balance (Debit/Credit/Net/Latest) kabhi share na ho.
    // Per-person Share (personShareText) aur WhatsApp Remind (personShortText)
    // waisi hi hain — dost se hisaab barabar karne ke liye un mein rakam zaroori hai.
    var text = tr("Easy Khata — apna rozmarra ka hisaab aasani se rakhein!\n\nEasy Khata: ") + APP_SHORT_URL;
    // v111: barcode PNG goes with the link share too (user order 2026-11-09).
    shareAppLink(text, function () { setTxnMsg(tr("Link copy ho gaya — kisi bhi app mein paste karein."), true); });
  }

  /* ---------- Share sheet (v69) ---------- */
  // "Apna balance share karein" button pehle shareAll() chalata tha — v63
  // ke baad woh sirf link bhejta tha, jab ke button ka naam balance kehta
  // hai. Ab sheet khulti hai: user chune ke kya share karna hai, preview
  // dekhe, phir share kare. Default "Sirf app link" (safe) — balance sirf
  // tab jaye jab user khud use chune aur preview dekh le (v63 privacy barkarar).
  function myTotals() {
    // Gross totals (TOTAL BALANCE cards wale netted sums NAHI — woh per-person
    // net ka sum hain; yahan kul diye / kul liye chahiye, jaise purana
    // "My Food Balance" text karta tha).
    var givenMinor = 0, takenMinor = 0;
    balanceTxns().forEach(function (t) {
      var a = moneyToMinor(t.amount);
      if (t.payer_id === myId()) givenMinor += a;
      if (t.receiver_id === myId()) takenMinor += a;
    });
    return { given: moneyFromMinor(givenMinor), taken: moneyFromMinor(takenMinor), net: moneyFromMinor(givenMinor - takenMinor) };
  }
  function myBalanceShareText() {
    var s = myTotals();
    var netLine = s.net > 0 ? "Net: " + fmtRs(s.net) + " — I will receive."
      : s.net < 0 ? "Net: " + fmtRs(-s.net) + " — I have to pay." : "Net: settled up — no balance.";
    var latest = latestLine(latestTxn());
    return "Easy Khata — My Food Balance\n" + myName() + "\n\n" +
      "Debit (I gave): " + fmtRs(s.given) + "\n" +
      "Credit (I took): " + fmtRs(s.taken) + "\n\n" +
      netLine + "\n" +
      (latest ? "\n" + latest + "\n" : "") +
      "\nEasy Khata: " + APP_SHORT_URL;
  }
  function monthStats() {
    var now = todayLocal().slice(0, 7);
    var givenMinor = 0, takenMinor = 0, count = 0;
    balanceTxns().forEach(function (t) {
      if (String(t.txn_date || "").slice(0, 7) !== now) return;
      if (t.payer_id !== myId() && t.receiver_id !== myId()) return;
      var a = moneyToMinor(t.amount);
      count++;
      if (t.payer_id === myId()) givenMinor += a;
      if (t.receiver_id === myId()) takenMinor += a;
    });
    return { label: monthName(now + "-01"), given: moneyFromMinor(givenMinor), taken: moneyFromMinor(takenMinor), count: count };
  }
  function monthShareText() {
    var s = monthStats();
    return tr("Easy Khata — Is mahine ka hisaab (") + s.label + ")\n" + myName() + "\n\n" +
      tr("Diye: ") + fmtRs(s.given) + "\n" +
      tr("Liye: ") + fmtRs(s.taken) + "\n" +
      "Records: " + s.count + "\n\n" +
      "Easy Khata: " + APP_SHORT_URL;
  }
  var shareSheetKind = "link";
  function shareSheetText(kind) {
    if (kind === "balance") return myBalanceShareText();
    if (kind === "month") return monthShareText();
    return tr("Easy Khata — apna rozmarra ka hisaab aasani se rakhein!\n\nEasy Khata: ") + APP_SHORT_URL;
  }
  function renderShareSheet() {
    var opts = document.querySelectorAll("#shareSheetOverlay .share-sheet-opt");
    opts.forEach(function (o) {
      var active = o.getAttribute("data-share-kind") === shareSheetKind;
      o.classList.toggle("is-active", active);
      o.setAttribute("aria-checked", active ? "true" : "false");
    });
    $("shareSheetPreview").textContent = shareSheetText(shareSheetKind);
    renderShareQr();
  }
  // v108: share QR (barcode) — sirf "Sirf app link" par dikhta hai; app link ka QR,
  // scan kar ke app khulta hai. Lib lazy-load hoti hai (vendor/, SW cached);
  // load fail ho to QR chhup jata hai — text share phir bhi chalta hai.
  var shareQrRendered = false;
  function renderShareQr() {
    var box = $("shareSheetQr");
    if (!box) return;
    if (shareSheetKind !== "link") { box.hidden = true; return; }
    box.hidden = false;
    if (shareQrRendered) return;
    ensureReportLib("qrcode").then(function (qrLib) {
      if (!qrLib) { box.hidden = true; return; }
      try {
        var qr = qrLib(0, "M");
        qr.addData(APP_URL);
        qr.make();
        $("shareSheetQrBox").innerHTML = qr.createSvgTag({ cellSize: 3, margin: 8 });
        shareQrRendered = true;
      } catch (e) { box.hidden = true; }
    });
  }
  // v111: QR PNG file for sharing — the barcode image goes WITH the app-link share
  // (user order 2026-11-09: "barcode send ho sharing pr b"). Draws the app-link QR
  // on a canvas (PNG, 4-module quiet zone) and returns a File, or null when the
  // lib/canvas is unavailable — then the share falls back to text-only.
  function makeQrPngFile() {
    return ensureReportLib("qrcode").then(function (qrLib) {
      if (!qrLib) return null;
      try {
        var qr = qrLib(0, "M");
        qr.addData(APP_URL);
        qr.make();
        var n = qr.getModuleCount();
        var cell = 8, quiet = 4;
        var size = (n + quiet * 2) * cell;
        // v112: app name + tagline under the QR (user order 2026-11-09) — so anyone
        // who sees the shared barcode knows it's Easy Khata's. Brand green, small.
        var nameGap = 16, nameSize = 30, tagGap = 8, tagSize = 16, bottomPad = 18;
        var height = size + nameGap + nameSize + tagGap + tagSize + bottomPad;
        var canvas = document.createElement("canvas");
        canvas.width = size; canvas.height = height;
        var g = canvas.getContext("2d");
        if (!g) return null;
        g.fillStyle = "#ffffff"; g.fillRect(0, 0, size, height);
        g.fillStyle = "#000000";
        for (var r = 0; r < n; r++) {
          for (var c = 0; c < n; c++) {
            if (qr.isDark(r, c)) g.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
          }
        }
        g.textAlign = "center";
        g.fillStyle = "#0F766E"; // brand teal (v205 palette)
        g.font = "bold " + nameSize + "px system-ui, -apple-system, 'Segoe UI', sans-serif";
        g.fillText("Easy Khata", size / 2, size + nameGap + nameSize);
        g.fillStyle = "#5B6774"; // neutral grey tagline (v206)
        g.font = tagSize + "px system-ui, -apple-system, 'Segoe UI', sans-serif";
        g.fillText(tr("Rozmarra ka Hisaab"), size / 2, size + nameGap + nameSize + tagGap + tagSize);
        return new Promise(function (resolve) {
          if (canvas.toBlob) {
            canvas.toBlob(function (blob) {
              resolve(blob ? new File([blob], "easy-khata-qr.png", { type: "image/png" }) : null);
            }, "image/png");
          } else { resolve(null); }
        });
      } catch (e) { return null; }
    });
  }
  // v111: app-link share — text + barcode PNG. Falls back to text-only when the
  // browser can't share files, and to clipboard when there's no share sheet.
  function shareAppLink(text, onCopied) {
    makeQrPngFile().then(function (file) {
      if (file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ text: text, files: [file] }).catch(function () {});
        return;
      }
      if (navigator.share) { navigator.share({ text: text }).catch(function () {}); return; }
      copyText(text).then(function () { if (onCopied) onCopied(); });
    });
  }
  function openShareSheet() {
    shareSheetKind = "link";
    renderShareSheet();
    var ov = $("shareSheetOverlay");
    var wasHidden = ov ? ov.hidden : true;
    if (ov) ov.hidden = false;
    if (wasHidden) backPush({ kind: "sheet" }); // v213: back par sheet band ho
  }
  function closeShareSheet() { backRemoveKind("sheet"); var o = $("shareSheetOverlay"); if (o) o.hidden = true; }

  /* ---------- Rate Easy Khata (v64) ---------- */
  // "Rate Easy Khata" pehle sirf promo text share karta tha — ab asal star
  // rating hai: 5 sitare + optional rai. Save: hamesha localStorage (guest
  // bhi); logged-in ho to Supabase khata_ratings mein upsert bhi (best effort,
  // fail ho to bhi rating local mehfooz rehti hai). Guest mode mein ZERO network.
  var RATING_KEY = "easykhata_my_rating";
  function myRating() {
    try {
      var r = JSON.parse(window.localStorage.getItem(RATING_KEY) || "null");
      return r && r.stars >= 1 && r.stars <= 5 ? r : null;
    } catch (e) { return null; }
  }
  function renderRateState() {
    var btn = $("acctRateBtn");
    if (!btn) return;
    var label = btn.querySelectorAll("span")[1];
    if (!label) return;
    var r = myRating();
    label.textContent = r ? tr("Rate Easy Khata") + " " + "★".repeat(r.stars) + "☆".repeat(5 - r.stars) : tr("Rate Easy Khata");
  }
  var ratePicked = 0;
  function paintRateStars() {
    var stars = document.querySelectorAll("#rateStars .rate-star");
    stars.forEach(function (b) {
      var n = Number(b.getAttribute("data-stars"));
      b.textContent = n <= ratePicked ? "★" : "☆";
      b.classList.toggle("lit", n <= ratePicked);
      b.setAttribute("aria-checked", n === ratePicked ? "true" : "false");
    });
    var submit = $("rateSubmitBtn");
    if (submit) submit.disabled = !ratePicked;
  }
  function openRateDialog() {
    var overlay = $("rateOverlay");
    if (!overlay) return;
    var saved = myRating();
    ratePicked = saved ? saved.stars : 0;
    var fb = $("rateFeedback");
    if (fb) fb.value = saved && saved.feedback ? saved.feedback : "";
    var msg = $("rateMsg");
    if (msg) msg.textContent = "";
    paintRateStars();
    var wasHidden = overlay.hidden;
    overlay.hidden = false;
    document.body.classList.add("dialog-open");
    if (wasHidden) backPush({ kind: "rate" }); // v213: back par dialog band ho
  }
  function closeRateDialog() {
    backRemoveKind("rate");
    var o = $("rateOverlay");
    if (o) o.hidden = true;
    document.body.classList.remove("dialog-open");
  }
  function submitRating() {
    if (!ratePicked) return;
    var feedback = (($("rateFeedback") && $("rateFeedback").value) || "").trim().slice(0, 500);
    var rec = { stars: ratePicked, feedback: feedback, at: new Date().toISOString() };
    try { window.localStorage.setItem(RATING_KEY, JSON.stringify(rec)); } catch (e) {}
    renderRateState();
    closeRateDialog();
    if (!guestMode && session && session.user) {
      sb("khata_ratings?on_conflict=user_id", {
        method: "POST", prefer: "resolution=merge-duplicates",
        body: { user_id: session.user.id, stars: ratePicked, feedback: feedback || null, updated_at: new Date().toISOString() }
      }).catch(function () {});
    }
    if (ratePicked === 5) {
      appConfirm(tr("Shukriya! ★★★★★\n\nAap ko Easy Khata pasand aaya — kya aap ise doston ke saath share karna chahenge?"), { title: "Shukriya!", okText: tr("Share karein"), cancelText: tr("Abhi nahi") }).then(function (ok) { if (ok) shareAll(); });
    } else {
      appDialog(tr("Shukriya! Aap ki rating save ho gayi — aap ki rai se Easy Khata behtar hoga."), { mode: "notice", title: "Shukriya!" });
    }
  }

  function renderPeople() {
    var map = peopleMap();
    var total = Object.keys(map).length;
    var ids = Object.keys(map);
    var q = peopleSearchText.trim().toLowerCase();
    if (q) {
      ids = ids.filter(function (id) { return String(map[id].name || "").toLowerCase().indexOf(q) !== -1; });
    }
    if (!total) {
      $("peopleList").innerHTML = guestMode
        ? '<p class="empty">' + tr("Abhi koi dost nahi — neeche se pehla dost add karein.") + '</p>'
        : '<p class="empty">' + tr("Abhi koi dost nahi — dost account banayenge to yahan nazar aayenge.") + '</p>';
      if (detailPersonId) renderPersonDetail(); // v86: aakhri dost gaya to khula detail bhi band ho (warna stale rehta)
      return;
    }
    if (!ids.length) {
      $("peopleList").innerHTML = tr('<p class="empty">Is naam ka koi dost nahi mila.</p>');
      return;
    }
    var html = "";
    // v202: heartbeat — a friend's row pulses when they have at least one
    // record created in the last 24h (one pass over this workspace's txns).
    var newByPerson = {};
    (function () {
      var meId = myId();
      balanceTxns().forEach(function (t) {
        if (!isNewTxn(t)) return;
        var other = null;
        if (t.payer_id === meId) other = t.receiver_id;
        else if (t.receiver_id === meId) other = t.payer_id;
        if (other) newByPerson[other] = true;
      });
    })();
    var hideAmounts = balanceHidden(); // v76: eye on ho to DOST list ki raqam bhi chhupi
    ids.forEach(function (id) {
      var p = map[id];
      var net = roundRs(p.net); // v209: gol rupee — +: they owe me, -: I owe them
      var cls = net > 0 ? "pos" : net < 0 ? "neg" : "zero";
      var netText = net > 0 ? "+ " + fmtRs(net) : net < 0 ? "− " + fmtRs(-net) : "Settled";
      if (hideAmounts && net !== 0) netText = "Rs ••••••";
      var last = p.last ? tr("Aakhri len-den: ") + fmtDateLong(p.last) : tr("Abhi koi len-den nahi");
      // v115: dukaan credit limit — limit se zyada udhaar ho to warning; Dukaan mode mein limit bhi dikhao.
      var limitHtml = "";
      if (p.credit_limit != null && !isNaN(p.credit_limit)) {
        if (dukaanMode) limitHtml += '<span class="p-limit">Limit: ' + esc(fmtRs(p.credit_limit)) + "</span>";
        if (net > p.credit_limit) limitHtml += tr('<span class="p-limit-warn">\u26A0\uFE0F Limit se zyada</span>');
      }
      html += '<button class="person' + (newByPerson[id] ? ' person-new' : '') + '" type="button" data-person="' + esc(id) + '">' +
        '<span class="p-avatar">' + avatarHtml(p.avatar_url, initials(p.name)) + '</span>' +
        '<span class="p-main"><span class="p-name">' + esc(p.name) + (p.manual ? ' <span class="tag-manual">' + tr("Manual") + '</span>' : '') + '</span>' +
        '<span class="p-last">' + esc(last) + limitHtml + '</span></span>' +
        '<span class="p-net ' + cls + '">' + esc(netText) + '</span></button>';
    });
    $("peopleList").innerHTML = html;
    if (detailPersonId) renderPersonDetail();
  }

  /* ---------- Friend suggestions (v147 — Boss order 19 Nov 15:45 PKT) ----------
     "Friends list mein dusre log suggestions hon — us ki category ke
     related ya jo us ko faida de sakain."
     - Sirf LOGGED-IN users ko dikhti hain — guest ko suggestions NAHI
       (guest mode mein ye section chhupa rehta hai, koi fetch nahi).
     - Candidates = khata_profiles ke baaki users (pehle se load hain —
       profilesQuery), EXCLUDE: khud, mere contacts (id ya phone match),
       aur jin se mera len-den ho chuka hai (woh pehle se dost hain).
     - Ranking: COMPLEMENTARY role pehle (Customer→Supplier/Dealer,
       Supplier→Customer/Businessman, Dealer→Customer/Supplier,
       Businessman→Supplier/Customer/Dealer), phir same role, phir same
       area (address text match — koi geocoding nahi), phir recently active
       location sharers (user_locations). Role NAHI hota to guess NAHI
       karte — role-less user sirf area/share se rank karta hai, aur us
       par koi ghalat role label nahi lagta.
     - Card mein phone number KABHI NAHI (v146 guest rule jaisa least
       exposure) — phone sirf dost banne ke BAAD person detail mein dikhta
       hai (profile entry se, peopleMap merge). "Add friend" koi ledger
       transaction NAHI banata — sirf khata_contacts row (id = profile id,
       phone null — maybeLinkContacts ka phone-match delete na kare).
     - v144 migration pending ho (business_role/address columns na hon) to
       bhi kaam karta hai: profiles mein fields undefined hote hain, score
       area/share fallback se banta hai, crash/blank nahi hota. */
  var SUGGEST_MAX = 5;
  var SUGGEST_DISMISS_KEY = "easykhata_suggest_dismissed_v1";
  var suggestDismissed = {};
  var suggestDismissedLoaded = false;
  var suggestSharers = null; // null = abhi load nahi hue; {} = load ho gaye (khaali bhi ho sakte hain)
  var suggestSharersLoading = false;
  var SUGGEST_COMPLEMENT = {
    Customer: ["Supplier", "Dealer"],
    Supplier: ["Customer", "Businessman"],
    Dealer: ["Customer", "Supplier"],
    Businessman: ["Supplier", "Customer", "Dealer"]
  };
  function loadSuggestDismissed() {
    if (suggestDismissedLoaded) return;
    suggestDismissedLoaded = true;
    try {
      var raw = window.localStorage.getItem(SUGGEST_DISMISS_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) arr.forEach(function (id) { suggestDismissed[id] = true; });
    } catch (e) { suggestDismissed = {}; }
  }
  function saveSuggestDismissed() {
    try { window.localStorage.setItem(SUGGEST_DISMISS_KEY, JSON.stringify(Object.keys(suggestDismissed))); } catch (e) {}
  }
  function suggestAreaTokens(addr) {
    var out = {};
    String(addr || "").toLowerCase().split(/[^a-z0-9]+/).forEach(function (t) {
      if (t && t.length >= 4) out[t] = true;
    });
    return out;
  }
  function suggestSameArea(a, b) {
    var ta = suggestAreaTokens(a), tb = suggestAreaTokens(b), k;
    for (k in tb) if (ta[k]) return true;
    return false;
  }
  function loadSuggestSharers() {
    // Logged-in only — guest mode mein kabhi nahi (loadSharedLocations ka
    // guard bhi wahi kehta hai). Aik dafa per boot; table na ho to {}.
    // v147: offlineMode ho to ye enrichment fetch BILKUL NAHI — sb() ki
    // kamyabi offlineMode saaf kar deti hai (v68 design), aur "Slow
    // internet / Offline / Server error" badge jhootha hat jata hai jabke
    // hisaab abhi load hi nahi hua (harness ne pakda: c1/h1/h2/h3/k3).
    // suggestSharers null rehta hai — agle kamyab render par dobara try hoga.
    if (offlineMode) return;
    if (suggestSharers !== null || suggestSharersLoading) return;
    if (guestMode || !session) { suggestSharers = {}; return; }
    suggestSharersLoading = true;
    loadSharedLocations().then(function (r) {
      suggestSharersLoading = false;
      suggestSharers = {};
      if (r && r.ok && Array.isArray(r.rows)) r.rows.forEach(function (row) { if (row.user_id) suggestSharers[row.user_id] = row.updated_at || ""; });
      renderSuggestions();
    }).catch(function () { suggestSharersLoading = false; suggestSharers = {}; renderSuggestions(); });
  }
  function suggestCandidates() {
    if (guestMode || !session) return [];
    loadSuggestDismissed();
    var me = myId();
    var myP = myProfile() || {};
    var myRole = myP.business_role || null;
    var myAddr = myP.address || "";
    var map = peopleMap();
    var excluded = {};
    myContacts.forEach(function (c) { excluded[c.id] = true; if (c.linked_profile_id) excluded[c.linked_profile_id] = true; }); // v154: linked row bhi usi shakhs ko exclude kare
    var contactPhones = {};
    myContacts.forEach(function (c) { if (c.phone) contactPhones[normPhone(c.phone)] = true; });
    Object.keys(map).forEach(function (id) { var p = map[id]; if (p.first || p.last) excluded[id] = true; });
    var list = [];
    profiles.forEach(function (p) {
      if (!p || p.id === me) return;
      if (excluded[p.id] || suggestDismissed[p.id]) return;
      if (p.phone && contactPhones[normPhone(p.phone)]) return; // manual contact se pehle se joda hua
      var role = p.business_role || null;
      var score = 0, reasons = [];
      if (myRole && role) {
        var comp = SUGGEST_COMPLEMENT[myRole] || [];
        if (comp.indexOf(role) !== -1) { score += 3; reasons.push("comp"); }
        else if (role === myRole) { score += 2; reasons.push("same"); }
      }
      if (myAddr && p.address && suggestSameArea(myAddr, p.address)) { score += 1; reasons.push("area"); }
      if (suggestSharers && suggestSharers[p.id]) { score += 1; reasons.push("share"); }
      if (score <= 0) return; // bina wajah ke random naam nahi — suggestion ki koi reason honi chahiye
      list.push({ p: p, score: score, reasons: reasons });
    });
    list.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return String(a.p.name || "").localeCompare(String(b.p.name || ""));
    });
    return list.slice(0, SUGGEST_MAX);
  }
  function suggestReasonText(c) {
    var parts = [];
    if (c.reasons.indexOf("comp") !== -1) parts.push(tr("Aap ke kaam ka hai — faida de sakta hai"));
    else if (c.reasons.indexOf("same") !== -1) parts.push(tr("Aap ki tarah hi hain"));
    if (c.reasons.indexOf("area") !== -1) parts.push(tr("Aap ke area mein hain"));
    if (c.reasons.indexOf("share") !== -1) parts.push(tr("Location share kar raha hai"));
    return parts.join(" · ");
  }
  function renderSuggestions() {
    var box = $("suggestBox"), listEl = $("suggestList");
    if (!box || !listEl) return;
    if (guestMode || !session || (peopleSearchText && peopleSearchText.trim())) { box.hidden = true; listEl.innerHTML = ""; return; }
    if (suggestSharers === null) loadSuggestSharers();
    var cands = suggestCandidates();
    if (!cands.length) { box.hidden = true; listEl.innerHTML = ""; return; }
    var html = "";
    cands.forEach(function (c) {
      var p = c.p;
      var role = p.business_role || "";
      var roleHtml = role
        ? '<span class="map-user-role">' + esc(role) + '</span>'
        : '<span class="map-user-role map-user-role-none">' + esc(tr("Role set nahi hai")) + '</span>';
      // NOTE: card mein phone number KABHI NAHI — na text, na tel:, na
      // wa.me. Phone sirf dost banne ke baad person detail mein dikhta hai.
      html += '<div class="suggest-card">' +
        '<span class="map-user-avatar">' + avatarHtml(p.avatar_url, initials(p.name)) + '</span>' +
        '<span class="suggest-main"><span class="map-user-name">' + esc(p.name || p.email || "?") + '</span>' +
        roleHtml +
        (p.address ? '<span class="map-user-addr">' + esc(p.address) + '</span>' : '') +
        '<span class="suggest-reason">' + esc(suggestReasonText(c)) + '</span>' +
        bharosaChipHtml(p.id) + '</span>' +
        '<span class="suggest-side">' +
        '<button class="suggest-dismiss" type="button" data-suggest-dismiss="' + esc(p.id) + '" aria-label="' + esc(tr("Suggestion chhupayein")) + '">✕</button>' +
        '<button class="suggest-add" type="button" data-suggest-add="' + esc(p.id) + '">' + esc(tr("Dost add karein")) + '</button>' +
        '</span></div>';
    });
    listEl.innerHTML = html;
    box.hidden = false;
  }
  function dismissSuggestion(id) {
    loadSuggestDismissed();
    suggestDismissed[id] = true;
    saveSuggestDismissed();
    renderSuggestions();
  }
  function addSuggestFriend(id) {
    if (guestMode || !session) return;
    var p = null;
    profiles.forEach(function (x) { if (x.id === id) p = x; });
    if (!p) return;
    if (contactForPerson(id)) { renderSuggestions(); return; } // v154: is workspace mein pehle se dost — dobara POST nahi (double-tap / race)
    // v154: PER-WORKSPACE row — id naya UUID, profile linked_profile_id
    // mein. Purani design (id = profile id) doosri workspace mein 409
    // deti thi: khata_contacts.id PRIMARY KEY hai, aik shakhs ki sirf aik
    // row ban sakti thi (Toseef: Personal wali row ki wajah se Business
    // mein "Couldn't add friend"). Phone null — maybeLinkContacts
    // phone-match se is row ko foran delete na kar de; profile ka phone
    // peopleMap merge se hi milta hai. Koi ledger transaction nahi banti.
    var body = { id: newUuid(), owner_id: myId(), workspace_id: currentWorkspaceId, name: p.name || "", phone: null, linked_profile_id: id };
    sb("khata_contacts", { method: "POST", prefer: "return=representation", body: body }).then(function (res) {
      if (!res.ok) {
        if (isTransientResponse(res)) {
          offlineContactInsert(body);
          setPeopleMsg(tr("Dost add ho gaya!") + " " + tr("Internet aate hi update ho jayega."), true);
          renderSuggestions(); refreshPeopleUI();
          return;
        }
        setPeopleMsg(tr("Dost add nahi ho saka — dobara try karein."), false);
        var btn = document.querySelector('[data-suggest-add="' + id + '"]');
        if (btn) if (btn) btn.disabled = false; // dobara try kar sake
        return;
      }
      var created = res.body && res.body[0];
      if (created) { created.manual = true; myContacts.push(created); }
      else myContacts.push({ id: body.id, owner_id: myId(), workspace_id: currentWorkspaceId, name: p.name || "", phone: null, linked_profile_id: id, manual: true });
      saveCache();
      renderSuggestions(); refreshPeopleUI();
      setPeopleMsg((p.name || "") + " " + tr("dost ban gaya!"), true);
    }).catch(function () {
      offlineContactInsert(body);
      setPeopleMsg(tr("Dost add ho gaya!") + " " + tr("Internet aate hi update ho jayega."), true);
      renderSuggestions(); refreshPeopleUI();
    });
  }

  function renderLocRow() { // v153: location toggle row — Account menu mein hai, lekin boot par bhi state sahi honi chahiye (v140 s9/s19: sharing ON → "On", guest → chhupa)
    var lb2 = $("acctLocBtn");
    if (lb2) lb2.hidden = guestMode;
    renderLocToggle();
  }
  function renderHeader() { // v158: header mein sirf pic (right end) + Login icon (guest) — naam/subtitle header se hata diye; pic renderHeader se taaza hoti hai
    var me = myProfile();
    var name = (me && me.name) || myName() || "";
    var initial = (name || "?").trim().charAt(0).toUpperCase() || "?";
    setAvatarEl($("headerAvatar"), me && me.avatar_url, initial);
    // v158: headerName element header se hata diya — guard rakha hai taake
    // renderHeader kabhi na toote (naam Account page par dikhta hai).
    var hn = $("headerName"); if (hn) hn.textContent = name || "Easy Khata";
    var lb = $("loginIconBtn");
    if (lb) lb.hidden = !guestMode;
  }
  function renderAccount() {
    renderHeader(); // header har view par dikhta hai — hamesha taaza
    // v153: Account page band ho to baaki render skip — kholte hi navAccount handler render karta hai.
    var av = $("accountView"); if (av && av.hidden) return;
    // v173: double identity khatam — plain profile card hata diya; identity
    // sirf navy Khata Card preview mein hai (khataCardPreviewHtml — phone /
    // username line + Bharosa usi mein). Yahan sirf mode-gating + boxes.
    // v24: guest mode mein Account sirf guest cheezein dikhata hai — profile
    // edit (server), push button aur privacy (account wali) chhup jate hain.
    var gb = $("guestAcctBox");
    if (gb) gb.hidden = !guestMode;
    if (guestMode) {
      var gn = $("guestNameInput");
      if (gn) gn.value = guestMeName || "";
    }
    // v154: acctPushBtn ka guest-hide renderDrawer() mein chala gaya
    // (drawer kisi bhi view se khulta hai — Account band ho to bhi sahi ho).
    $("acctHiddenBtn").hidden = guestMode;
    $("acctPrivacyBtn").hidden = guestMode;
    $("acctEditBtn").hidden = guestMode;
    // v153: location toggle row renderAll mein chala gaya (renderLocRow) — boot par bhi state sahi rehti hai.
    // v120: Logout sirf logged-in mode mein — guest ka koi account hi nahi,
    // is liye guest menu mein Logout dikhana ghalat tha. Guest ke liye
    // "Guest mode se bahar niklein" guest box mein pehle se hai.
    $("logoutBtn").hidden = guestMode;
    // v74: Settings mein guest hisaab transfer ka option — sirf logged-in
    // mode mein; label mein is device ke guest records/dost ki ginti.
    var gt = $("acctGuestTransferBtn");
    if (gt) {
      gt.hidden = guestMode;
      var gg = loadGuestStore();
      var gn = gg ? (gg.txns || []).length : 0, gc = gg ? (gg.contacts || []).length : 0;
      $("acctGuestTransferLabel").textContent = (gn || gc)
        ? (tr("Guest hisaab transfer karein") + " — " + gn + " " + tr("records") + " · " + gc + " " + tr("dost"))
        : tr("Guest hisaab transfer karein");
    }
    renderRateState(); // v64: menu mein apni rating (sitare) dikhao, ho to
    renderPinLockMenu(); // v78: PIN set ho to label tr("change / band") + tr("Abhi lock") dikhao
    renderKhataCard(); // v151: Khata Card preview taaza (profile badle to card bhi)
    renderInstallBtn(); // v151: install button ki state taaza (prompt aaya ho to dikhao)
  }
  /* ---------- Khata Card + QR (v151) ----------
     Account page par shareable card: photo + naam + business + category
     + pata + bio + Bharosa. "QR dikhayein" QR banata hai (v108 wala
     qrcode lib reuse — vendor/qrcode.js, SW cached, offline bhi) — scan
     karne par app khulti hai aur ?card=<id> se wohi card dikhta hai.
     Guest ka card share nahi hota (guest id server par maujood hi nahi)
     — sirf preview + login note. */
  function khataCardUrl() {
    return APP_URL + "/?card=" + encodeURIComponent(myId());
  }
  function setKhataCardMsg(t, ok) { var el = $("khataCardMsg"); if (el) { el.textContent = t || ""; el.className = "msg" + (ok ? " ok" : t ? " err" : ""); } }
  function khataCardPreviewHtml() {
    var me = myProfile();
    var name = (me && me.name) || myName() || "";
    var initial = (name || "?").trim().charAt(0).toUpperCase() || "?";
    var html = '<div class="khata-card-preview">';
    html += '<div class="map-user-top"><span class="map-user-avatar">' + avatarHtml(me && me.avatar_url, initial) + '</span>';
    html += '<div class="map-user-id"><strong class="map-user-name">' + esc(name || "—") + "</strong>";
    // v173: profile card ki aik khaas line (phone · @username) yahan — sirf
    // logged-in owner ke liye; public ?card= view (cardViewHtml) mein phone
    // kabhi nahi aata, woh alag function hai.
    if (!guestMode) {
      var phoneTxt = myPhone || tr("Number nahi diya");
      if (me && me.username) phoneTxt += " · @" + me.username;
      html += '<span class="khata-card-phone">' + esc(phoneTxt) + "</span>";
    }
    if (me && me.business_name) html += '<span class="acct-biz">' + esc(me.business_name) + "</span>";
    var r = (me && me.business_role) || "";
    if (r) html += '<span class="map-user-role">' + esc(r) + "</span>";
    else html += '<span class="map-user-role map-user-role-none">' + esc(tr("Role set nahi hai")) + "</span>";
    html += "</div></div>";
    if (me && me.address) html += '<p class="map-user-addr">' + esc(me.address) + "</p>";
    if (me && me.bio) html += '<p class="acct-bio">' + esc(me.bio) + "</p>";
    html += bharosaChipHtml(null);
    html += "</div>";
    return html;
  }
  function renderKhataCard() {
    var prev = $("khataCardPreview");
    if (prev) prev.innerHTML = khataCardPreviewHtml();
    var qrBtn = $("khataCardQrBtn"), copyBtn = $("khataCardCopyBtn"), note = $("khataCardGuestNote");
    if (qrBtn) qrBtn.hidden = guestMode;
    if (copyBtn) copyBtn.hidden = guestMode;
    if (note) note.hidden = !guestMode;
    var box = $("khataCardQrBox");
    if (box && guestMode) box.hidden = true;
  }
  var khataCardQrRendered = false;
  function showKhataCardQr() {
    var box = $("khataCardQrBox");
    if (!box || guestMode) return;
    if (!box.hidden) { box.hidden = true; return; } // dobara dabao → chhupa do
    box.hidden = false;
    if (khataCardQrRendered) return;
    ensureReportLib("qrcode").then(function (qrLib) {
      if (!qrLib) { box.hidden = true; setKhataCardMsg(tr("QR tayyar nahi ho saka — internet check kar ke dobara try karein."), false); return; }
      try {
        var qr = qrLib(0, "M");
        qr.addData(khataCardUrl());
        qr.make();
        box.innerHTML = '<div class="share-sheet-qr-box">' + qr.createSvgTag({ cellSize: 3, margin: 8 }) + '</div><p class="khata-card-link">' + esc(khataCardUrl()) + "</p>";
        khataCardQrRendered = true;
      } catch (e) { box.hidden = true; setKhataCardMsg(tr("QR tayyar nahi ho saka — internet check kar ke dobara try karein."), false); }
    });
  }
  function copyKhataCardLink() {
    if (guestMode) return;
    var url = khataCardUrl();
    try {
      var cp = copyText(url);
      if (cp && cp.then) cp.then(function () { setKhataCardMsg(tr("Link copy ho gaya"), true); },
        function () { setKhataCardMsg(url, true); });
      else setKhataCardMsg(tr("Link copy ho gaya"), true);
    } catch (e) { setKhataCardMsg(url, true); }
  }

  /* ---------- Khata Card view — ?card= link (v151) ----------
     QR scan ya shared link se aane wala visitor is bande ka card dekhta
     hai — photo, naam, business, category, pata, bio, Bharosa — aur
     tr("Dost add karein") button. Card ka data: pehle loaded profiles,
     warna seedha fetch (logged-in: khata_profiles; guest: public view
     map_public_locations — sirf safe columns, phone kabhi nahi). */
  var pendingCardId = null;
  var currentCardPersonId = null; // v154: card view mein dikh raha shakhs — contacts aate hi card dobara render ho (boot race)
  function openPendingCard() {
    if (!pendingCardId) return;
    var id = pendingCardId;
    pendingCardId = null;
    try { window.history.replaceState(null, "", window.location.pathname); } catch (e) {}
    openCardView(id);
  }
  function setCardMsg(t, ok) { var el = $("cardMsg"); if (el) { el.textContent = t || ""; el.className = "msg" + (ok ? " ok" : t ? " err" : ""); } }
  function cardViewHtml(p) {
    var name = (p && p.name) || "—";
    var initial = (name || "?").trim().charAt(0).toUpperCase() || "?";
    var html = '<div class="khata-card-preview">';
    html += '<div class="map-user-top"><span class="map-user-avatar">' + avatarHtml(p && p.avatar_url, initial) + '</span>';
    html += '<div class="map-user-id"><strong class="map-user-name">' + esc(name) + "</strong>";
    if (p && p.business_name) html += '<span class="acct-biz">' + esc(p.business_name) + "</span>";
    var r = (p && p.business_role) || "";
    if (r) html += '<span class="map-user-role">' + esc(r) + "</span>";
    else html += '<span class="map-user-role map-user-role-none">' + esc(tr("Role set nahi hai")) + "</span>";
    html += "</div></div>";
    if (p && p.address) html += '<p class="map-user-addr">' + esc(p.address) + "</p>";
    if (p && p.bio) html += '<p class="acct-bio">' + esc(p.bio) + "</p>";
    // Apna card ho to apna score, warna us dost ke saath mera hisaab.
    html += bharosaChipHtml(p && p.id === myId() ? null : (p && p.id));
    html += "</div>";
    return html;
  }
  function renderCardView(p) {
    currentCardPersonId = (p && p.id) || null; // v154: contacts aate hi dobara render ke liye yaad rakho
    var body = $("cardViewBody");
    if (body) body.innerHTML = cardViewHtml(p);
    var btn = $("cardAddFriendBtn");
    if (!btn) return;
    if (!p || !p.id) { btn.hidden = true; return; }
    if (p.id === myId()) { btn.hidden = true; setCardMsg(tr("Ye aap ka apna card hai"), true); return; }
    var already = !!contactForPerson(p.id); // v154: is workspace mein pehle se dost (id ya linked_profile_id)
    if (already) { btn.hidden = true; setCardMsg(tr("Pehle se dost hain"), true); return; }
    btn.hidden = false;
    if (btn) btn.disabled = false;
    btn.setAttribute("data-card-add", p.id);
  }
  function openCardView(userId) {
    if (!userId) return;
    var body = $("cardViewBody");
    if (body) body.innerHTML = '<p class="empty">' + esc(tr("Card load ho raha hai…")) + "</p>";
    var btn = $("cardAddFriendBtn");
    if (btn) { btn.hidden = true; btn.removeAttribute("data-card-add"); }
    setCardMsg("");
    showView("card");
    var found = null;
    (profiles || []).forEach(function (p) { if (p && p.id === userId) found = p; });
    if (found) { renderCardView(found); return; }
    var q = (guestMode || !session)
      ? "map_public_locations?select=user_id,display_name,lat,lng,updated_at,name,avatar_url,business_role,address&user_id=eq." + encodeURIComponent(userId)
      : "khata_profiles?select=id,name,email,avatar_url,username,phone,business_role,address,business_name,bio&id=eq." + encodeURIComponent(userId);
    sb(q, {}).then(function (res) {
      var rows = (res && res.ok && Array.isArray(res.body)) ? res.body : [];
      var row = null;
      rows.forEach(function (r) { if (r && (r.id === userId || r.user_id === userId)) row = r; });
      if (!row && rows.length === 1) row = rows[0]; // server ne pehle se filter kar diya ho to
      if (!row) {
        if (body) body.innerHTML = '<p class="empty">' + esc(tr("Card nahi mila — link ghalat ho sakta hai. Login kar ke dobara try karein.")) + "</p>";
        return;
      }
      var p = (guestMode || !session)
        ? { id: row.user_id, name: row.name || row.display_name, avatar_url: row.avatar_url, business_role: row.business_role, address: row.address, business_name: "", bio: "" }
        : row;
      renderCardView(p);
    }).catch(function () {
      if (body) body.innerHTML = '<p class="empty">' + esc(tr("Card nahi mila — link ghalat ho sakta hai. Login kar ke dobara try karein.")) + "</p>";
    });
  }
  // Card se dost add karo — addSuggestFriend jaisa POST (v154 per-workspace
  // row: naya UUID + linked_profile_id, phone null, koi ledger transaction
  // nahi), lekin is ke apne card messages ke saath (v147 wala code chheda
  // nahi — wahan ka setPeopleMsg History view par hai, yahan cardMsg chahiye).
  function addCardFriend(id) {
    if (guestMode || !session) { setCardMsg(tr("Dost add karne ke liye pehle login karein."), false); return; }
    var p = null;
    (profiles || []).forEach(function (x) { if (x.id === id) p = x; });
    var nm = (p && p.name) || "";
    if (contactForPerson(id)) { setCardMsg(tr("Pehle se dost hain"), true); var b0 = $("cardAddFriendBtn"); if (b0) b0.hidden = true; return; } // v154: is workspace mein pehle se dost
    var body = { id: newUuid(), owner_id: myId(), workspace_id: currentWorkspaceId, name: nm, phone: null, linked_profile_id: id };
    sb("khata_contacts", { method: "POST", prefer: "return=representation", body: body }).then(function (res) {
      if (!res.ok) {
        if (isTransientResponse(res)) {
          offlineContactInsert(body);
          setCardMsg(tr("Dost add ho gaya!") + " " + tr("Internet aate hi update ho jayega."), true);
          var b1 = $("cardAddFriendBtn"); if (b1) b1.hidden = true;
          renderSuggestions(); refreshPeopleUI();
          return;
        }
        setCardMsg(tr("Dost add nahi ho saka — dobara try karein."), false);
        var b2 = $("cardAddFriendBtn"); if (b2) b2.disabled = false;
        return;
      }
      var created = res.body && res.body[0];
      if (created) { created.manual = true; myContacts.push(created); }
      else myContacts.push({ id: body.id, owner_id: myId(), workspace_id: currentWorkspaceId, name: nm, phone: null, linked_profile_id: id, manual: true });
      saveCache();
      renderSuggestions(); refreshPeopleUI();
      setCardMsg((nm || "") + " " + tr("dost ban gaya!"), true);
      var b3 = $("cardAddFriendBtn"); if (b3) b3.hidden = true;
    });
  }

  /* ---------- Nearby shops — Map tab (v151) ----------
     Sirf logged-in users — guest ko toggle dikhta hi nahi (refreshMap
     mein hidden). Sirf woh log jo is waqt location share kar rahe hain
     (loadSharedLocations rows — wahi data jo map pins banata hai, koi
     alag fetch nahi). Category filter: profile ka business_role.
     Bharosa chip apne hisaab se; Call/WhatsApp sirf logged-in ko —
     phone profile se aata hai, guest rows mein hota hi nahi. */
  var mapRowsCache = { rows: [], isGuest: true };
  var nearbyTab = "map"; // "map" | "nearby"
  var nearbyFilter = "All";
  function setNearbyMsg(t, ok) { var el = $("nearbyMsg"); if (el) { el.textContent = t || ""; el.className = "msg" + (ok ? " ok" : t ? " err" : ""); } }
  function showMapTab(tab) {
    nearbyTab = tab;
    var isNearby = tab === "nearby";
    var mb = $("mapTabBtn"), nb = $("nearbyTabBtn");
    if (mb) mb.classList.toggle("is-active", !isNearby);
    if (nb) nb.classList.toggle("is-active", isNearby);
    var box = $("nearbyShopsBox");
    if (box) box.hidden = !isNearby;
    if (isNearby) {
      var wrap = $("mapWrap"), actions = $("mapActions"), emptyBox = $("mapEmptyBox"), tiles = $("mapTilesNote"), msg = $("mapMsg");
      if (wrap) wrap.hidden = true;
      if (actions) actions.hidden = true;
      if (emptyBox) emptyBox.hidden = true;
      if (tiles) tiles.hidden = true;
      if (msg) msg.hidden = true;
      renderNearbyShops();
    } else {
      refreshMap(); // map UI state (wrap/actions/empty/tiles) dobara sahi — refreshMap hi is ka malik hai
    }
  }
  function renderNearbyShops() {
    var listEl = $("nearbyShopsList");
    if (!listEl) return;
    setNearbyMsg("");
    var rows = (mapRowsCache && mapRowsCache.rows) || [];
    var me = myId();
    var html = "";
    var shown = 0;
    rows.forEach(function (r) {
      var p = (r && r.user_id) ? profileById(r.user_id) : null;
      var role = (p && p.business_role) || (r && r.business_role) || "";
      if (nearbyFilter !== "All" && role !== nearbyFilter) return;
      var nm = (p && p.name) || (r && r.name) || (r && r.display_name) || tr("Dost");
      var isMe = !!(r && r.user_id && r.user_id === me);
      var addr = (p && p.address) || (r && r.address) || "";
      var phone = (p && p.phone) || "";
      var tel = normPhone(phone);
      var roleHtml = role
        ? '<span class="map-user-role">' + esc(role) + '</span>'
        : '<span class="map-user-role map-user-role-none">' + esc(tr("Role set nahi hai")) + "</span>";
      html += '<div class="suggest-card">' +
        '<span class="map-user-avatar">' + avatarHtml((p && p.avatar_url) || (r && r.avatar_url), initials(nm)) + '</span>' +
        '<span class="suggest-main"><span class="map-user-name">' + esc(nm) + (isMe ? tr(" • Aap") : "") + "</span>" +
        roleHtml +
        (addr ? '<span class="map-user-addr">' + esc(addr) + "</span>" : "") +
        bharosaChipHtml(isMe ? null : (r && r.user_id)) + "</span>" +
        '<span class="suggest-side">' +
        (isMe ? "" : (tel
          ? '<a class="map-user-btn" href="tel:+' + tel + '">📞 ' + esc(tr("Call karein")) + "</a>" +
            '<a class="map-user-btn map-user-btn-wa" href="https://wa.me/' + tel + '" target="_blank" rel="noopener">💬 WhatsApp</a>'
          : '<span class="map-user-nophone">' + esc(tr("Phone number nahi diya")) + "</span>")) +
        "</span></div>";
      shown++;
    });
    listEl.innerHTML = html;
    if (!shown) setNearbyMsg(rows.length ? tr("Koi dukaan nahi mili") : tr("Abhi koi dost location share nahi kar raha"), false);
  }
  // Nearby list ka taaza fetch — map UI ko chhede baghair (refreshMap
  // mapWrap dobara dikha deta hai, is liye Nearby tab se ye halka
  // rasta use hota hai, refreshMap nahi).
  function refreshNearbyShops() {
    if (guestMode || !session) return;
    loadSharedLocations().then(function (res) {
      if (res && res.ok) { mapRowsCache = { rows: res.rows || [], isGuest: false }; renderNearbyShops(); }
      else setNearbyMsg(tr("Locations load nahi hui — internet check kar ke dobara try karein."), false);
    });
  }

  /* ---------- In-app Install button (v151) ----------
     PWA beforeinstallprompt — browser khud batata hai ke install
     mumkin hai ya nahi. Event aaye to button dikhao; prompt() par
     asal install dialog khulta hai. Event na aaye (pehle se installed /
     browser support nahi karta) to button chhupa rehta hai — kabhi dead
     button nahi. iPhone Safari mein beforeinstallprompt hota hi nahi —
     wahan button dabane par Share → "Add to Home Screen" ka tareeqa
     batata hai. Install ho jaye (appinstalled) to button khud chhup
     jata hai. */
  var installPromptEvent = null;
  function isIosSafari() {
    try { var ua = window.navigator.userAgent || ""; return /iPad|iPhone|iPod/.test(ua) && !window.MSStream; } catch (e) { return false; }
  }
  function isStandaloneMode() {
    try { return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || !!window.navigator.standalone; } catch (e) { return false; }
  }
  function renderInstallBtn() {
    var b = $("acctInstallBtn");
    if (!b) return;
    if (isStandaloneMode()) { b.hidden = true; return; }
    b.hidden = !(installPromptEvent || isIosSafari());
  }
  function setInstallMsg(t, ok) { var el = $("installMsg"); if (el) { el.textContent = t || ""; el.className = "msg" + (ok ? " ok" : t ? " err" : ""); } }
  function onInstallBtn() {
    if (installPromptEvent) {
      var ev = installPromptEvent;
      installPromptEvent = null;
      renderInstallBtn();
      try {
        var p = ev.prompt();
        if (p && p.then) p.then(function () { renderInstallBtn(); }).catch(function () {});
      } catch (e) {}
      return;
    }
    if (isIosSafari()) { setInstallMsg(tr("iPhone par: Safari mein Share button dabayein, phir \"Add to Home Screen\" chunein."), true); return; }
    setInstallMsg("", true);
  }
  window.addEventListener("beforeinstallprompt", function (e) {
    if (e && e.preventDefault) e.preventDefault();
    installPromptEvent = e;
    renderInstallBtn();
  });
  window.addEventListener("appinstalled", function () {
    installPromptEvent = null;
    renderInstallBtn();
  });

  function openPersonDetail(id) {
    if (!findPerson(id)) return;
    detailPersonId = id;
    renderPersonDetail();
    showView("detail");
  }
  function renderPersonDetail() {
    var id = detailPersonId;
    var p = findPerson(id);
    if (!p) { detailPersonId = null; $("detailName").textContent = "—"; $("detailSince").textContent = ""; $("detailTxns").innerHTML = ""; var bn = $("detailBanner"); if (bn) { bn.className = "detail-banner"; bn.innerHTML = ""; } navNoPush = true; try { showView("khata"); } finally { navNoPush = false; } return; }
    setDetailPdfMsg(""); // dost badle to purana PDF message na rahe
    var s = personStats(id);
    var netRs = roundRs(s.net); // v209: banner ki disha bhi gol rupay se — 0.33 baaqi tr("dene hain") na dikhaye
    var list = personTxns(id);
    var first = null;
    list.forEach(function (t) { var d = String(t.txn_date || ""); if (d && (!first || d < first)) first = d; });
    setAvatarEl($("detailAvatar"), p.avatar_url, initials(p.name || p.email));
    $("detailName").textContent = p.name || p.email;
    $("detailSince").textContent = first ? tr("Pehla len-den") + ": " + fmtDateLong(first) : tr("Abhi koi len-den nahi");
    var banner = $("detailBanner");
    if (netRs > 0) {
      banner.className = "detail-banner receive";
      banner.innerHTML = '<span class="db-icon">↓</span><strong>' + esc(fmtRs(netRs)) + '</strong><span>' + esc(tr("Maine lene hain")) + '</span>';
    } else if (netRs < 0) {
      banner.className = "detail-banner give";
      banner.innerHTML = '<span class="db-icon">↑</span><strong>' + esc(fmtRs(-netRs)) + '</strong><span>' + esc(tr("Maine dene hain")) + '</span>';
    } else {
      banner.className = "detail-banner settled";
      banner.innerHTML = '<span class="db-icon">✓</span><strong>' + esc(tr("Settled")) + '</strong><span>' + esc(tr("Koi balance nahi")) + '</span>';
    }
    $("detailSettleBtn").hidden = !s.net;
    renderDetailPay(); // v117: JazzCash/Easypaisa settle box
    var isManual = !!contactForPerson(id); // v154: linked row bhi dost hai (Remove + credit limit dikhao)
    $("detailRemoveBtn").hidden = !isManual;
    var linkBtn = $("detailLinkBtn");
    if (linkBtn) { var lc = contactForPerson(id); linkBtn.hidden = !(lc && !lc.linked_profile_id); }
    // v115: credit limit editor — sirf manual contacts (dukaan ke customers) ke liye.
    var creditBox = $("detailCreditBox");
    if (creditBox) {
      creditBox.hidden = !isManual;
      if (isManual) {
        var cc = contactForPerson(id);
        $("detailCreditLimit").value = (cc && cc.credit_limit != null && cc.credit_limit !== "") ? String(cc.credit_limit) : "";
        setDetailCreditMsg("");
      }
    }
    renderDetailTxns(list);
  }
  // v202: new-record heartbeat — a record counts as "new" while it was
  // created within the last 24 hours (deterministic, no server change,
  // no seen-tracking). Every such record pulses until it ages out.
  // Exactly 24h old (or older, or future-dated) is NOT new.
  var NEW_TXN_WINDOW_MS = 24 * 60 * 60 * 1000;
  function isNewTxn(t, nowMs) {
    if (!t || !t.created_at) return false;
    var ts = Date.parse(t.created_at);
    if (isNaN(ts)) return false;
    var now = (typeof nowMs === "number" ? nowMs : Date.now());
    return ts <= now && (now - ts) < NEW_TXN_WINDOW_MS;
  }
  function renderDetailTxns(list) {
    var me = myId();
    if (!list.length) {
      $("detailTxns").innerHTML = '<p class="empty">' + esc(tr("Abhi koi len-den nahi — neeche se pehla record add karein.")) + '</p>';
      refreshScrollHints();
      return;
    }
    // Newest first — defensive sort (API already returns this order, but the running
    // balance below is only right if the order is newest-first).
    var sorted = list.slice().sort(function (a, b) {
      var d = String(b.txn_date || "").localeCompare(String(a.txn_date || ""));
      if (d) return d;
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
    // Running balance, oldest first, then show newest first.
    var asc = sorted.slice().reverse();
    var runMinor = 0;
    var balById = {};
    asc.forEach(function (t) {
      var a = moneyToMinor(t.amount);
      if (t.payer_id === me) runMinor += a;
      else if (t.receiver_id === me) runMinor -= a;
      balById[t.id] = moneyFromMinor(runMinor);
    });
    var html = '<div class="dtable-head"><span>' + esc(tr("TIME")) + '</span><span>' + esc(tr("DIYE")) + '</span><span>' + esc(tr("LIYE")) + '</span></div>';
    sorted.forEach(function (t) {
      var a = Number(t.amount) || 0;
      var iGave = t.payer_id === me;
      var bal = balById[t.id];
      var balCls = bal > 0 ? "pos" : bal < 0 ? "neg" : "zero";
      var balText = bal > 0 ? "Bal: " + fmtRs(bal) + " · " + tr("lene hain")
        : bal < 0 ? "Bal: " + fmtRs(-bal) + " · " + tr("dene hain") : "Bal: Rs 0 · " + tr("settled");
      var timeStr = fmtTime(t.created_at);
      var btns = "";
      if (isTxnLocked(t)) {
        btns = '<span class="t-lock">🔒 ' + esc(tr("Locked")) + '</span>';
      } else if (t.created_by === me) {
        btns = '<span class="t-btns"><button class="btn-danger" type="button" data-edit="' + esc(t.id) + '">Edit</button>' +
          '<button class="btn-danger" type="button" data-del="' + esc(t.id) + '">Delete</button></span>';
      } else if (t.payer_id === me || t.receiver_id === me) {
        // v24.11: involved non-creator — sirf apne liye hide (Delete). Admin
        // normal view mein aam user hai — isAdmin() branch hata di gayi.
        btns = '<span class="t-btns"><button class="btn-danger" type="button" data-del="' + esc(t.id) + '">Delete</button></span>';
      }
      html += '<div class="drow split-clickable' + (isNewTxn(t) ? ' drow-new' : '') + '" data-txn-id="' + esc(t.id) + '" data-split-open="' + esc(t.id) + '" role="button" tabindex="0" aria-label="' + esc(tr("Tafseel dekhein")) + '">' +
        '<div class="d-time"><span class="d-ico ' + (iGave ? "up" : "down") + '">' + (iGave ? "↑" : "↓") + '</span>' +
        '<div><div class="d-date">' + esc(fmtDateLong(t.txn_date)) + (timeStr ? " · " + esc(timeStr) : "") + '</div>' +
        '<div class="d-note">' + esc(t.note || tr("Food")) + txnExtraMarkup(t, false) + splitBadgeMarkup(t) + '</div>' +
        '<div class="d-bal ' + balCls + '">' + esc(balText) + '</div>' + btns + '</div></div>' +
        '<div class="d-amt ' + (iGave ? "diye" : "") + '">' + (iGave ? '<span class="d-amt-val">' + esc(fmtRs(a)) + '</span>' + (t.photo ? '<span class="d-photo">' + txnPhotoMarkup(t) + '</span>' : '') : "") + '</div>' +
        '<div class="d-amt ' + (!iGave ? "liye" : "") + '">' + (!iGave ? '<span class="d-amt-val">' + esc(fmtRs(a)) + '</span>' + (t.photo ? '<span class="d-photo">' + txnPhotoMarkup(t) + '</span>' : '') : "") + '</div>' +
        '</div>';
    });
    $("detailTxns").innerHTML = html;
    refreshScrollHints();
  }
  function openAddFor(personId, dir) {
    // From the detail screen: open the add form, pre-filled for this person + direction.
    resetTxnForm();
    showView("khata");
    addForPersonId = personId; // v218: split khule to yehi dost tick mile
    var sel = $("txnPerson");
    if (sel) {
      sel.value = personId;
      // v218: detail id linked-contact row ki ho sakti hai jo dropdown mein
      // nahi hoti (wahan profile id hoti hai) — na mile to linked id lagao.
      if (sel.value !== personId) {
        var alt = null;
        myContacts.forEach(function (c) {
          if (c.id === personId && c.linked_profile_id) alt = c.linked_profile_id;
          if (c.linked_profile_id === personId) alt = c.id;
        });
        if (alt) { sel.value = alt; addForPersonId = alt; }
      }
      // v218 ROOT FIX: programmatic sel.value change event nahi bhejta, is
      // liye custom dropdown ka label purane (pehle) dost par atka rehta tha
      // — value sahi hoti thi, naam ghalat dikhta tha. Baaki har jagah
      // (edit, naya dost) cdSync tha, sirf yahan missing tha.
      cdSync(sel);
    }
    var radio = document.querySelector('input[name="txnDir"][value="' + dir + '"]');
    if (radio) radio.checked = true;
    var card = $("txnFormCard");
    if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
    var amt = $("txnAmount");
    if (amt) setTimeout(function () { amt.focus({ preventScroll: true }); }, 400);
  }

  function renderPersonSelect() {
    var me = myId();
    var sel = $("txnPerson");
    var prev = sel.value;
    var html = "";
    var real = "";
    profiles.forEach(function (p) {
      if (p.id === me) return;
      real += '<option value="' + esc(p.id) + '">' + esc(p.name || p.email) + '</option>';
    });
    if (real) html += '<optgroup label="' + esc(tr("App par dost")) + '">' + real + '</optgroup>';
    var manual = "";
    myContacts.forEach(function (c) {
      // v154: profile se jura contact (linked row, ya purani id=profile-id
      // row) "App par dost" mein pehle se hai — manual list mein dobara
      // nahi (warna us ki value row-UUID hoti aur record ghalat shakhs
      // se jur jata). Sirf asal manual dost yahan aate hain.
      if (c.linked_profile_id) return;
      var isProfile = false;
      profiles.forEach(function (p) { if (p.id === c.id) isProfile = true; });
      if (isProfile) return;
      manual += '<option value="' + esc(c.id) + '">' + esc(c.name || tr("Unknown")) + '</option>';
    });
    if (manual) html += '<optgroup label="Mere contacts (manual)">' + manual + '</optgroup>';
    sel.innerHTML = html || tr('<option value="">(koi dost nahi)</option>');
    if (prev) sel.value = prev;
    cdSync(sel); // v73: custom dropdown ka label + menu fresh karo
  }

  function renderTxnFilterOptions() {
    // v153: History band ho to filter options rebuild mat karo — kholte hi handler render karta hai.
    var hv = $("historyView"); if (hv && hv.hidden) return;
    var sel = $("txnFilterPerson");
    var prev = sel.value;
    var html = '<option value="">All</option>';
    profiles.forEach(function (p) {
      html += '<option value="' + esc(p.id) + '">' + esc(p.name || p.email) + '</option>';
    });
    myContacts.forEach(function (c) {
      // v154: profile se jura contact yahan dobara nahi (profile list mein
      // pehle se hai) — warna filter ki value row-UUID hoti aur koi record
      // match na karta.
      if (c.linked_profile_id) return;
      var isProfile = false;
      profiles.forEach(function (p) { if (p.id === c.id) isProfile = true; });
      if (isProfile) return;
      html += '<option value="' + esc(c.id) + '">' + esc(c.name || tr("Unknown")) + ' (manual)</option>';
    });
    sel.innerHTML = html;
    if (prev) sel.value = prev;
    cdSync(sel); // v73: custom dropdown ka label + menu fresh karo
  }

  function filteredTxns(base) { // v153: base diya ho to visibleTxns() dobara mat compute karo (renderTxns single pass)
    var q = txnSearchText.trim().toLowerCase();
    var me = myId(); // v222: aam History/CSV mein bhi sirf mere records
    return (base || visibleTxns()).filter(function (t) {
      if (t.payer_id !== me && t.receiver_id !== me) return false;
      if (txnFilterPerson && t.payer_id !== txnFilterPerson && t.receiver_id !== txnFilterPerson) return false;
      if (txnFromDate && String(t.txn_date || "") < txnFromDate) return false;
      if (txnToDate && String(t.txn_date || "") > txnToDate) return false;
      if (!q) return true;
      var hay = (profileName(t.payer_id) + " " + profileName(t.receiver_id) + " " + (t.note || "") + " " + String(t.amount) + " " + fmtDate(t.txn_date)).toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }
  function csvCell(v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; }
  function exportCsv() {
    var list = filteredTxns();
    if (!list.length) { setTxnMsg(tr("Download ke liye koi record nahi."), false); return; }
    var rows = [["Date", "Giver", "Receiver", "Amount (Rs)", "Food / Note"]];
    list.forEach(function (t) {
      rows.push([fmtDate(t.txn_date), profileName(t.payer_id), profileName(t.receiver_id), roundRs(Number(t.amount) || 0), t.note || "Food"]); // v209: CSV mein bhi poora rupee
    });
    var csv = rows.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n");
    var blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "easy-khata-" + todayLocal() + ".csv";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    setTxnMsg(tr("CSV download ho gaya (") + list.length + " records).", true);
  }
  // v77: JSON backup/restore — poora hisaab (dost + len-den + hidden flags) aik
  // file mein. Backup kabhi delete NAHI karta; restore sirf UPSERT karta hai
  // (PostgREST on_conflict=id + resolution=merge-duplicates), is liye dobara
  // restore karna bhi safe hai — duplicate nahi bante. Guest mode mein sab
  // kuch local hai (ZERO network): export guest store, import usi mein merge.
  var BACKUP_MARKER = "easy-khata-backup";
  function setAcctJsonMsg(text, ok) {
    var el = $("acctJsonMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function buildBackupJson() {
    var data = {
      app: BACKUP_MARKER, version: 1,
      exported_at: new Date().toISOString(),
      user_id: guestMode ? guestMeId : myId(),
      contacts: (myContacts || []).map(function (c) {
        return { id: c.id, name: c.name, phone: c.phone || null, workspace_id: c.workspace_id || currentWorkspaceId };
      }),
      txns: (txns || []).map(function (t) {
        return { id: t.id, payer_id: t.payer_id, receiver_id: t.receiver_id, amount: t.amount, note: t.note || "", txn_date: t.txn_date, created_by: t.created_by, workspace_id: t.workspace_id, created_at: t.created_at };
      }),
      hidden: Object.keys(hiddenTxnIds)
    };
    return JSON.stringify(data);
  }
  function exportJsonBackup() {
    var blob = new Blob([buildBackupJson()], { type: "application/json;charset=utf-8" });
    downloadBlob(blob, "easy-khata-backup-" + todayLocal() + ".json");
    setAcctJsonMsg(tr("JSON backup download ho gaya (") + (txns || []).length + " records, " + (myContacts || []).length + tr(" dost)."), true);
  }
  function parseBackupJson(text) {
    var d;
    try { d = JSON.parse(text); } catch (e) { return { error: tr("Ye file Easy Khata ka backup nahi lagti — JSON nahi hai.") }; }
    if (!d || d.app !== BACKUP_MARKER || d.version !== 1 || !Array.isArray(d.contacts) || !Array.isArray(d.txns)) {
      return { error: tr("Ye file Easy Khata ka backup nahi hai.") };
    }
    if (d.contacts.length > 5000 || d.txns.length > 10000) return { error: tr("Backup file bohot bari hai — ye Easy Khata ka backup nahi lagti.") };
    var contacts = [], txns = [], hidden = [];
    d.contacts.forEach(function (c) {
      if (c && typeof c.id === "string" && c.id && typeof c.name === "string" && c.name.trim()) {
        contacts.push({ id: c.id, name: String(c.name).slice(0, 200), phone: typeof c.phone === "string" ? c.phone.slice(0, 30) : null, workspace_id: typeof c.workspace_id === "string" ? c.workspace_id : null });
      }
    });
    d.txns.forEach(function (t) {
      if (t && typeof t.id === "string" && t.id && typeof t.payer_id === "string" && t.payer_id
        && typeof t.receiver_id === "string" && t.receiver_id && typeof t.amount === "number"
        && t.amount > 0 && t.amount <= 10000000 && Math.abs(t.amount * 100 - Math.round(t.amount * 100)) < 1e-7 && typeof t.txn_date === "string" && /^\d{4}-\d{2}-\d{2}/.test(t.txn_date)) {
        txns.push({ id: t.id, payer_id: t.payer_id, receiver_id: t.receiver_id, amount: t.amount, note: typeof t.note === "string" ? t.note.slice(0, 500) : "", txn_date: t.txn_date.slice(0, 10), created_by: typeof t.created_by === "string" ? t.created_by : null, workspace_id: typeof t.workspace_id === "string" ? t.workspace_id : null, created_at: typeof t.created_at === "string" ? t.created_at : null });
      }
    });
    if (Array.isArray(d.hidden)) d.hidden.forEach(function (id) { if (typeof id === "string" && id) hidden.push(id); });
    return { data: { contacts: contacts, txns: txns, hidden: hidden, meId: typeof d.user_id === "string" ? d.user_id : "" } };
  }
  function restoreBackupOnline(data) {
    var me = myId();
    var cJobs = data.contacts.map(function (c) {
      return sb("khata_contacts?on_conflict=id", { method: "POST", prefer: "return=minimal,resolution=merge-duplicates", body: { id: c.id, owner_id: me, workspace_id: c.workspace_id || currentWorkspaceId, name: c.name, phone: c.phone || null } });
    });
    return Promise.all(cJobs).then(function (cRes) {
      var cOk = cRes.filter(function (r) { return r.ok; }).length;
      var tJobs = data.txns.map(function (t) {
        // created_by hamesha me: RLS insert mein created_by = auth.uid() chahiye;
        // payer/receiver/amount/date waisay hi rehte hain — hisaab same hai.
        return sb("khata_transactions?on_conflict=id", { method: "POST", prefer: "return=minimal,resolution=merge-duplicates", body: { id: t.id, payer_id: t.payer_id, receiver_id: t.receiver_id, amount: t.amount, note: t.note || "", txn_date: t.txn_date, created_by: me, workspace_id: t.workspace_id || currentWorkspaceId, created_at: t.created_at || new Date().toISOString() } });
      });
      return Promise.all(tJobs).then(function (tRes) {
        var tOk = tRes.filter(function (r) { return r.ok; }).length;
        var hJobs = (data.hidden || []).map(function (id) {
          return sb("khata_txn_hidden?on_conflict=txn_id,user_id", { method: "POST", prefer: "return=minimal,resolution=merge-duplicates", body: { txn_id: id, user_id: me } });
        });
        return Promise.all(hJobs).then(function (hRes) {
          var hOk = hRes.filter(function (r) { return r.ok; }).length;
          var failed = (data.contacts.length - cOk) + (data.txns.length - tOk) + ((data.hidden || []).length - hOk);
          loadAll();
          setAcctJsonMsg(tr("Restore ho gaya: ") + cOk + "/" + data.contacts.length + tr(" dost, ") + tOk + "/" + data.txns.length + " records, " + hOk + " hidden." + (failed ? " " + failed + tr(" fail hue (shayad doosre account ka data ho).") : ""), (cOk + tOk) > 0);
        });
      });
    }).catch(function () {
      setAcctJsonMsg(tr("Restore nahi ho saka — internet check karke dobara koshish karein."), false);
    });
  }
  function restoreBackupGuest(data) {
    // Guest store (local) mein merge — id se dedupe, kuch delete nahi hota.
    // Doosre device ke guest backup ka me.id is device ke guestMeId se map hota
    // hai (wahi pattern jo doGuestMigration mein hai).
    var fileMe = data.meId || "";
    var mapId = function (id) { return id === fileMe ? guestMeId : id; };
    var cSeen = {}, tSeen = {}, hSet = {};
    (myContacts || []).forEach(function (c) { cSeen[c.id] = true; });
    (txns || []).forEach(function (t) { tSeen[t.id] = true; });
    Object.keys(hiddenTxnIds).forEach(function (id) { hSet[id] = true; });
    var cNew = 0, tNew = 0;
    data.contacts.forEach(function (c) {
      if (cSeen[c.id]) return;
      myContacts.push({ id: c.id, name: c.name, phone: c.phone || null });
      cSeen[c.id] = true; cNew++;
    });
    data.txns.forEach(function (t) {
      if (tSeen[t.id]) return;
      txns.push({ id: t.id, payer_id: mapId(t.payer_id), receiver_id: mapId(t.receiver_id), amount: t.amount, note: t.note || "", txn_date: t.txn_date, created_by: mapId(t.created_by || ""), created_at: t.created_at || new Date().toISOString() });
      tSeen[t.id] = true; tNew++;
    });
    (data.hidden || []).forEach(function (id) { hSet[id] = true; });
    hiddenTxnIds = hSet;
    saveGuestStore();
    renderAll();
    setAcctJsonMsg(tr("Restore ho gaya: ") + cNew + tr(" naye dost, ") + tNew + tr(" naye records. Pehle wala hisaab waisa hi hai."), true);
  }
  function onJsonRestoreFile(ev) {
    var input = ev.target;
    var file = input && input.files && input.files[0];
    if (input) input.value = ""; // dobara wohi file chuni ja sake
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setAcctJsonMsg(tr("File bohot bari hai (5 MB se zyada) — backup file chhoti hoti hai."), false); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var parsed = parseBackupJson(String(reader.result || ""));
      if (parsed.error) { setAcctJsonMsg(parsed.error, false); return; }
      if (guestMode) restoreBackupGuest(parsed.data);
      else restoreBackupOnline(parsed.data);
    };
    reader.onerror = function () { setAcctJsonMsg(tr("File parhi nahi gayi — dobara koshish karein."), false); };
    reader.readAsText(file);
  }
  // v78: PIN Lock — 4-digit app lock. Phone kisi ko do to hisaab na dikhe.
  // IMAANDARI NOTE: PIN sirf casual snooping se bachata hai — ye encryption
  // NAHI hai. PIN ka raw text KAHIN save nahi hota, sirf salt+hash
  // (cyrb53) localStorage mein rehta hai. Asal recovery account ka password
  // hai: PIN bhool jao to logout → dobara login → PIN dobara set karo.
  // Guest mode mein koi password nahi hota, is liye wahan PIN bhool jane ka
  // matlab hai guest hisaab DELETE (reset se pehle saaf bataya jata hai).
  var PIN_KEY = "easykhata_pin_v1";
  function pinHash(pin, salt) {
    var s = salt + ":" + pin, h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16) + (h1 >>> 0).toString(16);
  }
  function pinStored() {
    try {
      var r = JSON.parse(window.localStorage.getItem(PIN_KEY) || "null");
      return (r && typeof r.salt === "string" && typeof r.hash === "string") ? r : null;
    } catch (e) { return null; }
  }
  function pinIsSet() { return !!pinStored(); }
  function pinCheck(pin) { var s = pinStored(); return !!s && pinHash(pin, s.salt) === s.hash; }
  function pinSet(pin) {
    var salt = newUuid();
    try { window.localStorage.setItem(PIN_KEY, JSON.stringify({ salt: salt, hash: pinHash(pin, salt) })); } catch (e) {}
  }
  function pinClear() { try { window.localStorage.removeItem(PIN_KEY); } catch (e) {} }
  var pinFails = 0, pinLockedUntil = 0, pinHiddenAt = 0, pinLockCountdownId = 0;
  function stopPinLockCountdown() { if (pinLockCountdownId) { clearInterval(pinLockCountdownId); pinLockCountdownId = 0; } } // v86
  var pinEntry = "";
  function pinRenderDots() {
    var dots = document.querySelectorAll("#pinLockDots span");
    dots.forEach(function (d, i) { d.classList.toggle("filled", i < pinEntry.length); });
  }
  function pinKeyPress(k) {
    if (Date.now() < pinLockedUntil) return;
    if (k === "del") pinEntry = pinEntry.slice(0, -1);
    else if (/^\d$/.test(k) && pinEntry.length < 4) pinEntry += k;
    pinRenderDots();
    if (pinEntry.length === 4) tryPinUnlock();
  }
  function pinLockIsOpen() { var o = $("pinLockOverlay"); return !!(o && !o.hidden); } // v257
  function showPinLock() {
    var o = $("pinLockOverlay");
    if (!o) return;
    if (!o.hidden) return; // v257: pehle se khula ho to dobara render/reset NAHI — likhe digits, fails, msg sab mehfooz (bar bar refresh wala bug)
    pinFails = 0;
    stopPinLockCountdown(); // v86: purana countdown na chale
    var msg = $("pinLockMsg"); if (msg) msg.textContent = "";
    pinEntry = ""; pinRenderDots();
    $("pinLockUnlockBtn").disabled = false;
    o.hidden = false;
  }
  function hidePinLock() { var o = $("pinLockOverlay"); if (o) o.hidden = true; }
  function maybeShowPinLock() { if (pinIsSet()) showPinLock(); }
  function tryPinUnlock() {
    var pin = pinEntry;
    var msg = $("pinLockMsg");
    if (Date.now() < pinLockedUntil) { msg.textContent = tr("Bohot koshishen — thodi der ruk kar dobara try karein."); return; }
    if (!/^\d{4}$/.test(pin)) { msg.textContent = tr("4-digit PIN likhein."); return; }
    if (pinCheck(pin)) { pinFails = 0; stopPinLockCountdown(); hidePinLock(); if (window.__ekPendingUpdateReload) { window.__ekPendingUpdateReload = false; window.location.reload(); } return; } // v257: update reload unlock ke baad
    pinFails++;
    pinEntry = ""; pinRenderDots();
    shakeAppDialog(); // v86: ghalat PIN par halki si shake
    if (pinFails >= 5) {
      pinLockedUntil = Date.now() + 30000;
      $("pinLockUnlockBtn").disabled = true;
      var remain = 30; // v86: live countdown (30, 29, 28...)
      msg.textContent = tr("5 dafa ghalat PIN — ") + remain + tr(" second ruk kar dobara try karein.");
      stopPinLockCountdown();
      pinLockCountdownId = setInterval(function () {
        remain--;
        if (remain <= 0) {
          stopPinLockCountdown();
          $("pinLockUnlockBtn").disabled = false;
          msg.textContent = "";
          pinEntry = ""; pinRenderDots();
          return;
        }
        msg.textContent = tr("5 dafa ghalat PIN — ") + remain + tr(" second ruk kar dobara try karein.");
      }, 1000);
    } else {
      msg.textContent = tr("Ghalat PIN hai (") + pinFails + "/5).";
    }
  }
  async function pinForgot() {
    if (guestMode) {
      var okG = await appConfirmDouble(tr("Guest mode mein PIN bhool jane par hisaab wapas NAHI mil sakta. Reset karne se is device ka guest hisaab DELETE ho jayega. Pakka reset karein?"), { title: "PIN bhool gaye?", okText: tr("Haan, reset karein"), cancelText: "Wapas" });
      if (!okG) return;
      pinClear();
      try { window.localStorage.removeItem(GUEST_KEY); } catch (e) {}
      window.location.reload();
      return;
    }
    var ok = await appConfirm(tr("PIN reset karne ke liye logout hona parega. Dobara login karne ke baad PIN dobara set kar sakte hain. Aap ka hisaab account mein mehfooz hai."), { title: "PIN bhool gaye?", okText: tr("Logout karein"), cancelText: "Wapas" });
    if (!ok) return;
    pinClear();
    saveSession(null);
    hidePinLock();
    showAuth();
  }
  // v86: PIN setup — aik hi dialog mein saare steps (stayOpen): pehla
  // PIN dalne ke baad confirm wala page khulte waqt KOI blink/refresh nahi
  // (overlay band nahi hota, keyboard bhi khula rehta hai). Ghalat PIN ya
  // mismatch par flow ABORT nahi hota — usi dialog mein dobara mauka milta
  // hai (shake + error message). 4 digits type karte hi auto-Continue.
  async function managePinLock() {
    var PIN_OPTS = { title: "PIN Lock", inputType: "text", masked: true, okText: "Continue", cancelText: "Wapas", stayOpen: true, autoSubmitLength: 4, inputmode: "numeric", maxlength: 4 };
    function pinStep(msg, okText) {
      var o = Object.assign({}, PIN_OPTS, { okText: okText || "Continue" });
      return appPrompt(msg, "", o);
    }
    if (pinIsSet()) {
      // v89: maujooda PIN — lock screen jaisa hi 5-ghalat rule (pehle
      // change flow mein infinite retry thi, brute-force ka rasta khula tha).
      var curMsg = tr("Maujooda PIN likhein:");
      var curFails = 0;
      while (true) {
        var cur = await pinStep(curMsg, "Continue");
        if (cur === null) return;
        if (pinCheck((cur || "").trim())) break;
        curFails++;
        if (curFails >= 5) {
          await appDialog(tr("5 dafa ghalat PIN — PIN change band ho gaya. Dobara Account se try karein."), { mode: "notice", title: "PIN Lock" });
          return;
        }
        shakeAppDialog();
        curMsg = tr("Ghalat PIN hai — dobara try karein:");
      }
      // v89: PIN band karna ab saaf choice hai — khaali field + Continue ka
      // chhupa hua tareeqa nahi (phone par samajh nahi aata tha). Choice aur
      // off-confirm dono stayOpen — overlay beech mein band nahi hota.
      var choice = await appConfirm(tr("PIN Lock band karein ya naya PIN set karein?"), { title: "PIN Lock", okText: tr("PIN band karein"), cancelText: tr("Naya PIN set karein"), stayOpen: true });
      if (choice) {
        var off = await appConfirm(tr("PIN Lock band kar dein? Is ke baad app khulte hi PIN nahi poochha jayega."), { title: "PIN Lock", okText: tr("Band karein"), cancelText: "Wapas", stayOpen: true });
        if (!off) return;
        pinClear();
        renderPinLockMenu();
        await appDialog(tr("PIN Lock band ho gaya."), { mode: "notice", title: "PIN Lock" });
        return;
      }
      var nextMsg = tr("Naya 4-digit PIN likhein:");
      var next = "";
      while (true) {
        next = await pinStep(nextMsg, "Continue");
        if (next === null) return;
        next = (next || "").trim();
        if (next === "" || /^\d{4}$/.test(next)) break;
        shakeAppDialog();
        nextMsg = tr("PIN sirf 4 digits ka hota hai (jaise 1234):");
      }
      if (next === "") {
        // Fallback: khaali naya PIN ab bhi band karta hai (purana tareeqa).
        var off2 = await appConfirm(tr("PIN Lock band kar dein? Is ke baad app khulte hi PIN nahi poochha jayega."), { title: "PIN Lock", okText: tr("Band karein"), cancelText: "Wapas", stayOpen: true });
        if (!off2) return;
        pinClear();
        renderPinLockMenu();
        await appDialog(tr("PIN Lock band ho gaya."), { mode: "notice", title: "PIN Lock" });
        return;
      }
      var againMsg = tr("Naya PIN dobara likhein:");
      while (true) {
        var again = await pinStep(againMsg, tr("Save karein"));
        if (again === null) return;
        if ((again || "").trim() === next) break;
        shakeAppDialog();
        againMsg = tr("Dono PIN same nahi — dobara likhein:");
      }
      pinSet(next);
      renderPinLockMenu();
      await appDialog(tr("PIN change ho gaya. App agli dafa khulte hi PIN poochhega."), { mode: "notice", title: "PIN Lock" });
      return;
    }
    var pin1Msg = tr("4-digit PIN set karein (jaise 1234):");
    var pin1 = "";
    while (true) {
      pin1 = await pinStep(pin1Msg, "Continue");
      if (pin1 === null) return;
      pin1 = (pin1 || "").trim();
      if (/^\d{4}$/.test(pin1)) break;
      shakeAppDialog();
      pin1Msg = tr("PIN sirf 4 digits ka hota hai (jaise 1234):");
    }
    var pin2Msg = tr("PIN dobara likhein:");
    while (true) {
      var pin2 = await pinStep(pin2Msg, tr("Save karein"));
      if (pin2 === null) return;
      if ((pin2 || "").trim() === pin1) break;
      shakeAppDialog();
      pin2Msg = tr("Dono PIN same nahi — dobara likhein:");
    }
    pinSet(pin1);
    renderPinLockMenu();
    await appDialog(tr("PIN Lock set ho gaya. App agli dafa khulte hi PIN poochhega — aur Account se abhi bhi lock kar sakte hain."), { mode: "notice", title: "PIN Lock" });
  }
  function renderPinLockMenu() {
    var label = $("acctPinLockLabel");
    if (label) label.textContent = pinIsSet() ? tr("PIN Lock — change / band karein") : tr("PIN Lock set karein");
    var lockBtn = $("acctLockNowBtn");
    if (lockBtn) lockBtn.hidden = !pinIsSet();
  }
  // Auto-relock: app 10 minute se zyada background mein rahi to wapas aate
  // hi PIN poochho (phone kisi ko dene wali surat mein).
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { pinHiddenAt = Date.now(); }
    else if (pinHiddenAt && Date.now() - pinHiddenAt > 10 * 60 * 1000) { pinHiddenAt = 0; maybeShowPinLock(); }
  });
  // v75: report libs LAZY load — jsPDF (~364KB) + xlsx-js-style (~425KB)
  // pehli visit par download NAHI hote; sirf jab export button dabao.
  // SRI hash wahi jo index.html ke (hataye gaye) tags par tha. SW inhein
  // pehli use ke baad offline ke liye cache karta hai. Load fail ho to
  // promise null deta hai aur agli koshish dobara try karti hai.
  // v91: SELF-HOSTED (vendor/) — CDN load leased-browser profile mein bar
  // bar fail hota tha (network/CSP/SRI/CORS sab theek thay, phir bhi script
  // load nahi hoti thi); same-origin load ko koi bahari rok nahi sakti.
  // Bytes + SRI hash CDN wali files jese hi hain (curl se verify kiye).
  var REPORT_LIBS = {
    jspdf: { url: "vendor/jspdf.umd.min.js", integrity: "sha384-JcnsjUPPylna1s1fvi1u12X5qjY5OL56iySh75FdtrwhO/SWXgMjoVqcKyIIWOLk", global: function () { return (window.jspdf && window.jspdf.jsPDF) || window.jsPDF || null; } },
    xlsx: { url: "vendor/xlsx.bundle.js", integrity: "sha384-OUW9euuUyxyHcAhTqbhI+Iyb8LMssXt/cpz0yXhs9UWG2/R/uaWdakx/4cfww7Vb", global: function () { return window.XLSX || null; } },
    // v108: share QR (barcode) — qrcode-generator 1.4.4 (MIT), self-hosted; sirf jab share sheet khole.
    qrcode: { url: "vendor/qrcode.js", integrity: "sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k", global: function () { return window.qrcode || null; } }
  };
  var reportLibLoading = {};
  function ensureReportLib(kind) {
    var lib = REPORT_LIBS[kind];
    var existing = lib.global();
    if (existing) return Promise.resolve(existing);
    if (reportLibLoading[kind]) return reportLibLoading[kind];
    reportLibLoading[kind] = new Promise(function (resolve) {
      var s = document.createElement("script");
      s.src = lib.url; s.setAttribute("integrity", lib.integrity); s.setAttribute("crossorigin", "anonymous"); s.async = true;
      s.onload = function () { var g = lib.global(); if (!g) reportLibLoading[kind] = null; resolve(g); };
      s.onerror = function () { reportLibLoading[kind] = null; resolve(null); };
      document.head.appendChild(s);
    });
    return reportLibLoading[kind];
  }
  // Khata screen PDF: current user's own transactions in the active group,
  // respecting the live search, member and date filters. Never export another
  // member's personal ledger just because the group ledger is shared.
  async function exportFilteredLedgerPdf() {
    var PdfCtor = await ensureReportLib("jspdf");
    if (!PdfCtor) { setTxnMsg(tr("PDF tayyar nahi ho saki. Internet check karke dobara try karein."), false); return; }
    try {
      var me = myId();
      var list = filteredTxns().filter(function (t) {
        return t.payer_id === me || t.receiver_id === me;
      }).slice().sort(function (a, b) {
        var d = String(b.txn_date || "").localeCompare(String(a.txn_date || ""));
        return d || String(b.created_at || "").localeCompare(String(a.created_at || ""));
      });
      if (!list.length) { setTxnMsg(tr("Is filter mein aap ka koi record nahi mila."), false); return; }

      var givenMinor = 0, takenMinor = 0, people = {};
      list.forEach(function (t) {
        var amount = moneyToMinor(t.amount);
        var otherId = t.payer_id === me ? t.receiver_id : t.payer_id;
        if (!people[otherId]) people[otherId] = {
          name: profileName(otherId), givenMinor: 0, takenMinor: 0
        };
        if (t.payer_id === me) {
          givenMinor += amount;
          people[otherId].givenMinor += amount;
        } else {
          takenMinor += amount;
          people[otherId].takenMinor += amount;
        }
      });
      var given = moneyFromMinor(givenMinor);
      var taken = moneyFromMinor(takenMinor);
      var net = moneyFromMinor(givenMinor - takenMinor);
      var peopleList = Object.keys(people).map(function (id) {
        var p = people[id];
        p.given = moneyFromMinor(p.givenMinor);
        p.taken = moneyFromMinor(p.takenMinor);
        p.net = moneyFromMinor(p.givenMinor - p.takenMinor);
        return p;
      }).sort(function (a, b) { return b.net - a.net; });

      var active = workspaces.filter(function (w) { return w.id === currentWorkspaceId; })[0];
      var spaceName = active ? active.name : (guestMode ? tr("Personal hisaab") : "Personal");
      var base = pdfBase(new PdfCtor({ unit: "pt", format: "a4" }));
      var doc = base.doc, M = base.M, R = base.R, C = base.C;
      var rangeText = txnFromDate || txnToDate
        ? tr("Muddat: ") + (txnFromDate ? fmtDate(txnFromDate) : tr("Shuru se")) + tr(" se ") + (txnToDate ? fmtDate(txnToDate) : tr("Aaj tak"))
        : tr("Muddat: Tamam tareekhein");
      var extraFilters = [];
      if (txnFilterPerson) extraFilters.push(tr("Dost: ") + profileName(txnFilterPerson));
      if (txnSearchText.trim()) extraFilters.push("Search: " + txnSearchText.trim());

      base.headerBand(tr("Hisaab Report"), fmtDateLong(todayLocal()));
      base.metaLine(tr("Naam: ") + myName() + "  |  Group: " + spaceName);
      base.metaLine(rangeText + (extraFilters.length ? "  |  " + extraFilters.join("  |  ") : "") + tr("  |  Aap ke records: ") + list.length);
      base.summaryCards([
        { label: tr("Aap ne diye"), value: fmtRs(given), color: C.red },
        { label: tr("Aap ko mile"), value: fmtRs(taken), color: C.green },
        { label: "Net balance", value: netSignedTxt(net), color: C.blue }
      ]);

      base.section(tr("Doston ka hisaab"));
      base.metaLine(tr("(+ ka matlab dost aap ko denge, - ka matlab aap dost ko denge)"));
      function peopleHead() {
        base.tableHead([
          { t: tr("Dost"), x: M, maxW: 190 },
          { t: tr("Aap ne diye"), x: 310, align: "right", maxW: 76 },
          { t: tr("Aap ko mile"), x: 400, align: "right", maxW: 76 },
          { t: "Balance", x: R, align: "right", maxW: 110 }
        ]);
      }
      peopleHead();
      if (!peopleList.length) base.emptyBox(tr("Abhi koi dost ya record nahi."));
      peopleList.forEach(function (p, i) {
        if (base.needPage(14)) peopleHead();
        base.tableRow([
          { t: p.name || tr("Unknown"), x: M, maxW: 190 },
          { t: fmtRs(p.given), x: 310, align: "right", maxW: 76 },
          { t: fmtRs(p.taken), x: 400, align: "right", maxW: 76 },
          { t: (p.net >= 0 ? "+ " : "- ") + fmtRs(Math.abs(p.net)), x: R, align: "right", maxW: 110 }
        ], i % 2 === 1);
      });
      if (peopleList.length) base.totalsRow([
        { t: "Total", x: M, maxW: 190 },
        { t: fmtRs(given), x: 310, align: "right", maxW: 76 },
        { t: fmtRs(taken), x: 400, align: "right", maxW: 76 },
        { t: netSignedTxt(net), x: R, align: "right", maxW: 110 }
      ]);

      base.section(tr("Len-den ki tafseel (") + list.length + " records)");
      function historyHead() {
        base.tableHead([
          { t: tr("Tareekh"), x: M, maxW: 54 },
          { t: tr("Dene wala"), x: 100, maxW: 105 },
          { t: tr("Lene wala"), x: 214, maxW: 105 },
          { t: tr("Raqam"), x: 420, align: "right", maxW: 72 },
          { t: "Note", x: 430, maxW: 125 }
        ]);
      }
      historyHead();
      var historyTotalMinor = 0;
      list.forEach(function (t, i) {
        if (base.needPage(14)) historyHead();
        historyTotalMinor += moneyToMinor(t.amount);
        base.tableRow([
          { t: fmtDate(t.txn_date), x: M, maxW: 54 },
          { t: profileName(t.payer_id), x: 100, maxW: 105 },
          { t: profileName(t.receiver_id), x: 214, maxW: 105 },
          { t: fmtRs(t.amount), x: 420, align: "right", maxW: 72 },
          { t: t.note || "Food", x: 430, maxW: 125 }
        ], i % 2 === 1);
      });
      base.totalsRow([
        { t: "Total", x: M, maxW: 54 },
        { t: "", x: 100 },
        { t: "", x: 214 },
        { t: fmtRs(moneyFromMinor(historyTotalMinor)), x: 420, align: "right", maxW: 72 },
        { t: "", x: 430 }
      ]);
      base.addFooter();
      var safeName = base.fileName(myName());
      var safeSpace = base.fileName(spaceName);
      var link = document.createElement("a");
      var blob = doc.output("blob");
      link.href = URL.createObjectURL(blob);
      link.download = "Easy-Khata-" + safeName + "-" + safeSpace + "-" + todayLocal() + ".pdf";
      document.body.appendChild(link);
      link.click();
      setTimeout(function () { URL.revokeObjectURL(link.href); link.remove(); }, 500);
      setTxnMsg(tr("Aap ki PDF report download ho gayi (") + list.length + " records).", true);
    } catch (e) {
      setTxnMsg(tr("PDF report nahi ban saki. Dobara koshish karein."), false);
    }
  }

  function setAcctBackupMsg(text, ok) {
    var el = $("acctBackupMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  // v24.5: PDF Report — poora hisaab ek saaf professional PDF mein (Account
  // menu mein CSV backup ke saath). v24.9: PROFESSIONAL REDESIGN — navy
  // header band, 3 summary cards, navy table header + zebra rows + totals
  // row, designed empty state. Sirf jsPDF primitives (rect/text/line) — koi
  // extra PDF lib nahi. jsPDF CDN se (UMD) — load na ho to saaf error, kabhi
  // silent fail ya crash nahi. Sirf in-memory data use hoti hai, is liye
  // guest mode mein bhi chalta hai (koi server call nahi).
  // PDF mein sirf Roman Urdu/Latin text hota hai (jsPDF standard font).
  function fullReportData() {
    var me = myId();
    var givenMinor = 0, takenMinor = 0;
    // v222: poori report (PDF/Excel) ki list bhi sirf mere records —
    // doosron ke aapas ke len-den meri report mein nahi aane chahiye.
    var list = visibleTxns().filter(function (t) { return t.payer_id === me || t.receiver_id === me; })
      .slice().sort(function (a, b) { return String(b.txn_date || "").localeCompare(String(a.txn_date || "")); });
    list.forEach(function (t) {
      var a = moneyToMinor(t.amount);
      if (t.payer_id === me) givenMinor += a;
      if (t.receiver_id === me) takenMinor += a;
    });
    var given = moneyFromMinor(givenMinor), taken = moneyFromMinor(takenMinor);
    var map = peopleMap();
    var people = Object.keys(map).map(function (k) { return map[k]; }).filter(function (p) { return p.givenMinor + p.takenMinor > 0; });
    people.sort(function (a, b) { return b.net - a.net; });
    return { list: list, given: given, taken: taken, net: moneyFromMinor(givenMinor - takenMinor), people: people };
  }
  // v24.9: per-person report data (PDF + Excel dono use karte hain) —
  // newest-first list + oldest-first running balance (renderDetailTxns logic).
  function personReportData(personId) {
    var me = myId();
    var sorted = personTxns(personId).slice().sort(function (a, b) {
      var d = String(b.txn_date || "").localeCompare(String(a.txn_date || ""));
      if (d) return d;
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
    var asc = sorted.slice().reverse();
    var runMinor = 0, balById = {};
    asc.forEach(function (t) {
      var a = moneyToMinor(t.amount);
      if (t.payer_id === me) runMinor += a;
      else if (t.receiver_id === me) runMinor -= a;
      balById[t.id] = moneyFromMinor(runMinor);
    });
    return { sorted: sorted, balById: balById };
  }
  function netSignedTxt(net) {
    return (net >= 0 ? "+ " : "− ") + fmtRs(Math.abs(net));
  }
  // v24.9: shared PDF layout — exportPdf (poora hisaab) aur exportPersonPdf
  // (aik dost ka hisaab) dono isi factory se page banate hain.
  function pdfBase(doc) {
    var W = 595, M = 40, R = W - M;
    var st = { y: 52 };
    var C = {
      navy: [27, 54, 93], steel: [0, 90, 156], cyan: [96, 193, 229],
      green: [22, 163, 74], red: [220, 38, 38], blue: [0, 90, 156],
      zebra: [245, 247, 250], box: [245, 247, 250], line: [220, 226, 235],
      grey: [100, 116, 139], dark: [15, 23, 42]
    };
    // v24.10: jsPDF Helvetica sirf WinAnsi (cp1252) glyphs render karta hai.
    // Unicode minus U+2212 "−" (app on-screen "− Rs 210" ke liye use karta hai)
    // WinAnsi mein NAHI hai — PDF mein woh toot kar `"` jaisa glyph banta tha
    // (user ki Awais Khan PDF screenshot: har negative amount `" Rs 210`).
    // Is liye PDF layer ka HAR text isi choke point se guzarta hai: pdfSafe()
    // minus ko ASCII "-" mein badalta hai, aur kisi bhi aur non-WinAnsi char
    // ko "?" karta hai (taake layout kabhi na toote). On-screen formatting
    // (app.js ke baaki hisse) bilkul nahi badla — sirf PDF draw path safe hai.
    function pdfSafe(s) {
      s = String(s == null ? "" : s);
      return s.replace(/[\u2212\u2013]/g, "-")
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/\u2022/g, "-")
        .replace(/[^\x20-\x7E\xA0-\xFF\u20AC\u201A\u0192\u201E\u2014\u2026\u2020\u2021\u2030\u2039\u203A\u0152\u0153\u0178\u017D\u017E\u2122]/g, "?");
    }
    function txt(t, x, y, o) { doc.text(pdfSafe(t), x, y, o); }
    // v24.10 overflow guard: har drawn string apne column/box ki chaudai
    // mein fit honi chahiye — kabhi bahar nahi (user: "Kuch value table
    // column SE bhr AA rhi hn"). fitText() text ko "…" se chhota karta hai
    // (sirf TEXT columns — naam/note/title — ke liye). Amounts kabhi
    // truncate nahi hote: un ke liye column chaudai + row font step-down
    // (10pt -> 9pt) hai, aur card amounts ke liye fitSize() (15pt -> 11pt).
    function fitText(s, maxW) {
      s = String(s == null ? "" : s);
      if (!maxW || doc.getTextWidth(s) <= maxW) return s;
      while (s.length > 1 && doc.getTextWidth(s + "…") > maxW) s = s.slice(0, -1);
      return s + "…";
    }
    function fitSize(text, maxW, start, min) {
      var sz = start;
      doc.setFontSize(sz);
      while (sz > min && doc.getTextWidth(text) > maxW) { sz -= 1; doc.setFontSize(sz); }
      return sz;
    }
    function hline(yy) { doc.setDrawColor(180, 180, 180); doc.line(M, yy, R, yy); }
    function needPage(minY) {
      if (st.y + minY > 775) { doc.addPage(); st.y = 52; return true; }
      return false;
    }
    function section(title) {
      needPage(34);
      st.y += 14;
      doc.setFont("helvetica", "bold"); doc.setFontSize(13);
      doc.setTextColor(C.navy[0], C.navy[1], C.navy[2]);
      txt(fitText(title, R - M), M, st.y); st.y += 8;
      doc.setDrawColor(C.line[0], C.line[1], C.line[2]); doc.line(M, st.y, R, st.y); st.y += 16;
      doc.setTextColor(0, 0, 0);
    }
    // Header band: poori chaudai navy band, neeche cyan accent line,
    // "EASY KHATA" white bold + subtitle, date right-aligned.
    function headerBand(subtitle, rightText) {
      doc.setFillColor(C.navy[0], C.navy[1], C.navy[2]);
      doc.rect(0, 0, W, 64, "F");
      doc.setFillColor(C.cyan[0], C.cyan[1], C.cyan[2]);
      doc.rect(0, 64, W, 3, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold"); doc.setFontSize(18);
      txt("EASY KHATA", M, 30);
      doc.setFont("helvetica", "normal"); doc.setFontSize(11);
      var subW = rightText ? (R - M - doc.getTextWidth(rightText) - 16) : (R - M);
      txt(fitText(subtitle, subW), M, 50);
      if (rightText) {
        doc.setFontSize(10);
        txt(rightText, R, 30, { align: "right" });
      }
      doc.setTextColor(0, 0, 0);
      st.y = 84;
    }
    function metaLine(text) {
      needPage(16);
      doc.setFont("helvetica", "normal"); doc.setFontSize(11);
      doc.setTextColor(C.grey[0], C.grey[1], C.grey[2]);
      txt(fitText(text, R - M), M, st.y); st.y += 16;
      doc.setTextColor(0, 0, 0);
    }
    // 3 summary cards aik row mein: label (grey, 9pt) + bold amount (15pt),
    // upar 4pt accent bar (Diye red / Liye green / Net blue).
    function summaryCards(cards) {
      needPage(68);
      var gap = 8, bw = (R - M - gap * 2) / 3, bh = 54;
      cards.forEach(function (c, i) {
        var x = M + i * (bw + gap);
        doc.setFillColor(C.box[0], C.box[1], C.box[2]);
        doc.rect(x, st.y, bw, bh, "F");
        doc.setFillColor(c.color[0], c.color[1], c.color[2]);
        doc.rect(x, st.y, bw, 4, "F");
        doc.setFont("helvetica", "normal"); doc.setFontSize(9);
        doc.setTextColor(C.grey[0], C.grey[1], C.grey[2]);
        txt(fitText(c.label, bw - 20), x + 10, st.y + 20);
        doc.setFont("helvetica", "bold");
        // Card amount apne box mein fit hona chahiye — bara amount ho to
        // font 15pt se 11pt tak neeche aata hai (truncate kabhi nahi).
        fitSize(c.value, bw - 20, 15, 11);
        doc.setTextColor(C.dark[0], C.dark[1], C.dark[2]);
        txt(c.value, x + 10, st.y + 42);
        doc.setTextColor(0, 0, 0);
      });
      st.y += bh + 14;
    }
    // Table header: navy fill + white bold text. cols: [{t, x, align}]
    function tableHead(cols) {
      needPage(24);
      doc.setFillColor(C.navy[0], C.navy[1], C.navy[2]);
      doc.rect(M, st.y, R - M, 20, "F");
      doc.setFont("helvetica", "bold"); doc.setFontSize(10);
      doc.setTextColor(255, 255, 255);
      cols.forEach(function (c) { txt(c.maxW ? fitText(c.t, c.maxW) : c.t, c.x, st.y + 14, c.align ? { align: c.align } : undefined); });
      st.y += 20;
      doc.setFont("helvetica", "normal");
      doc.setTextColor(0, 0, 0);
    }
    // Table row: zebra fill (odd rows) + normal 10pt text. Page break ka
    // faisla caller karta hai (needPage + header dobara) — ye sirf draw karta hai.
    // Text columns maxW se "…" truncate hote hain; right-aligned amounts
    // kabhi truncate nahi hote — agar koi amount apni allotted chaudai se
    // bara ho to poori row 9pt ho jati hai (alignment barkarar).
    function tableRow(cols, zebra) {
      if (zebra) {
        doc.setFillColor(C.zebra[0], C.zebra[1], C.zebra[2]);
        doc.rect(M, st.y, R - M, 14, "F");
      }
      doc.setFont("helvetica", "normal"); doc.setFontSize(10);
      doc.setTextColor(0, 0, 0);
      var small = cols.some(function (c) { return c.align === "right" && c.maxW && doc.getTextWidth(c.t) > c.maxW; });
      if (small) doc.setFontSize(9);
      cols.forEach(function (c) { txt(c.maxW && !c.align ? fitText(c.t, c.maxW) : c.t, c.x, st.y + 10, c.align ? { align: c.align } : undefined); });
      st.y += 14;
    }
    // Totals row: upar dark line + bold text.
    function totalsRow(cols) {
      needPage(18);
      doc.setDrawColor(C.dark[0], C.dark[1], C.dark[2]);
      doc.setLineWidth(1);
      doc.line(M, st.y, R, st.y);
      doc.setLineWidth(0.5);
      doc.setFont("helvetica", "bold"); doc.setFontSize(10);
      var small = cols.some(function (c) { return c.align === "right" && c.maxW && doc.getTextWidth(c.t) > c.maxW; });
      if (small) doc.setFontSize(9);
      cols.forEach(function (c) { txt(c.maxW && !c.align ? fitText(c.t, c.maxW) : c.t, c.x, st.y + 12, c.align ? { align: c.align } : undefined); });
      st.y += 18;
      doc.setFont("helvetica", "normal");
    }
    // Empty state: halka box + centred grey text (bare line nahi — user ki
    // screenshot mein 0-record PDF bilkul khaali lagta tha).
    function emptyBox(text) {
      needPage(44);
      doc.setFillColor(C.box[0], C.box[1], C.box[2]);
      doc.rect(M, st.y, R - M, 34, "F");
      doc.setDrawColor(C.line[0], C.line[1], C.line[2]);
      doc.rect(M, st.y, R - M, 34, "S");
      doc.setFont("helvetica", "normal"); doc.setFontSize(11);
      doc.setTextColor(C.grey[0], C.grey[1], C.grey[2]);
      txt(fitText(text, R - M - 16), W / 2, st.y + 21, { align: "center" });
      doc.setTextColor(0, 0, 0);
      st.y += 44;
    }
    function addFooter() {
      var pages = doc.getNumberOfPages();
      for (var i = 1; i <= pages; i++) {
        doc.setPage(i);
        doc.setDrawColor(C.line[0], C.line[1], C.line[2]);
        doc.line(M, 815, R, 815);
        doc.setFont("helvetica", "normal"); doc.setFontSize(9);
        doc.setTextColor(130, 130, 130);
        txt("Easy Khata — Developed by Asad", M, 822);
        txt("Page " + i + " / " + pages, R, 822, { align: "right" });
        doc.setTextColor(0, 0, 0);
      }
    }
    function fileName(name) {
      var s = String(name || tr("dost")).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      return s || tr("dost");
    }
    return { doc: doc, st: st, W: W, M: M, R: R, C: C, hline: hline, needPage: needPage, section: section, headerBand: headerBand, metaLine: metaLine, summaryCards: summaryCards, tableHead: tableHead, tableRow: tableRow, totalsRow: totalsRow, emptyBox: emptyBox, addFooter: addFooter, fileName: fileName };
  }
  // v88: shared report builder — exportPdf (poora hisaab) aur monthly report
  // (aik mahina) dono isi se page banate hain, taake layout kabhi alag na ho.
  // d = { list, given, taken, net, people } (fullReportData / monthReportData).
  async function buildReportPdf(d, opts) {
    var PdfCtor = await ensureReportLib("jspdf");
    if (!PdfCtor) return null;
    var base = pdfBase(new PdfCtor({ unit: "pt", format: "a4" }));
    var doc = base.doc, M = base.M, R = base.R, C = base.C;
    var list = d.list, given = d.given, taken = d.taken, net = d.net, people = d.people;
    var netSigned = netSignedTxt(net);
    base.headerBand(opts.title || tr("Hisaab Report"), opts.subtitle || "");
    base.metaLine(opts.meta || "");
      base.summaryCards([
        { label: tr("Diye"), value: fmtRs(given), color: C.red },
        { label: tr("Liye"), value: fmtRs(taken), color: C.green },
        { label: "Net", value: netSigned, color: C.blue }
      ]);
      // Per-person balances
      base.section(tr("Doston ka hisaab"));
      base.metaLine(tr("(+ ka matlab dost ko aap ko dene hain, − ka matlab aap ko dost ko dene hain)"));
      function peopleHead() {
        base.tableHead([
          { t: tr("Dost"), x: M, maxW: 200 },
          { t: tr("Diye"), x: 310, align: "right", maxW: 64 },
          { t: tr("Liye"), x: 400, align: "right", maxW: 64 },
          { t: "Balance", x: R, align: "right", maxW: 140 }
        ]);
      }
      peopleHead();
      if (!people.length) { base.emptyBox(tr("Abhi koi dost ya record nahi.")); }
      people.forEach(function (p, i) {
        if (base.needPage(14)) peopleHead();
        var b = p.net;
        base.tableRow([
          { t: p.name || tr("Unknown"), x: M, maxW: 200 },
          { t: fmtRs(p.given), x: 310, align: "right", maxW: 64 },
          { t: fmtRs(p.taken), x: 400, align: "right", maxW: 64 },
          { t: (b >= 0 ? "+ " : "− ") + fmtRs(Math.abs(b)), x: R, align: "right", maxW: 140 }
        ], i % 2 === 1);
      });
      if (people.length) {
        base.totalsRow([
          { t: "Total", x: M, maxW: 200 },
          { t: fmtRs(given), x: 310, align: "right", maxW: 64 },
          { t: fmtRs(taken), x: 400, align: "right", maxW: 64 },
          { t: netSigned, x: R, align: "right", maxW: 140 }
        ]);
      }
      // History
      base.section("Record history (" + list.length + " records)");
      function histHeader() {
        base.tableHead([
          { t: "Date", x: M, maxW: 58 },
          { t: tr("Dene wala"), x: 104, maxW: 92 },
          { t: tr("Lene wala"), x: 202, maxW: 92 },
          { t: "Amount", x: 380, align: "right", maxW: 80 },
          { t: "Note", x: 388, maxW: 167 }
        ]);
      }
      histHeader();
      if (!list.length) { base.emptyBox(tr("Abhi koi record nahi.")); }
      var histTotalMinor = 0;
      list.forEach(function (t, i) {
        if (base.needPage(14)) histHeader();
        histTotalMinor += moneyToMinor(t.amount);
        base.tableRow([
          { t: fmtDate(t.txn_date), x: M, maxW: 58 },
          { t: profileName(t.payer_id), x: 104, maxW: 92 },
          { t: profileName(t.receiver_id), x: 202, maxW: 92 },
          { t: fmtRs(t.amount), x: 380, align: "right", maxW: 80 },
          { t: t.note || "Food", x: 388, maxW: 167 }
        ], i % 2 === 1);
      });
      if (list.length) {
        base.totalsRow([
          { t: "Total", x: M, maxW: 58 },
          { t: "", x: 104 },
          { t: "", x: 202 },
          { t: fmtRs(moneyFromMinor(histTotalMinor)), x: 380, align: "right", maxW: 80 },
          { t: "", x: 388 }
        ]);
      }
      base.addFooter();
      return doc.output("blob");
  }
  function downloadBlob(blob, filename) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  async function exportPdf() {
    var d = fullReportData();
    try {
      var blob = await buildReportPdf(d, {
        title: tr("Hisaab Report"), subtitle: fmtDateLong(todayLocal()),
        meta: tr("Naam: ") + myName() + "  ·  Records: " + d.list.length
      });
      if (!blob) { setAcctBackupMsg(tr("PDF library load nahi hui — internet check kar ke dobara try karein."), false); return; }
      downloadBlob(blob, "easy-khata-report-" + todayLocal() + ".pdf");
      setAcctBackupMsg(tr("PDF Report download ho gaya (") + d.list.length + " records).", true);
    } catch (e) {
      setAcctBackupMsg(tr("PDF nahi ban saka — dobara try karein."), false);
    }
  }

  /* ---------- monthly auto-report (v88) ----------
     Naye mahine ki pehli khulne par pichhle mahine ka PDF report tayyar
     milta hai — khata view mein banner + Account mein Monthly report page.
     - Marker monthlyReportSeen ("YYYY-MM") cache/guest store mein persist —
       aik mahine ka banner sirf aik dafa.
     - PDF background mein banta hai (buildReportPdf, wahi layout jo exportPdf
       ka hai); lib offline ho to banner phir bhi dikhta hai aur Download
       dabane par dobara try hota hai. Blob sirf memory mein (session-scoped);
       reload par Download dobara banata hai. */
  var monthlyReportSeen = "";
  var monthlyBudget = null; // v116: guest mode ka monthly budget (account mode mein profile se)
  var savingsGoal = null; // v117: guest mode ka bachat goal (account mode mein profile.savings_goal)
  var monthlyReport = null;
  function prevMonthKey(todayISO) {
    var p = String(todayISO || todayLocal()).slice(0, 7).split("-");
    var d = new Date(Number(p[0]), Number(p[1]) - 2, 1);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1);
  }
  function monthReportData(monthKey) {
    var me = myId();
    var givenMinor = 0, takenMinor = 0;
    var list = visibleTxns().filter(function (t) {
      return String(t.txn_date || "").slice(0, 7) === monthKey && (t.payer_id === me || t.receiver_id === me);
    }).slice().sort(function (a, b) { return String(b.txn_date || "").localeCompare(String(a.txn_date || "")); });
    var people = {};
    list.forEach(function (t) {
      var a = moneyToMinor(t.amount);
      if (t.payer_id === me) givenMinor += a;
      if (t.receiver_id === me) takenMinor += a;
      var otherId = t.payer_id === me ? t.receiver_id : t.payer_id;
      if (!people[otherId]) people[otherId] = { name: profileName(otherId), givenMinor: 0, takenMinor: 0 };
      if (t.payer_id === me) people[otherId].givenMinor += a;
      else people[otherId].takenMinor += a;
    });
    var peopleList = Object.keys(people).map(function (id) {
      var p = people[id];
      p.given = roundRs(moneyFromMinor(p.givenMinor)); // v209: report mein poore rupay
      p.taken = roundRs(moneyFromMinor(p.takenMinor));
      p.net = p.given - p.taken; // gol ke baad jama — 1 rupay ka farq na aaye
      return p;
    }).sort(function (a, b) { return b.net - a.net; });
    var g = roundRs(moneyFromMinor(givenMinor)), tk = roundRs(moneyFromMinor(takenMinor));
    return { list: list, given: g, taken: tk, net: g - tk, people: peopleList };
  }
  function saveMonthlyReportSeen() {
    if (guestMode) { saveGuestStore(); return; }
    saveCache();
  }
  function maybeMonthlyReport() {
    var prev = prevMonthKey(todayLocal());
    if (monthlyReportSeen === prev) return;
    var d = monthReportData(prev);
    if (!d.list.length) return;
    monthlyReportSeen = prev;
    saveMonthlyReportSeen();
    monthlyReport = { month: prev, count: d.list.length, given: d.given, taken: d.taken, net: d.net, blobUrl: null, filename: "easy-khata-report-" + prev + ".pdf", generating: true };
    renderMonthlyBanner();
    buildReportPdf(d, {
      title: tr("Hisaab Report"), subtitle: monthName(prev + "-01"),
      meta: tr("Naam: ") + myName() + "  ·  Records: " + d.list.length + "  ·  " + monthName(prev + "-01")
    }).then(function (blob) {
      if (!monthlyReport || monthlyReport.month !== prev) return;
      if (!blob) { monthlyReport.generating = false; renderMonthlyBanner(); renderMonthlyView(); return; }
      monthlyReport.blobUrl = URL.createObjectURL(blob);
      monthlyReport.generating = false;
      renderMonthlyBanner();
      renderMonthlyView();
    }).catch(function () {
      if (monthlyReport && monthlyReport.month === prev) { monthlyReport.generating = false; renderMonthlyBanner(); renderMonthlyView(); }
    });
  }
  function renderMonthlyBanner() {
    var banner = $("monthlyReportBanner");
    if (!banner) return;
    if (!monthlyReport) { banner.hidden = true; return; }
    banner.hidden = false;
    var name = monthName(monthlyReport.month + "-01");
    $("monthlyBannerText").innerHTML = "<strong>" + esc(name) + tr(" ka report tayyar hai</strong> — ") + monthlyReport.count + tr(" records · Diye ") + esc(fmtRs(monthlyReport.given)) + tr(" · Liye ") + esc(fmtRs(monthlyReport.taken)) + " · Net " + esc(netSignedTxt(monthlyReport.net));
    var dl = $("monthlyBannerDownloadBtn");
    dl.disabled = !!monthlyReport.generating;
    dl.textContent = monthlyReport.generating ? tr("Tayyar ho raha hai…") : tr("📄 Download karein");
  }
  function setMonthlyMsg(text, ok) {
    var el = $("monthlyMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  function renderMonthlyView() {
    var info = $("monthlyInfo");
    if (!info) return;
    var prev = prevMonthKey(todayLocal());
    var d = monthReportData(prev);
    if (!d.list.length) {
      info.innerHTML = tr('<p class="muted">Pichhle mahine (') + esc(monthName(prev + "-01")) + tr(') mein aap ka koi record nahi — report banane ke liye kuch nahi.</p>');
      $("monthlyDownloadBtn").disabled = true;
      setMonthlyMsg("", true);
      return;
    }
    info.innerHTML = "<p><strong>" + esc(monthName(prev + "-01")) + "</strong> — " + d.list.length + " records</p>"
      + tr('<p class="muted">Diye ') + esc(fmtRs(d.given)) + tr(" · Liye ") + esc(fmtRs(d.taken)) + " · Net " + esc(netSignedTxt(d.net)) + "</p>"
      + (monthlyReport && monthlyReport.month === prev
        ? (monthlyReport.generating ? tr('<p class="muted">PDF tayyar ho raha hai…</p>') : tr('<p class="muted">PDF tayyar hai — Download dabayein.</p>'))
        : '<p class="muted">Download dabate hi PDF ban jayega.</p>');
    $("monthlyDownloadBtn").disabled = false;
  }
  async function downloadMonthlyReport() {
    var prev = prevMonthKey(todayLocal());
    var d = monthReportData(prev);
    if (!d.list.length) { setMonthlyMsg(tr("Pichhle mahine ka koi record nahi."), false); return; }
    if (monthlyReport && monthlyReport.month === prev && monthlyReport.blobUrl) {
      var a = document.createElement("a");
      a.href = monthlyReport.blobUrl;
      a.download = monthlyReport.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      var bdl = $("monthlyBannerDownloadBtn");
      if (bdl) bdl.textContent = tr("✓ Download ho gaya");
      setMonthlyMsg(tr("Monthly report download ho gaya (") + d.list.length + " records).", true);
      return;
    }
    setMonthlyMsg(tr("PDF ban raha hai…"), true);
    try {
      var blob = await buildReportPdf(d, {
        title: tr("Hisaab Report"), subtitle: monthName(prev + "-01"),
        meta: tr("Naam: ") + myName() + "  ·  Records: " + d.list.length + "  ·  " + monthName(prev + "-01")
      });
      if (!blob) { setMonthlyMsg(tr("PDF library load nahi hui — internet check kar ke dobara try karein."), false); return; }
      if (monthlyReport && monthlyReport.month === prev) { monthlyReport.blobUrl = URL.createObjectURL(blob); monthlyReport.generating = false; renderMonthlyBanner(); }
      downloadBlob(blob, "easy-khata-report-" + prev + ".pdf");
      var bdl2 = $("monthlyBannerDownloadBtn");
      if (bdl2) bdl2.textContent = tr("✓ Download ho gaya");
      setMonthlyMsg(tr("Monthly report download ho gaya (") + d.list.length + " records).", true);
    } catch (e) {
      setMonthlyMsg(tr("PDF nahi ban saka — dobara try karein."), false);
    }
  }
  function setDetailPdfMsg(text, ok) {
    var el = $("detailPdfMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  // v24.7: Per-person PDF Report — detail view se (kisi bhi dost ka: profile
  // user ya manual contact). Sirf US dost ke records — baaki doston ka kuch
  // nahi. v24.9: professional redesign (pdfBase layout). Sirf in-memory data
  // (guest mode mein bhi chalta hai, ZERO network calls). Locked (Settled)
  // records bhi list mein aate hain — read-only report hai, edit/delete nahi.
  async function exportPersonPdf(personId) {
    var PdfCtor = await ensureReportLib("jspdf");
    if (!PdfCtor) { setDetailPdfMsg(tr("PDF library load nahi hui — internet check kar ke dobara try karein."), false); return; }
    var p = findPerson(personId);
    if (!p) { setDetailPdfMsg(tr("PDF nahi ban saka — dobara try karein."), false); return; }
    try {
      var base = pdfBase(new PdfCtor({ unit: "pt", format: "a4" }));
      var doc = base.doc, M = base.M, R = base.R, C = base.C;
      var me = myId();
      var s = personStats(personId);
      var rd = personReportData(personId);
      var sorted = rd.sorted, balById = rd.balById;
      var netSigned = netSignedTxt(s.net);
      base.headerBand((p.name || p.email) + tr(" — Hisaab Report"), fmtDateLong(todayLocal()));
      base.metaLine(tr("Dost: ") + (p.name || p.email) + "  ·  Records: " + sorted.length);
      base.summaryCards([
        { label: tr("Diye"), value: fmtRs(s.given), color: C.red },
        { label: tr("Liye"), value: fmtRs(s.taken), color: C.green },
        { label: "Net", value: netSigned, color: C.blue }
      ]);
      // History — sirf is dost ke records
      base.section(tr("Len-den history (") + sorted.length + " records)");
      function histHeader() {
        base.tableHead([
          { t: "Date", x: M, maxW: 58 },
          { t: "Note", x: 106, maxW: 140 },
          { t: tr("Diye"), x: 320, align: "right", maxW: 64 },
          { t: tr("Liye"), x: 405, align: "right", maxW: 64 },
          { t: "Balance", x: R, align: "right", maxW: 140 }
        ]);
      }
      histHeader();
      if (!sorted.length) { base.emptyBox(tr("Abhi koi record nahi.")); }
      sorted.forEach(function (t, i) {
        if (base.needPage(14)) histHeader();
        var a = Number(t.amount) || 0;
        var iGave = t.payer_id === me;
        var bal = balById[t.id];
        var balTxt = bal > 0 ? "+ " + fmtRs(bal) : bal < 0 ? "− " + fmtRs(-bal) : "Rs 0";
        base.tableRow([
          { t: fmtDate(t.txn_date), x: M, maxW: 58 },
          { t: t.note || "Food", x: 106, maxW: 140 },
          { t: iGave ? fmtRs(a) : "", x: 320, align: "right", maxW: 64 },
          { t: !iGave ? fmtRs(a) : "", x: 405, align: "right", maxW: 64 },
          { t: balTxt, x: R, align: "right", maxW: 140 }
        ], i % 2 === 1);
      });
      if (sorted.length) {
        base.totalsRow([
          { t: "Total", x: M, maxW: 58 },
          { t: "", x: 106 },
          { t: fmtRs(s.given), x: 320, align: "right", maxW: 64 },
          { t: fmtRs(s.taken), x: 405, align: "right", maxW: 64 },
          { t: netSigned, x: R, align: "right", maxW: 140 }
        ]);
      }
      base.addFooter();
      var blob = doc.output("blob");
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "Easy-Khata-" + base.fileName(p.name || p.email) + "-Report.pdf";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      setDetailPdfMsg(tr("PDF Report download ho gaya (") + sorted.length + " records).", true);
    } catch (e) {
      setDetailPdfMsg(tr("PDF nahi ban saka — dobara try karein."), false);
    }
  }
  // v24.9: Excel (.xlsx) export — SheetJS (xlsx) UMD via CDN. PDF jaisa hi
  // data, lekin asal .xlsx file (amounts NUMBERS hain, Excel mein sum ho
  // sakte hain). Lib load na ho to saaf error, crash nahi. Sirf in-memory
  // data — guest mode mein bhi chalta hai (ZERO network calls; lib SW se
  // runtime-cache hoti hai, pehli online load ke baad offline bhi).
  function safeFileName(name) {
    var s = String(name || tr("dost")).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return s || tr("dost");
  }
  function downloadBlob(blob, filename) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  // v24.10: Excel styling — VERIFIED AGAINST THE REAL LIBRARY (probe, not
  // docs): SheetJS Group Edition 0.18.5 cell styles (`s`) LIKHTA HI NAHI
  // — styles.xml mein sirf default font/fills aate hain, bold/fill/border
  // sab drop ho jate hain; sirf `z` (numFmt) aur merges/cols survive karte
  // hain. Is liye library badli: xlsx-js-style 1.2.0 (SheetJS 0.18.5 ka
  // drop-in fork, wahi API + `window.XLSX` global) — probe se verify kiya:
  // fonts/fills/borders/numFmt sab styles.xml mein likhe jate hain, chahe
  // `cellStyles: true` ho ya na ho. Freeze panes, gridlines-hide aur
  // fit-to-page is writer mein supported NAHI hain (probe: <pane>/<pageSetup>
  // kabhi nahi likhe jate) — is liye woh fake NAHI kiye; margins (!margins)
  // supported hain. (xlsx-js-style browser mein <script> se load hota hai —
  // cpexcel.js sirf Node mein chahiye hota hai, browser path mein require
  // guard hai.)
  var XS = {
    navy: "FF1B365D", white: "FFFFFFFF", zebra: "FFF1F5F9",
    red: "FFDC2626", grey: "FF64748B", line: "FFDCE3EA", dark: "FF0F172A"
  };
  var X_TITLE = { font: { bold: true, sz: 16, color: { rgb: XS.navy } } };
  var X_META = { font: { sz: 10, color: { rgb: XS.grey } } };
  var X_LABEL = { font: { bold: true, sz: 11 } };
  var X_VALUE = { font: { bold: true, sz: 11 } };
  var X_VALUE_NEG = { font: { bold: true, sz: 11, color: { rgb: XS.red } } };
  var X_LEGEND = { font: { sz: 9, color: { rgb: XS.grey } }, alignment: { wrapText: true, vertical: "center" } };
  var X_SECTION = { font: { bold: true, sz: 12, color: { rgb: XS.navy } } };
  function xCell(ws, addr, style, numFmt) {
    var c = ws[addr] || {};
    if (style) c.s = style;
    if (numFmt) c.z = numFmt;
    ws[addr] = c;
  }
  function xBorder(top) {
    var thin = { style: "thin", color: { rgb: XS.line } };
    return { left: thin, right: thin, bottom: thin, top: top || thin };
  }
  function xHeadStyle(center) {
    return { font: { bold: true, sz: 11, color: { rgb: XS.white } },
      fill: { patternType: "solid", fgColor: { rgb: XS.navy } },
      alignment: { horizontal: center ? "center" : "left", vertical: "center" } };
  }
  function xDataStyle(zebra, right, neg, wrap) {
    var f = { sz: 11 };
    if (neg) f.color = { rgb: XS.red };
    var al = { horizontal: right ? "right" : "left", vertical: "center" };
    if (wrap) al.wrapText = true;
    var s = { font: f, alignment: al, border: xBorder() };
    if (zebra) s.fill = { patternType: "solid", fgColor: { rgb: XS.zebra } };
    return s;
  }
  function xTotalStyle(right, neg) {
    var f = { bold: true, sz: 11 };
    if (neg) f.color = { rgb: XS.red };
    return { font: f, alignment: { horizontal: right ? "right" : "left", vertical: "center" },
      border: { left: { style: "thin", color: { rgb: XS.line } }, right: { style: "thin", color: { rgb: XS.line } }, bottom: { style: "thin", color: { rgb: XS.line } }, top: { style: "medium", color: { rgb: XS.dark } } } };
  }
  async function exportPersonXlsx(personId) {
    var X = await ensureReportLib("xlsx");
    if (!X) { setDetailPdfMsg(tr("Excel library load nahi hui — internet check kar ke dobara try karein."), false); return; }
    var p = findPerson(personId);
    if (!p) { setDetailPdfMsg(tr("Excel nahi ban saka — dobara try karein."), false); return; }
    try {
      var me = myId();
      var s = personStats(personId);
      var rd = personReportData(personId);
      var sorted = rd.sorted, balById = rd.balById;
      var aoa = [];
      aoa.push([(p.name || p.email) + tr(" — Hisaab Report")]); // r0 title
      aoa.push([tr("Dost: ") + (p.name || p.email) + "  ·  Date: " + fmtDateLong(todayLocal()) + "  ·  Records: " + sorted.length]); // r1 meta
      aoa.push([]); // r2
      aoa.push([tr("Diye"), s.given]); // r3
      aoa.push([tr("Liye"), s.taken]); // r4
      aoa.push(["Net", s.net]); // r5 (label chhota rakha — matlab legend row mein)
      aoa.push([tr("Net − : mujhe dene hain   |   Net + : mujhe milne hain")]); // r6 legend (merged, wrap)
      aoa.push([]); // r7
      aoa.push(["Date", "Note", tr("Diye"), tr("Liye"), "Balance"]); // r8 header
      sorted.forEach(function (t) {
        var a = Number(t.amount) || 0;
        var iGave = t.payer_id === me;
        aoa.push([fmtDate(t.txn_date), t.note || "Food", iGave ? a : "", !iGave ? a : "", balById[t.id]]);
      });
      aoa.push(["", "Total", s.given, s.taken, s.net]);
      var wb = X.utils.book_new();
      var ws = X.utils.aoa_to_sheet(aoa);
      ws["!cols"] = [{ wch: 12 }, { wch: 42 }, { wch: 15 }, { wch: 15 }, { wch: 15 }];
      ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 4 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 4 } }, { s: { r: 6, c: 0 }, e: { r: 6, c: 4 } }];
      ws["!rows"] = [{ hpt: 24 }, null, null, null, null, null, { hpt: 28 }];
      ws["!margins"] = { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
      xCell(ws, "A1", X_TITLE);
      xCell(ws, "A2", X_META);
      xCell(ws, "A4", X_LABEL); xCell(ws, "B4", X_VALUE, "#,##0");
      xCell(ws, "A5", X_LABEL); xCell(ws, "B5", X_VALUE, "#,##0");
      xCell(ws, "A6", X_LABEL); xCell(ws, "B6", s.net < 0 ? X_VALUE_NEG : X_VALUE, "#,##0");
      xCell(ws, "A7", X_LEGEND);
      ["A", "B", "C", "D", "E"].forEach(function (col, i) {
        xCell(ws, col + "9", xHeadStyle(i >= 2));
      });
      sorted.forEach(function (t, i) {
        var r = 10 + i, zebra = i % 2 === 1, bal = balById[t.id];
        xCell(ws, "A" + r, xDataStyle(zebra, false, false));
        xCell(ws, "B" + r, xDataStyle(zebra, false, false, true));
        xCell(ws, "C" + r, xDataStyle(zebra, true, false), "#,##0");
        xCell(ws, "D" + r, xDataStyle(zebra, true, false), "#,##0");
        xCell(ws, "E" + r, xDataStyle(zebra, true, bal < 0), "#,##0");
        // Lamba note (42 chars se zyada) wrap hota hai — row unchi kar do
        // taake poora note dikhe, cut na ho.
        if (String(t.note || "Food").length > 40) ws["!rows"][r - 1] = { hpt: 28 };
      });
      var trP = 10 + sorted.length;
      xCell(ws, "A" + trP, xTotalStyle(false, false));
      xCell(ws, "B" + trP, xTotalStyle(false, false));
      xCell(ws, "C" + trP, xTotalStyle(true, false), "#,##0");
      xCell(ws, "D" + trP, xTotalStyle(true, false), "#,##0");
      xCell(ws, "E" + trP, xTotalStyle(true, s.net < 0), "#,##0");
      X.utils.book_append_sheet(wb, ws, tr("Hisaab"));
      var bytes = X.write(wb, { bookType: "xlsx", type: "array", cellStyles: true });
      downloadBlob(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "Easy-Khata-" + safeFileName(p.name || p.email) + "-Report.xlsx");
      setDetailPdfMsg(tr("Excel Report download ho gaya (") + sorted.length + " records).", true);
    } catch (e) {
      setDetailPdfMsg(tr("Excel nahi ban saka — dobara try karein."), false);
    }
  }
  async function exportXlsx() {
    var X = await ensureReportLib("xlsx");
    if (!X) { setAcctBackupMsg(tr("Excel library load nahi hui — internet check kar ke dobara try karein."), false); return; }
    try {
      var d = fullReportData();
      var list = d.list, given = d.given, taken = d.taken, net = d.net, people = d.people;
      var aoa = [];
      aoa.push([tr("Easy Khata — Hisaab Report")]); // r0 title
      aoa.push([tr("Naam: ") + myName() + "  ·  Date: " + fmtDateLong(todayLocal()) + "  ·  Records: " + list.length]); // r1 meta
      aoa.push([]); // r2
      aoa.push([tr("Kull diye"), given]); // r3
      aoa.push([tr("Kull liye"), taken]); // r4
      aoa.push(["Net", net]); // r5 (label chhota — matlab legend row mein)
      aoa.push([tr("Net − : doston ko dene hain   |   Net + : doston se milne hain")]); // r6 legend (merged, wrap)
      aoa.push([]); // r7
      var secPeople = aoa.length;
      aoa.push([tr("Doston ka hisaab")]);
      var pHead = aoa.length;
      aoa.push([tr("Dost"), tr("Diye"), tr("Liye"), "Balance"]);
      var pFirst = aoa.length;
      people.forEach(function (p) {
        aoa.push([p.name || tr("Unknown"), p.given, p.taken, p.net]);
      });
      var pTotal = aoa.length;
      aoa.push(["Total", given, taken, net]);
      aoa.push([]);
      var secHist = aoa.length;
      aoa.push(["Record history (" + list.length + " records)"]);
      var hHead = aoa.length;
      aoa.push(["Date", tr("Dene wala"), tr("Lene wala"), "Amount", "Note"]);
      var hFirst = aoa.length;
      var histTotalMinor = 0;
      list.forEach(function (t) {
        histTotalMinor += moneyToMinor(t.amount);
        aoa.push([fmtDate(t.txn_date), profileName(t.payer_id), profileName(t.receiver_id), roundRs(Number(t.amount) || 0), t.note || "Food"]); // v209: poora rupee
      });
      var hTotal = aoa.length;
      aoa.push(["Total", "", "", roundRs(moneyFromMinor(histTotalMinor)), ""]); // v209: poora rupee
      var wb = X.utils.book_new();
      var ws = X.utils.aoa_to_sheet(aoa);
      ws["!cols"] = [{ wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 15 }, { wch: 40 }];
      ws["!merges"] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 4 } },
        { s: { r: 6, c: 0 }, e: { r: 6, c: 4 } },
        { s: { r: secPeople, c: 0 }, e: { r: secPeople, c: 4 } },
        { s: { r: secHist, c: 0 }, e: { r: secHist, c: 4 } }
      ];
      ws["!rows"] = [{ hpt: 24 }, null, null, null, null, null, { hpt: 28 }];
      ws["!margins"] = { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
      xCell(ws, "A1", X_TITLE);
      xCell(ws, "A2", X_META);
      xCell(ws, "A4", X_LABEL); xCell(ws, "B4", X_VALUE, "#,##0");
      xCell(ws, "A5", X_LABEL); xCell(ws, "B5", X_VALUE, "#,##0");
      xCell(ws, "A6", X_LABEL); xCell(ws, "B6", net < 0 ? X_VALUE_NEG : X_VALUE, "#,##0");
      xCell(ws, "A7", X_LEGEND);
      xCell(ws, "A" + (secPeople + 1), X_SECTION);
      ["A", "B", "C", "D"].forEach(function (col, i) {
        xCell(ws, col + (pHead + 1), xHeadStyle(i >= 1));
      });
      people.forEach(function (p, i) {
        var r = pFirst + 1 + i, zebra = i % 2 === 1, bal = p.net;
        xCell(ws, "A" + r, xDataStyle(zebra, false, false, true));
        xCell(ws, "B" + r, xDataStyle(zebra, true, false), "#,##0");
        xCell(ws, "C" + r, xDataStyle(zebra, true, false), "#,##0");
        xCell(ws, "D" + r, xDataStyle(zebra, true, bal < 0), "#,##0");
        if (String(p.name || tr("Unknown")).length > 22) ws["!rows"][r - 1] = { hpt: 28 };
      });
      xCell(ws, "A" + (pTotal + 1), xTotalStyle(false, false));
      xCell(ws, "B" + (pTotal + 1), xTotalStyle(true, false), "#,##0");
      xCell(ws, "C" + (pTotal + 1), xTotalStyle(true, false), "#,##0");
      xCell(ws, "D" + (pTotal + 1), xTotalStyle(true, net < 0), "#,##0");
      xCell(ws, "A" + (secHist + 1), X_SECTION);
      ["A", "B", "C", "D", "E"].forEach(function (col, i) {
        xCell(ws, col + (hHead + 1), xHeadStyle(i === 3));
      });
      list.forEach(function (t, i) {
        var r = hFirst + 1 + i, zebra = i % 2 === 1;
        xCell(ws, "A" + r, xDataStyle(zebra, false, false));
        xCell(ws, "B" + r, xDataStyle(zebra, false, false, true));
        xCell(ws, "C" + r, xDataStyle(zebra, false, false, true));
        xCell(ws, "D" + r, xDataStyle(zebra, true, false), "#,##0");
        xCell(ws, "E" + r, xDataStyle(zebra, false, false, true));
        if (String(profileName(t.payer_id)).length > 22 || String(profileName(t.receiver_id)).length > 22 || String(t.note || "Food").length > 38) ws["!rows"][r - 1] = { hpt: 28 };
      });
      xCell(ws, "A" + (hTotal + 1), xTotalStyle(false, false));
      xCell(ws, "D" + (hTotal + 1), xTotalStyle(true, false), "#,##0");
      X.utils.book_append_sheet(wb, ws, "Full Report");
      var bytes = X.write(wb, { bookType: "xlsx", type: "array", cellStyles: true });
      downloadBlob(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "Easy-Khata-Full-Report.xlsx");
      setAcctBackupMsg(tr("Excel Report download ho gaya (") + list.length + " records).", true);
    } catch (e) {
      setAcctBackupMsg(tr("Excel nahi ban saka — dobara try karein."), false);
    }
  }
  // Scrollable history boxes (v21): box tab scrollable ho (scrollHeight >
  // clientHeight) to neeche wali hint dikhate hain — user ko pata chale ke
  // andar scroll karke purane records dekh sakta hai.
  function updateScrollHint(boxEl, hintEl) {
    if (!boxEl || !hintEl) return;
    try {
      hintEl.hidden = !(boxEl.scrollHeight > boxEl.clientHeight + 4);
    } catch (e) { hintEl.hidden = true; }
  }
  function refreshScrollHints() {
    updateScrollHint($("txnList"), $("txnScrollHint"));
    updateScrollHint($("detailTxns"), $("detailScrollHint"));
  }
  window.addEventListener("resize", refreshScrollHints);
  function renderTxns() {
    // v153: History band ho to list render mat karo — kholte hi historyJumpBtn handler render karta hai.
    var hv = $("historyView"); if (hv && hv.hidden) return;
    var me = myId();
    var vis = visibleTxns(); // v153: aik dafa compute — neeche empty check + filter dono isi se
    var list = filteredTxns(vis);
    // Live filter count (v21): koi filter laga ho to batayein kitne records mile.
    var fc = $("filterCount");
    if (fc) {
      var anyFilter = !!(txnSearchText || txnFilterPerson || txnFromDate || txnToDate);
      fc.hidden = !anyFilter;
      if (anyFilter) fc.textContent = list.length + " records shown";
    }
    if (!vis.length) {
      $("txnList").innerHTML = '<p class="empty">' + tr("Abhi koi record nahi — upar se pehla record add karein.") + '</p>';
      refreshScrollHints();
      return;
    }
    if (!list.length) {
      $("txnList").innerHTML = tr('<p class="empty">Is search/filter se koi record nahi mila.</p>');
      refreshScrollHints();
      return;
    }
    var html = "";
    list.forEach(function (t) {
      var a = Number(t.amount) || 0;
      var iGave = t.payer_id === me;
      var iTook = t.receiver_id === me;
      var amtCls = iGave ? "given" : iTook ? "taken" : "";
      var sign = iGave ? "− " : iTook ? "+ " : "";
      var locked = isTxnLocked(t);
      var btns = "";
      if (locked) {
        btns = '<span class="t-lock">🔒 ' + esc(tr("Locked")) + '</span>';
      } else if (t.created_by === me) {
        btns = '<span class="t-btns"><button class="btn-danger" type="button" data-edit="' + esc(t.id) + '">Edit</button>' +
          '<button class="btn-danger" type="button" data-del="' + esc(t.id) + '">Delete</button></span>';
      } else if (t.payer_id === me || t.receiver_id === me) {
        // v24.11: involved non-creator — sirf apne liye hide (Delete). Admin
        // normal view mein aam user hai — isAdmin() branch hata di gayi.
        btns = '<span class="t-btns"><button class="btn-danger" type="button" data-del="' + esc(t.id) + '">Delete</button></span>';
      }
      html += '<div class="txn split-clickable" data-split-open="' + esc(t.id) + '" role="button" tabindex="0" aria-label="' + esc(tr("Tafseel dekhein")) + '"><div class="t-main">' + partyNameMarkup(t.payer_id) + ' → ' + partyNameMarkup(t.receiver_id) + '</div>' +
        '<div class="t-sub">' + esc(t.note || "Food") + ' · ' + esc(fmtDate(t.txn_date)) + txnExtraMarkup(t) + splitBadgeMarkup(t) + '</div>' +
        '<div class="t-foot"><span class="t-amt ' + amtCls + '">' + sign + esc(fmtRs(a)) + '</span>' + btns + '</div></div>';
    });
    $("txnList").innerHTML = html;
    refreshScrollHints();
  }

  /* ---------- v114: Kharcha Diary + Calendar ---------- */
  var diaryMonth = null; // "YYYY-MM" (null = is mahina); diaryDay = selected "YYYY-MM-DD" (null = koi nahi)
  var diaryDay = null;
  function diaryMonthKey() { return diaryMonth || todayLocal().slice(0, 7); }
  function diaryShiftMonth(delta) {
    var k = diaryMonthKey(), y = +k.slice(0, 4), m = +k.slice(5, 7) - 1 + delta;
    var d = new Date(y, m, 1);
    diaryMonth = d.getFullYear() + "-" + pad(d.getMonth() + 1);
    diaryDay = null;
  }
  function diaryTxns() {
    // Visible txns, diary category filter ke saath (khali = sab).
    var cat = ($("diaryCategory") && $("diaryCategory").value) || "";
    var me = myId(); // v222: diary mein bhi sirf mere records
    return visibleTxns().filter(function (t) {
      return (t.payer_id === me || t.receiver_id === me) &&
             (!cat || cleanCategory(t.category) === cat);
    });
  }
  function diaryDayTotals() {
    // Is mahine ke har din ka {givenMinor, takenMinor, count} (sirf mere records).
    var key = diaryMonthKey(), me = myId(), map = {};
    diaryTxns().forEach(function (t) {
      var d = String(t.txn_date || "");
      if (d.slice(0, 7) !== key) return;
      if (t.payer_id !== me && t.receiver_id !== me) return;
      var e = map[d] || (map[d] = { givenMinor: 0, takenMinor: 0, count: 0 });
      var a = moneyToMinor(t.amount);
      e.count++;
      if (t.payer_id === me) e.givenMinor += a;
      if (t.receiver_id === me) e.takenMinor += a;
    });
    return map;
  }
  function fmtCalAmt(netMinor) {
    // Calendar cell ke liye compact amount: sign + number (Rs nahi, jagah kam hai).
    var v = moneyFromMinor(Math.abs(netMinor));
    return (netMinor > 0 ? "+" : netMinor < 0 ? "\u2212" : "") + v.toLocaleString("en-US");
  }
  function renderDiary() {
    var grid = $("calGrid"); if (!grid) return;
    // v153: diary modal band ho to calendar rebuild mat karo — kholte hi jumpToDiary render karta hai.
    var dm = $("diaryModal"); if (dm && dm.hidden) return;
    var key = diaryMonthKey();
    $("calMonthLabel").textContent = monthName(key + "-01");
    var totals = diaryDayTotals();
    var y = +key.slice(0, 4), mo = +key.slice(5, 7) - 1;
    var startDow = (new Date(y, mo, 1).getDay() + 6) % 7; // Mon=0..Sun=6
    var daysInMonth = new Date(y, mo + 1, 0).getDate();
    var daysInPrev = new Date(y, mo, 0).getDate();
    var today = todayLocal();
    var html = "";
    for (var i = 0; i < 42; i++) {
      var dayNum, dateStr, other = false;
      if (i < startDow) { dayNum = daysInPrev - startDow + 1 + i; dateStr = dateToISO(new Date(y, mo - 1, dayNum)); other = true; }
      else if (i < startDow + daysInMonth) { dayNum = i - startDow + 1; dateStr = key + "-" + pad(dayNum); }
      else { dayNum = i - startDow - daysInMonth + 1; dateStr = dateToISO(new Date(y, mo + 1, dayNum)); other = true; }
      var t = totals[dateStr];
      var net = t ? (t.takenMinor - t.givenMinor) : 0;
      var cls = "cal-day" + (other ? " other" : "") + (dateStr === today ? " today" : "") + (dateStr === diaryDay ? " selected" : "");
      var amt = t ? '<span class="cal-amt ' + (net > 0 ? "pos" : net < 0 ? "neg" : "") + '">' + esc(fmtCalAmt(net)) + "</span>" : "";
      html += '<button type="button" class="' + cls + '" data-day="' + dateStr + '"><span class="cal-num">' + dayNum + "</span>" + amt + "</button>";
    }
    grid.innerHTML = html;
    renderDiaryDay();
  }
  function renderDiaryDay() {
    var el = $("calDayDetail"); if (!el) return;
    if (!diaryDay) { el.innerHTML = tr('<p class="muted">Kisi din par tap karein — us din ke records yahan dikhenge.</p>'); return; }
    var rows = diaryTxns().filter(function (t) { return String(t.txn_date || "") === diaryDay; });
    var me = myId();
    var head = '<div class="cal-day-head"><strong>' + esc(fmtDateLong(diaryDay)) + "</strong><span>" + rows.length + " record" + (rows.length === 1 ? "" : "s") + "</span></div>";
    if (!rows.length) { el.innerHTML = head + tr('<p class="muted">Is din koi record nahi.</p>'); return; }
    var body = rows.map(function (t) {
      var given = t.payer_id === me;
      return '<div class="diary-row split-clickable" data-split-open="' + esc(t.id) + '" role="button" tabindex="0" aria-label="' + esc(tr("Tafseel dekhein")) + '"><div class="diary-row-main">' + partyNameMarkup(t.payer_id) + " \u2192 " + partyNameMarkup(t.receiver_id) + '</div>' +
        '<div class="diary-row-sub">' + esc(t.note || "Food") + txnExtraMarkup(t) + splitBadgeMarkup(t) + '</div>' +
        '<strong class="diary-row-amt ' + (given ? "neg" : "pos") + '">' + (given ? "\u2212 " : "+ ") + esc(fmtRs(t.amount)) + "</strong></div>";
    }).join("");
    el.innerHTML = head + body;
  }

  /* ---------- v115: Dukaan mode (shopkeeper ledger) ---------- */
  var dukaanMode = false;
  function loadDukaanMode() { try { dukaanMode = window.localStorage.getItem("easykhata_dukaan_mode_v1") === "1"; } catch (e) { dukaanMode = false; } }
  function applyDukaanMode() {
    // v166: home page ki pill hata di (Boss order 23 Nov 13:10 PKT) — toggle
    // ab sirf drawer (☰ → Dukaan mode) se hota hai. Button na mile to bhi
    // drawer value + label + search placeholder sync karte raho (pehle
    // `if (!btn) return;` sab kuch rok deta tha).
    var btn = $("dukaanToggleBtn"); if (btn) { btn.textContent = tr(dukaanMode ? "\uD83C\uDFEA Dukaan mode: On" : "\uD83C\uDFEA Dukaan mode: Off"); btn.classList.toggle("is-on", dukaanMode); } // v122: tr() — warna English mode mein bhi Urdu text rehta tha
    // v154: drawer Dukaan row ki value bhi sync.
    var dv = $("drawerDukaanValue"); if (dv) dv.textContent = dukaanMode ? tr("On") : tr("Off");
    var lbl = $("peopleSectionLabel"); if (lbl) lbl.textContent = peopleLabelText();
    var search = $("peopleSearch"); if (search) search.placeholder = tr(dukaanMode ? "Customer dhoondhein…" : tr("Dost dhoondhein…")); // v122: tr() + chhota placeholder (360px par kat-ta tha)
  }
  function toggleDukaanMode() {
    dukaanMode = !dukaanMode;
    try { window.localStorage.setItem("easykhata_dukaan_mode_v1", dukaanMode ? "1" : "0"); } catch (e) {}
    applyDukaanMode(); renderPeople();
  }
  function setDetailCreditMsg(msg) { var el = $("detailCreditMsg"); if (el) el.textContent = msg || ""; }
  function saveDetailCreditLimit() {
    var id = detailPersonId; if (!id) return;
    var raw = ($("detailCreditLimit").value || "").trim();
    var limit = raw === "" ? null : Number(raw);
    if (limit != null && (!isFinite(limit) || limit < 0)) { setDetailCreditMsg(tr("Sahi limit likhein (0 ya zyada).")); return; }
    if (limit != null) limit = Math.round(limit);
    var c = contactForPerson(id); // v154: linked row bhi mile (id ya linked_profile_id)
    if (!c) return;
    var prev = (c.credit_limit == null ? null : c.credit_limit);
    c.credit_limit = limit;
    if (guestMode) {
      saveGuestStore();
      renderPeople(); renderPersonDetail();
      setDetailCreditMsg(limit == null ? "Credit limit hata diya." : tr("Credit limit save ho gayi: ") + fmtRs(limit)); // v115: message render ke BAAD (renderPersonDetail use saaf kar deta hai)
      return;
    }
    sb("khata_contacts?id=eq." + encodeURIComponent(c.id), { method: "PATCH", prefer: "return=minimal", body: { credit_limit: limit } }) // v154: PATCH row ki id (c.id) se — linked row ki id UUID hai
      .then(function (res) {
        if (!res.ok) { c.credit_limit = prev; setDetailCreditMsg(tr("Limit save nahi ho saki. Dobara try karein.")); return; }
        renderPeople(); renderPersonDetail();
        setDetailCreditMsg(limit == null ? "Credit limit hata diya." : tr("Credit limit save ho gayi: ") + fmtRs(limit));
      })
      .catch(function () { c.credit_limit = prev; setDetailCreditMsg(tr("Limit save nahi ho saki. Dobara try karein.")); });
  }

  /* ---------- v174: Business module Part 1 — setup + products + inventory ----------
     Local-first, per workspace (key: easykhata_business_v1_<uid|guest>_ws_<id>).
     Guest + logged-in dono par device-local chalta hai, offline bhi. Cloud sync
     (Supabase biz_* tables — migrations-v174/business-module.sql) Part 2 mein.
     Pure functions (bizValidateProduct / bizValidateMove / bizApplyMove /
     bizStockValue / bizLowStock / bizNextSku / bizCategories) harness se
     extract hote hain — in mein string literals ke andar braces nahi.
     v176: Sales/POS + Purchases tabs, dashboard sales KPIs, Admin Panel
     Business controls (overview per workspace, module toggle, categories,
     settings, export/reset) — sab local-first, isi key ke andar. */
  function bizValidateProduct(p, products, excludeId) {
    var errs = [];
    if (!p || !String(p.name || "").trim()) errs.push("name");
    if (p.buyPrice != null && (!isFinite(p.buyPrice) || p.buyPrice < 0)) errs.push("buyPrice");
    if (p.sellPrice != null && (!isFinite(p.sellPrice) || p.sellPrice < 0)) errs.push("sellPrice");
    if (p.stock != null && (!isFinite(p.stock) || p.stock < 0)) errs.push("stock");
    if (p.reorder != null && (!isFinite(p.reorder) || p.reorder < 0)) errs.push("reorder");
    var sku = String(p.sku || "").trim();
    if (sku) (products || []).forEach(function (q) { if (q.id !== excludeId && String(q.sku || "").trim() === sku) errs.push("skuDup"); });
    return errs;
  }
  function bizValidateMove(stock, type, qty) {
    var errs = [];
    if (type !== "in" && type !== "out" && type !== "adjust") errs.push("type");
    if (type === "adjust") { if (!isFinite(qty) || qty < 0) errs.push("qty"); }
    else if (!isFinite(qty) || qty <= 0) errs.push("qty");
    if (type === "out" && isFinite(qty) && qty > stock) errs.push("insufficient");
    return errs;
  }
  function bizApplyMove(stock, type, qty) {
    if (type === "in") return stock + qty;
    if (type === "out") return Math.max(0, stock - qty);
    return qty;
  }
  function bizStockValue(products) {
    var cost = 0, retail = 0;
    (products || []).forEach(function (p) {
      var s = Number(p.stock) || 0;
      cost += s * (Number(p.buyPrice) || 0);
      retail += s * (Number(p.sellPrice) || 0);
    });
    return { cost: Math.round(cost * 100) / 100, retail: Math.round(retail * 100) / 100 };
  }
  function bizLowStock(products) {
    return (products || []).filter(function (p) { return (Number(p.stock) || 0) <= (Number(p.reorder) || 0); });
  }
  function bizNextSku(products, prefix) {
    var pre = String(prefix || "SKU-");
    var max = 1000;
    (products || []).forEach(function (p) {
      var s = String(p.sku || "");
      if (s.indexOf(pre) === 0) { var n = parseInt(s.slice(pre.length), 10); if (isFinite(n)) max = Math.max(max, n); }
    });
    return pre + (max + 1);
  }
  function bizCategories(products) {
    var seen = {}, out = [];
    (products || []).forEach(function (p) { var c = String(p.category || "").trim(); if (c && !seen[c]) { seen[c] = true; out.push(c); } });
    return out.sort();
  }
  /* ---------- v176: Sales / Purchases + admin business controls ----------
     Pure functions (harness se extract hote hain — string literals ke
     andar braces nahi). Sale record mein buyPrice snapshot bhi hota hai
     taake profit sale ke waqt ki kharid keemat se nikle (product delete
     ya price change ke baad bhi sahi rahe). */
  function bizValidateSale(sale, products) {
    var errs = [];
    var p = null;
    (products || []).forEach(function (q) { if (q.id === sale.productId) p = q; });
    if (!p) errs.push("product");
    if (!isFinite(sale.qty) || sale.qty <= 0 || Math.floor(sale.qty) !== sale.qty) errs.push("qty");
    if (p && isFinite(sale.qty) && sale.qty > (Number(p.stock) || 0)) errs.push("insufficient");
    if (sale.price == null || !isFinite(sale.price) || sale.price < 0) errs.push("price");
    return errs;
  }
  function bizValidatePurchase(pur) {
    var errs = [];
    if (!pur || !pur.productId) errs.push("product");
    if (!isFinite(pur.qty) || pur.qty <= 0) errs.push("qty");
    if (pur.cost == null || !isFinite(pur.cost) || pur.cost < 0) errs.push("cost");
    return errs;
  }
  function bizApplySale(stock, qty) {
    return Math.max(0, stock - qty);
  }
  function bizApplyPurchase(stock, qty) {
    return stock + qty;
  }
  function bizSalesTotals(sales, purchases, products, todayStr) {
    var todayTotal = 0, totalRevenue = 0, totalProfit = 0, totalSpend = 0;
    (sales || []).forEach(function (s) {
      var qty = Number(s.qty) || 0;
      var price = Number(s.price) || 0;
      var t = qty * price;
      totalRevenue += t;
      if (String(s.createdAt || "").slice(0, 10) === todayStr) todayTotal += t;
      var buy = (s.buyPrice != null) ? (Number(s.buyPrice) || 0) : 0;
      if (s.buyPrice == null) (products || []).forEach(function (p) { if (p.id === s.productId) buy = Number(p.buyPrice) || 0; });
      totalProfit += qty * (price - buy);
    });
    (purchases || []).forEach(function (p) {
      totalSpend += (Number(p.qty) || 0) * (Number(p.cost) || 0);
    });
    function r2(n) { return Math.round(n * 100) / 100; }
    return { todayTotal: r2(todayTotal), totalRevenue: r2(totalRevenue), totalProfit: r2(totalProfit), totalSpend: r2(totalSpend) };
  }
  function bizAdminSummary(data, todayStr) {
    var d = data || {};
    var products = d.products || [];
    var sales = d.sales || [];
    var cost = 0, low = 0;
    products.forEach(function (p) {
      cost += (Number(p.stock) || 0) * (Number(p.buyPrice) || 0);
      if ((Number(p.stock) || 0) <= (Number(p.reorder) || 0)) low++;
    });
    var t = bizSalesTotals(sales, d.purchases || [], products, todayStr || "");
    return {
      hasData: products.length > 0 || sales.length > 0 || (d.moves || []).length > 0 || (d.purchases || []).length > 0,
      products: products.length,
      stockValue: Math.round(cost * 100) / 100,
      lowCount: low,
      todaySales: t.todayTotal,
      totalRevenue: t.totalRevenue
    };
  }
  function bizAddCategory(cats, name) {
    var n = String(name || "").trim();
    if (!n) return { cats: (cats || []).slice(), ok: false, err: "empty" };
    var list = (cats || []).slice();
    var dup = false;
    list.forEach(function (c) { if (String(c).toLowerCase() === n.toLowerCase()) dup = true; });
    if (dup) return { cats: list, ok: false, err: "dup" };
    list.push(n);
    list.sort();
    return { cats: list, ok: true, err: "" };
  }
  function bizRemoveCategory(cats, products, name) {
    var n = String(name || "").trim();
    var list = (cats || []).slice();
    var inUse = false;
    (products || []).forEach(function (p) { if (String(p.category || "").trim() === n) inUse = true; });
    if (inUse) return { cats: list, ok: false, err: "inUse" };
    return { cats: list.filter(function (c) { return c !== n; }), ok: true, err: "" };
  }
  function bizApplyAdminSettings(settings, patch) {
    var s = settings || {};
    var errs = [];
    var out = {
      enabled: s.enabled !== false,
      categories: Array.isArray(s.categories) ? s.categories.slice() : [],
      lowStockDefault: (s.lowStockDefault == null ? 0 : s.lowStockDefault),
      skuPrefix: s.skuPrefix || "SKU-",
      type: s.type || "general" // v178: settings save se template type na khoye
    };
    if (patch) {
      if (patch.enabled !== undefined) out.enabled = !!patch.enabled;
      if (patch.lowStockDefault !== undefined) {
        var n = Number(patch.lowStockDefault);
        if (!isFinite(n) || n < 0 || Math.floor(n) !== n) errs.push("lowStockDefault");
        else out.lowStockDefault = n;
      }
      if (patch.skuPrefix !== undefined) {
        var p = String(patch.skuPrefix || "").trim();
        if (!p) errs.push("skuPrefix");
        else out.skuPrefix = p;
      }
    }
    return { settings: out, errs: errs };
  }
  function bizExportJson(data) {
    return JSON.stringify(data || {}, null, 2);
  }
  // v177: chart data-shaping — pure, extractable (no braces in string
  // literals). Sab local store se; koi data invent nahi. Dates local
  // (YYYY-MM-DD) hain; todayStr aaj ki local date hai.
  function bizChartDonut(sales, products) {
    var byCat = {};
    var total = 0;
    (sales || []).forEach(function (s) {
      var cat = String(s.category || "").trim();
      if (!cat) {
        var p = null;
        (products || []).forEach(function (q) { if (q.id === s.productId) p = q; });
        cat = p ? String(p.category || "").trim() : "";
      }
      if (!cat) cat = "Other";
      var t = (Number(s.qty) || 0) * (Number(s.price) || 0);
      byCat[cat] = (byCat[cat] || 0) + t;
      total += t;
    });
    total = Math.round(total * 100) / 100;
    var rows = Object.keys(byCat).map(function (k) { return { label: k, value: Math.round(byCat[k] * 100) / 100 }; });
    rows.sort(function (a, b) { return b.value - a.value; });
    if (rows.length > 6) {
      var rest = rows.slice(5);
      var restTotal = 0;
      rest.forEach(function (r) { restTotal += r.value; });
      rows = rows.slice(0, 5);
      var oi = -1;
      rows.forEach(function (r, i) { if (r.label === "Other") oi = i; });
      if (oi >= 0) rows[oi].value = Math.round((rows[oi].value + restTotal) * 100) / 100;
      else rows.push({ label: "Other", value: Math.round(restTotal * 100) / 100 });
      rows.sort(function (a, b) { return b.value - a.value; });
    }
    var slices = rows.map(function (r) { return { label: r.label, value: r.value, pct: total ? Math.round(r.value / total * 1000) / 10 : 0 }; });
    if (total > 0 && slices.length) {
      var sum = 0;
      slices.forEach(function (s) { sum += s.pct; });
      var diff = Math.round((100 - sum) * 10) / 10;
      if (diff !== 0) slices[0].pct = Math.round((slices[0].pct + diff) * 10) / 10;
    }
    return { total: total, slices: slices };
  }
  function bizChartDaily(sales, purchases, days, todayStr) {
    function p2(n) { return (n < 10 ? "0" : "") + n; }
    var wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    var tp = String(todayStr || "").split("-");
    var base = (tp.length === 3) ? new Date(Number(tp[0]), Number(tp[1]) - 1, Number(tp[2])) : new Date();
    var n = Math.floor(days) || 7;
    if (n < 1) n = 1;
    var out = [];
    var i, d;
    for (i = n - 1; i >= 0; i--) {
      d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
      out.push({ date: d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()), label: wd[d.getDay()], sales: 0, purchases: 0 });
    }
    var byDate = {};
    out.forEach(function (o) { byDate[o.date] = o; });
    (sales || []).forEach(function (s) {
      var o = byDate[String(s.createdAt || "").slice(0, 10)];
      if (o) o.sales += (Number(s.qty) || 0) * (Number(s.price) || 0);
    });
    (purchases || []).forEach(function (p) {
      var o = byDate[String(p.createdAt || "").slice(0, 10)];
      if (o) o.purchases += (Number(p.qty) || 0) * (Number(p.cost) || 0);
    });
    out.forEach(function (o) { o.sales = Math.round(o.sales * 100) / 100; o.purchases = Math.round(o.purchases * 100) / 100; });
    return { days: out };
  }
  function bizChartTrend(sales, days, todayStr) {
    var d = bizChartDaily(sales, [], days, todayStr);
    var max = 0;
    var points = d.days.map(function (o) { if (o.sales > max) max = o.sales; return { date: o.date, label: o.label, revenue: o.sales }; });
    return { points: points, max: Math.round(max * 100) / 100 };
  }
  function bizChartCandles(sales, days, todayStr) {
    function p2(n) { return (n < 10 ? "0" : "") + n; }
    var wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    var tp = String(todayStr || "").split("-");
    var base = (tp.length === 3) ? new Date(Number(tp[0]), Number(tp[1]) - 1, Number(tp[2])) : new Date();
    var n = Math.floor(days) || 7;
    if (n < 1) n = 1;
    var start = new Date(base.getFullYear(), base.getMonth(), base.getDate() - (n - 1));
    var endStr = base.getFullYear() + "-" + p2(base.getMonth() + 1) + "-" + p2(base.getDate());
    var startStr = start.getFullYear() + "-" + p2(start.getMonth() + 1) + "-" + p2(start.getDate());
    var byDay = {};
    (sales || []).forEach(function (s) {
      var ds = String(s.createdAt || "").slice(0, 10);
      if (ds < startStr || ds > endStr) return;
      var t = (Number(s.qty) || 0) * (Number(s.price) || 0);
      if (!byDay[ds]) byDay[ds] = [];
      byDay[ds].push({ t: t, at: String(s.createdAt || "") });
    });
    var candles = Object.keys(byDay).sort().map(function (ds) {
      var list = byDay[ds].slice().sort(function (a, b) { return a.at < b.at ? -1 : (a.at > b.at ? 1 : 0); });
      var open = list[0].t, close = list[list.length - 1].t, high = open, low = open;
      list.forEach(function (x) { if (x.t > high) high = x.t; if (x.t < low) low = x.t; });
      var dp = ds.split("-");
      var d = new Date(Number(dp[0]), Number(dp[1]) - 1, Number(dp[2]));
      return { date: ds, label: wd[d.getDay()], open: Math.round(open * 100) / 100, close: Math.round(close * 100) / 100, high: Math.round(high * 100) / 100, low: Math.round(low * 100) / 100, up: close >= open };
    });
    return { candles: candles };
  }
  // v179: chart value labels + candle range + one-time category seed —
  // pure, extractable (no braces in string literals). bizChartLabel
  // 10,000 se neechay full bizFmt deta hai, us se upar compact k/M
  // (taake labels 360px par bhi na takrayein). Seed sirf aik dafa
  // chalta hai (catsSeeded flag) — user ke delete kiye hue categories
  // kabhi wapas nahi aatein.
  function bizChartLabel(n, currency) {
    var v = Math.round((Number(n) || 0) * 100) / 100;
    var sym = bizCurrencySymbol(currency);
    if (Math.abs(v) >= 1000000) return sym + " " + (Math.round(v / 10000) / 100) + "M";
    if (Math.abs(v) >= 10000) return sym + " " + (Math.round(v / 100) / 10) + "k";
    return bizFmtMoney(v, currency);
  }
  function bizCandleRange(candles) {
    var cs = candles || [];
    if (!cs.length) return null;
    var hi = cs[0].high, lo = cs[0].low;
    cs.forEach(function (c) { if (c.high > hi) hi = c.high; if (c.low < lo) lo = c.low; });
    return { high: Math.round(hi * 100) / 100, low: Math.round(lo * 100) / 100 };
  }
  function bizSeedCategories(settings, typeKey) {
    var s = settings || {};
    var cats = Array.isArray(s.categories) ? s.categories.slice() : [];
    if (cats.length || s.catsSeeded) return { settings: s, seeded: false };
    var res = bizApplyTemplate(s, typeKey || s.type || "general");
    res.settings.catsSeeded = true;
    return { settings: res.settings, seeded: true };
  }
  // v178: universal business templates + reports — pure, extractable (no
  // braces in string literals). Templates sirf categories ADD karte hain,
  // kabhi delete nahi — purana data hamesha mehfooz. Reports sirf local
  // dates (YYYY-MM-DD) filter karte hain, UTC shift kabhi nahi.
  var BIZ_UNITS = ["Piece", "Kg", "Litre", "Packet", "Dozen", "Meter", "Box", "Carton", "Pack", "Metre"];
  function bizBusinessTemplates() {
    return [
      { key: "karyana", label: "Karyana / Grocery", categories: ["Karyana", "Aata", "Chawal", "Daalain", "Masalay", "Tel / Ghee", "Sabun / Safai", "Biscuit / Snacks", "Doodh / Dairy", "Peya / Drinks"], units: ["Kg", "Litre", "Packet", "Piece", "Dozen"] },
      { key: "mobile", label: "Mobile & Electronics", categories: ["Mobile Phones", "Accessories", "Chargers", "Covers", "SIM / Recharge", "Repair Parts"], units: ["Piece", "Box", "Packet"] },
      { key: "garments", label: "Clothes / Garments", categories: ["Gents Wear", "Ladies Wear", "Kids Wear", "Shoes", "Shawl / Dupatta", "Stitching"], units: ["Piece", "Dozen", "Meter"] },
      { key: "pharmacy", label: "Pharmacy", categories: ["Medicines", "Tablets", "Syrup", "First Aid", "Baby Care", "Supplements"], units: ["Piece", "Box", "Packet"] },
      { key: "restaurant", label: "Restaurant / Food", categories: ["Breakfast", "Lunch", "Dinner", "BBQ", "Fast Food", "Drinks", "Desserts"], units: ["Piece", "Kg", "Litre", "Plate"] },
      { key: "hardware", label: "Hardware", categories: ["Tools", "Paint", "Pipes", "Wires", "Nails / Screws", "Sanitary"], units: ["Piece", "Box", "Kg", "Meter", "Carton"] },
      { key: "cosmetics", label: "Cosmetics", categories: ["Skin Care", "Hair Care", "Makeup", "Perfume", "Personal Care"], units: ["Piece", "Box", "Packet"] },
      { key: "stationery", label: "Stationery / Books", categories: ["Books", "Notebooks", "Pens", "Art Supplies", "School Bags", "Office Supplies"], units: ["Piece", "Dozen", "Packet", "Box"] },
      { key: "general", label: "General Store", categories: ["Karyana", "Home Items", "Personal Care", "Snacks", "Stationery"], units: ["Piece", "Kg", "Litre", "Packet", "Dozen"] },
      { key: "services", label: "Services (Salon / Workshop / Repair)", categories: ["Haircut", "Shave / Beard", "Repair", "Stitching", "Cleaning", "Delivery"], units: ["Piece", "Hour", "Service"] },
      { key: "custom", label: "Custom", categories: [], units: ["Piece", "Kg", "Litre", "Packet", "Dozen", "Meter", "Box", "Carton"] }
    ];
  }
  function bizTemplateByKey(key) {
    var found = null;
    bizBusinessTemplates().forEach(function (t) { if (t.key === key) found = t; });
    return found || bizBusinessTemplates()[8];
  }
  function bizTemplateKeyForLabel(label) {
    var l = String(label || "").trim();
    var map = { "General Store": "general", "Karyana / Grocery": "karyana", "Garments": "garments", "Mobile & Accessories": "mobile", "Pharmacy": "pharmacy", "Wholesale": "general", "Restaurant": "restaurant", "Service": "services", "Other": "custom" };
    if (map[l]) return map[l];
    var found = null;
    bizBusinessTemplates().forEach(function (t) { if (t.key === l || t.label === l) found = t.key; });
    return found || "general";
  }
  function bizApplyTemplate(settings, key) {
    var s = settings || {};
    var tpl = bizTemplateByKey(key);
    var cats = Array.isArray(s.categories) ? s.categories.slice() : [];
    var added = 0;
    tpl.categories.forEach(function (c) {
      var has = false;
      cats.forEach(function (x) { if (String(x).toLowerCase() === String(c).toLowerCase()) has = true; });
      if (!has) { cats.push(c); added++; }
    });
    cats.sort();
    return { settings: { enabled: s.enabled !== false, categories: cats, lowStockDefault: (s.lowStockDefault == null ? 0 : s.lowStockDefault), skuPrefix: s.skuPrefix || "SKU-", type: tpl.key }, added: added };
  }
  function bizUnitShort(unit) {
    var u = String(unit || "").trim();
    var map = { "Piece": "pcs", "Kg": "kg", "Litre": "L", "Packet": "pkt", "Dozen": "doz", "Meter": "m", "Metre": "m", "Box": "box", "Carton": "ctn", "Pack": "pack", "Hour": "hr", "Service": "service", "Plate": "plate" };
    return map[u] || u;
  }
  function bizCurrencySymbol(code) {
    var map = { "PKR": "Rs", "USD": "$", "INR": "\u20B9", "AED": "AED", "SAR": "SR", "GBP": "\u00A3" };
    return map[String(code || "").trim().toUpperCase()] || "Rs";
  }
  function bizFmtMoney(n, currency) {
    var v = Math.round((Number(n) || 0) * 100) / 100;
    return bizCurrencySymbol(currency) + " " + v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }
  function bizReportRange(preset, todayStr, fromStr, toStr) {
    function p2(n) { return (n < 10 ? "0" : "") + n; }
    function iso(d) { return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()); }
    var tp = String(todayStr || "").split("-");
    var base = (tp.length === 3) ? new Date(Number(tp[0]), Number(tp[1]) - 1, Number(tp[2])) : new Date();
    var from = "", to = iso(base);
    if (preset === "today") { from = to; }
    else if (preset === "7d") { from = iso(new Date(base.getFullYear(), base.getMonth(), base.getDate() - 6)); }
    else if (preset === "30d") { from = iso(new Date(base.getFullYear(), base.getMonth(), base.getDate() - 29)); }
    else if (preset === "month") { from = iso(new Date(base.getFullYear(), base.getMonth(), 1)); }
    else if (preset === "all") { from = ""; to = ""; }
    else if (preset === "custom") {
      from = String(fromStr || "").slice(0, 10);
      to = String(toStr || "").slice(0, 10);
      if (from && to && from > to) { var tmp = from; from = to; to = tmp; }
    }
    return { from: from, to: to };
  }
  function bizReportFilter(sales, purchases, fromStr, toStr) {
    function inRange(ds) {
      if (fromStr && ds < fromStr) return false;
      if (toStr && ds > toStr) return false;
      return true;
    }
    var fs = (sales || []).filter(function (s) { return inRange(String(s.createdAt || "").slice(0, 10)); });
    var fp = (purchases || []).filter(function (p) { return inRange(String(p.createdAt || "").slice(0, 10)); });
    return { sales: fs, purchases: fp };
  }
  function bizReportSales(sales, fromStr, toStr, products) {
    function r2(n) { return Math.round(n * 100) / 100; }
    var f = bizReportFilter(sales, [], fromStr, toStr).sales;
    var byId = {};
    var order = [];
    var totalQty = 0, totalRevenue = 0;
    f.forEach(function (s) {
      var key = String(s.productId || s.productName || "-");
      if (!byId[key]) {
        var p = null;
        (products || []).forEach(function (q) { if (q.id === s.productId) p = q; });
        byId[key] = { productId: s.productId || "", productName: s.productName || (p ? p.name : ""), category: s.category || (p ? (p.category || "") : ""), unit: p ? (p.unit || "") : "", qty: 0, revenue: 0, count: 0 };
        order.push(key);
      }
      var r = byId[key];
      var q = Number(s.qty) || 0;
      var t = q * (Number(s.price) || 0);
      r.qty += q; r.revenue += t; r.count += 1;
      totalQty += q; totalRevenue += t;
    });
    var rows = order.map(function (k) { var r = byId[k]; return { productId: r.productId, productName: r.productName, category: r.category, unit: r.unit, qty: r2(r.qty), revenue: r2(r.revenue), count: r.count }; });
    rows.sort(function (a, b) { return b.revenue - a.revenue; });
    return { rows: rows, totalQty: r2(totalQty), totalRevenue: r2(totalRevenue), count: f.length };
  }
  function bizReportPurchases(purchases, fromStr, toStr, products) {
    function r2(n) { return Math.round(n * 100) / 100; }
    var f = bizReportFilter([], purchases, fromStr, toStr).purchases;
    var byId = {};
    var order = [];
    var totalQty = 0, totalCost = 0;
    f.forEach(function (p) {
      var key = String(p.productId || p.productName || "-");
      if (!byId[key]) {
        var pr = null;
        (products || []).forEach(function (q) { if (q.id === p.productId) pr = q; });
        byId[key] = { productId: p.productId || "", productName: p.productName || (pr ? pr.name : ""), unit: pr ? (pr.unit || "") : "", qty: 0, cost: 0, count: 0 };
        order.push(key);
      }
      var r = byId[key];
      var q = Number(p.qty) || 0;
      var t = q * (Number(p.cost) || 0);
      r.qty += q; r.cost += t; r.count += 1;
      totalQty += q; totalCost += t;
    });
    var rows = order.map(function (k) { var r = byId[k]; return { productId: r.productId, productName: r.productName, unit: r.unit, qty: r2(r.qty), cost: r2(r.cost), count: r.count }; });
    rows.sort(function (a, b) { return b.cost - a.cost; });
    return { rows: rows, totalQty: r2(totalQty), totalCost: r2(totalCost), count: f.length };
  }
  function bizReportStock(products) {
    function r2(n) { return Math.round(n * 100) / 100; }
    var rows = (products || []).map(function (p) {
      var st = Number(p.stock) || 0;
      return { id: p.id || "", name: p.name || "", category: p.category || "", unit: p.unit || "Piece", stock: r2(st), buyPrice: Number(p.buyPrice) || 0, sellPrice: Number(p.sellPrice) || 0, costValue: r2(st * (Number(p.buyPrice) || 0)), retailValue: r2(st * (Number(p.sellPrice) || 0)) };
    });
    rows.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    var tc = 0, tr = 0;
    rows.forEach(function (r) { tc += r.costValue; tr += r.retailValue; });
    return { rows: rows, totalCost: r2(tc), totalRetail: r2(tr), count: rows.length };
  }
  function bizReportProfit(sales, products, fromStr, toStr) {
    function r2(n) { return Math.round(n * 100) / 100; }
    var f = bizReportFilter(sales, [], fromStr, toStr).sales;
    var byId = {};
    var order = [];
    var totalRevenue = 0, totalCost = 0;
    f.forEach(function (s) {
      var key = String(s.productId || s.productName || "-");
      if (!byId[key]) {
        var p = null;
        (products || []).forEach(function (q) { if (q.id === s.productId) p = q; });
        byId[key] = { productId: s.productId || "", productName: s.productName || (p ? p.name : ""), category: s.category || (p ? (p.category || "") : ""), unit: p ? (p.unit || "") : "", qty: 0, revenue: 0, cost: 0, count: 0 };
        order.push(key);
      }
      var r = byId[key];
      var q = Number(s.qty) || 0;
      var price = Number(s.price) || 0;
      var buy = (s.buyPrice != null) ? (Number(s.buyPrice) || 0) : 0;
      if (s.buyPrice == null) (products || []).forEach(function (pp) { if (pp.id === s.productId) buy = Number(pp.buyPrice) || 0; });
      r.qty += q; r.revenue += q * price; r.cost += q * buy; r.count += 1;
      totalRevenue += q * price; totalCost += q * buy;
    });
    var rows = order.map(function (k) { var r = byId[k]; return { productId: r.productId, productName: r.productName, category: r.category, unit: r.unit, qty: r2(r.qty), revenue: r2(r.revenue), cost: r2(r.cost), profit: r2(r.revenue - r.cost), count: r.count }; });
    rows.sort(function (a, b) { return b.profit - a.profit; });
    return { rows: rows, totalRevenue: r2(totalRevenue), totalCost: r2(totalCost), totalProfit: r2(totalRevenue - totalCost) };
  }
  function bizReportXlsxRows(kind, data, profile, fromStr, toStr, generatedStr) {
    function dmy(iso) { var s = String(iso || "").slice(0, 10).split("-"); return (s.length === 3) ? s[2] + "-" + s[1] + "-" + s[0] : ""; }
    var titles = { sales: "Sales Report", purchases: "Purchase Report", stock: "Stock Report", profit: "Profit & Loss Report" };
    var title = titles[kind] || "Business Report";
    var p = profile || {};
    var range = (fromStr || toStr) ? ((fromStr ? dmy(fromStr) : tr("Shuru se")) + tr(" se ") + (toStr ? dmy(toStr) : tr("Aaj tak"))) : tr("Tamam tareekhein");
    var aoa = [];
    aoa.push(["Easy Khata — " + title]);
    aoa.push(["Business: " + (p.name || "") + "  ·  " + (p.typeLabel || "") + (p.owner ? "  ·  Malik: " + p.owner : "") + (p.phone ? "  ·  " + p.phone : "")]);
    aoa.push(["Muddat: " + range + tr("  ·  Tayyar: ") + (generatedStr || "")]);
    aoa.push([]);
    var d = data || {};
    if (kind === "sales") {
      aoa.push(["Kull sales", d.count || 0]);
      aoa.push(["Kull items", d.totalQty || 0]);
      aoa.push(["Kull revenue", d.totalRevenue || 0]);
      aoa.push([]);
      aoa.push([tr("Sales report — product ke hisaab se")]);
      aoa.push(["Product", "Category", "Qty", "Unit", "Revenue"]);
      (d.rows || []).forEach(function (r) { aoa.push([r.productName, r.category, r.qty, r.unit, r.revenue]); });
      aoa.push(["Total", "", d.totalQty || 0, "", d.totalRevenue || 0]);
    } else if (kind === "purchases") {
      aoa.push(["Kull khareed", d.count || 0]);
      aoa.push(["Kull items", d.totalQty || 0]);
      aoa.push(["Kull cost", d.totalCost || 0]);
      aoa.push([]);
      aoa.push([tr("Purchase report — product ke hisaab se")]);
      aoa.push(["Product", "Qty", "Unit", "Cost"]);
      (d.rows || []).forEach(function (r) { aoa.push([r.productName, r.qty, r.unit, r.cost]); });
      aoa.push(["Total", d.totalQty || 0, "", d.totalCost || 0]);
    } else if (kind === "stock") {
      aoa.push(["Kull products", d.count || 0]);
      aoa.push(["Stock value (kharid)", d.totalCost || 0]);
      aoa.push(["Stock value (sale)", d.totalRetail || 0]);
      aoa.push([]);
      aoa.push(["Stock report — maujooda stock"]);
      aoa.push(["Product", "Category", "Stock", "Unit", "Buy price", "Cost value", "Sell price", "Retail value"]);
      (d.rows || []).forEach(function (r) { aoa.push([r.name, r.category, r.stock, r.unit, r.buyPrice, r.costValue, r.sellPrice, r.retailValue]); });
      aoa.push(["Total", "", "", "", "", d.totalCost || 0, "", d.totalRetail || 0]);
    } else {
      aoa.push(["Kull revenue", d.totalRevenue || 0]);
      aoa.push(["Kull cost", d.totalCost || 0]);
      aoa.push(["Kull profit", d.totalProfit || 0]);
      aoa.push([]);
      aoa.push([tr("Profit & loss — product ke hisaab se")]);
      aoa.push(["Product", "Category", "Qty", "Revenue", "Cost", "Profit"]);
      (d.rows || []).forEach(function (r) { aoa.push([r.productName, r.category, r.qty, r.revenue, r.cost, r.profit]); });
      aoa.push(["Total", "", d.totalQty || 0, d.totalRevenue || 0, d.totalCost || 0, d.totalProfit || 0]);
    }
    return aoa;
  }
  function bizReportCsvText(aoa) {
    return (aoa || []).map(function (row) {
      return (row || []).map(function (c) {
        var s = String(c == null ? "" : c);
        if (s.indexOf(",") !== -1 || s.indexOf('"') !== -1 || s.indexOf("\n") !== -1) return '"' + s.split('"').join('""') + '"';
        return s;
      }).join(",");
    }).join("\n");
  }
  function bizNowLocal() {
    var d = new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }
  var bizData = null;
  var bizTab = "dash";
  var bizEditId = null;
  var bizDeleteArm = null;
  function bizStoreKey() { return "easykhata_business_v1_" + (guestMode ? "guest" : (myId() || "anon")) + "_ws_" + (currentWorkspaceId || "default"); }
  function bizStoreKeyFor(wsid) { return "easykhata_business_v1_" + (guestMode ? "guest" : (myId() || "anon")) + "_ws_" + (wsid || "default"); }
  function bizReadStoreFor(wsid) {
    try {
      var raw = window.localStorage.getItem(bizStoreKeyFor(wsid));
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (d && Array.isArray(d.products) && Array.isArray(d.moves)) return d;
    } catch (e) {}
    return null;
  }
  function bizWriteStoreFor(wsid, data) { try { window.localStorage.setItem(bizStoreKeyFor(wsid), JSON.stringify(data)); } catch (e) {} }
  function bizLoad() {
    try {
      var raw = window.localStorage.getItem(bizStoreKey());
      if (raw) { var d = JSON.parse(raw); if (d && Array.isArray(d.products) && Array.isArray(d.moves)) { bizData = d; bizMigrate(); return; } }
    } catch (e) {}
    bizData = { profile: null, products: [], moves: [], sales: [], purchases: [], settings: { enabled: true, categories: [], lowStockDefault: 0, skuPrefix: "SKU-" } };
  }
  function bizMigrate() {
    // v176: purana v174/v175 data toote nahi — naye fields defaults se bharo.
    if (!Array.isArray(bizData.sales)) bizData.sales = [];
    if (!Array.isArray(bizData.purchases)) bizData.purchases = [];
    if (!bizData.settings || typeof bizData.settings !== "object") bizData.settings = {};
    // v178: template type — purana profile.type (label, e.g. "General Store")
    // ko template key mein badlo; products jin ki unit nahi, Piece lein.
    var t = bizData.profile && bizData.profile.type;
    if (t && !bizData.settings.type) bizData.settings.type = bizTemplateKeyForLabel(t);
    if (!bizData.settings.type) bizData.settings.type = "general";
    (bizData.products || []).forEach(function (p) { if (!p.unit) p.unit = "Piece"; });
  }
  function bizSettings() {
    if (!bizData) bizLoad();
    if (!bizData.settings || typeof bizData.settings !== "object") bizData.settings = {};
    var s = bizData.settings;
    if (s.enabled === undefined) s.enabled = true;
    if (!Array.isArray(s.categories)) s.categories = [];
    if (s.lowStockDefault == null) s.lowStockDefault = 0;
    if (!s.skuPrefix) s.skuPrefix = "SKU-";
    if (!s.type) s.type = "general";
    return s;
  }
  function bizModuleEnabled() {
    // Default ON — purana data ya khaali store par button kabhi na chhupe.
    try {
      var raw = window.localStorage.getItem(bizStoreKey());
      if (!raw) return true;
      var d = JSON.parse(raw);
      return !d.settings || d.settings.enabled !== false;
    } catch (e) { return true; }
  }
  function bizAllCategories() {
    // Admin ki shared categories + products se mili categories, aik list.
    var seen = {}, out = [];
    (bizSettings().categories || []).concat(bizCategories(bizData.products)).forEach(function (c) { var s = String(c || "").trim(); if (s && !seen[s]) { seen[s] = true; out.push(s); } });
    return out.sort();
  }
  function bizSave() { try { window.localStorage.setItem(bizStoreKey(), JSON.stringify(bizData)); } catch (e) {} }
  function bizSay(msg, elId) { var el = $(elId || "bizMsg"); if (el) el.textContent = msg || ""; }
  function bizProductById(id) { var found = null; (bizData.products || []).forEach(function (p) { if (p.id === id) found = p; }); return found; }
  function bizShowTab(tab) {
    bizTab = tab;
    ["dash", "products", "stock", "sales", "purchases", "setup", "reports"].forEach(function (t) {
      var pane = $("bizTab" + (t === "dash" ? "Dash" : t.charAt(0).toUpperCase() + t.slice(1)));
      if (pane) pane.hidden = t !== tab;
      var btn = $("bizTab" + (t === "dash" ? "Dash" : t.charAt(0).toUpperCase() + t.slice(1)) + "Btn");
      if (btn) btn.classList.toggle("is-active", t === tab);
    });
    if (tab === "dash") bizRenderCharts(); // v179: dashboard khulte hi charts taaza
  }
  // v178: business currency — profile ki currency ka symbol (PKR default);
  // sirf business helpers is se format karte hain, khata ledger ka fmtRs
  // bilkul nahi badla. PDF ke liye WinAnsi-safe code (INR ka ₹ PDF mein "?"
  // ban jata — is liye PDF mein "INR" likhte hain).
  function bizProfileCurrency() { return (bizData && bizData.profile && bizData.profile.currency) || "PKR"; }
  function bizFmt(n) { return bizFmtMoney(n, bizProfileCurrency()); }
  function bizPdfMoney(n) {
    var code = bizProfileCurrency();
    var map = { "PKR": "Rs", "USD": "$", "INR": "INR", "AED": "AED", "SAR": "SR", "GBP": "£" };
    var sym = map[code] || "Rs";
    var v = Math.round((Number(n) || 0) * 100) / 100;
    return sym + " " + v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }
  function bizProductUnit(id) { var p = bizProductById(id); return p ? (p.unit || "") : ""; }
  function bizStatCard(label, value, tone) {
    return '<div class="biz-stat' + (tone ? " biz-stat-" + tone : "") + '"><span>' + esc(label) + '</span><strong>' + esc(value) + '</strong></div>';
  }
  function bizRenderStats() {
    var v = bizStockValue(bizData.products);
    var low = bizLowStock(bizData.products);
    var t = bizSalesTotals(bizData.sales || [], bizData.purchases || [], bizData.products, todayLocal());
    var el = $("bizStats"); if (!el) return;
    el.innerHTML = bizStatCard(tr("Total products"), String(bizData.products.length), "") +
      bizStatCard(tr("Stock value (kharid)"), bizFmt(v.cost), "") +
      bizStatCard(tr("Stock value (sale)"), bizFmt(v.retail), "") +
      bizStatCard(tr("Low stock"), String(low.length), low.length ? "bad" : "good") +
      bizStatCard(tr("Aaj ki sales"), bizFmt(t.todayTotal), "") +
      bizStatCard(tr("Total revenue"), bizFmt(t.totalRevenue), "") +
      bizStatCard(tr("Profit (andaza)"), bizFmt(t.totalProfit), t.totalProfit >= 0 ? "good" : "bad") +
      bizStatCard(tr("Total khareed"), bizFmt(t.totalSpend), "");
    var val = $("bizValuation"); if (val) val.innerHTML =
      bizStatCard(tr("Kharid keemat"), bizFmt(v.cost), "") +
      bizStatCard(tr("Sale keemat"), bizFmt(v.retail), "") +
      bizStatCard(tr("Expected profit"), bizFmt(Math.round((v.retail - v.cost) * 100) / 100), (v.retail - v.cost) >= 0 ? "good" : "bad");
  }
  // v177: charts — hand-built inline SVG (koi library nahi, koi network
  // nahi, offline + guest mein bhi). Colours dono themes mein parhne
  // layak hain; text currentColor se theme se milta hai.
  var BIZ_CHART_COLORS = ["#0F766E", "#2E7550", "#B08D57", "#A84530", "#6FC2B6", "#E8B860", "#8b949e"];
  function bizChartColor(label, i) { return label === "Other" ? BIZ_CHART_COLORS[6] : BIZ_CHART_COLORS[i % 6]; }
  function bizDonutSvg(d) {
    if (!d || !d.slices || !d.slices.length) return "";
    var C = 2 * Math.PI * 70;
    var off = 0;
    var parts = d.slices.map(function (s, i) {
      var len = (s.pct / 100) * C;
      var str = '<circle cx="100" cy="100" r="70" fill="none" stroke="' + bizChartColor(s.label, i) + '" stroke-width="34" stroke-dasharray="' + len.toFixed(1) + " " + C.toFixed(1) + '" stroke-dashoffset="' + (-off).toFixed(1) + '" transform="rotate(-90 100 100)"/>';
      off += len;
      return str;
    }).join("");
    return '<svg viewBox="0 0 200 200" role="img" aria-label="' + esc(tr("Sales by category")) + '">' + parts +
      '<text x="100" y="97" text-anchor="middle" font-size="15" font-weight="800" fill="currentColor">' + esc(bizFmt(d.total)) + '</text>' +
      '<text x="100" y="117" text-anchor="middle" font-size="11" fill="currentColor">' + esc(tr("Total revenue")) + '</text></svg>';
  }
  function bizBarsSvg(d) {
    var base = 160, top = 12;
    var max = 1;
    (d.days || []).forEach(function (o) { if (o.sales > max) max = o.sales; if (o.purchases > max) max = o.purchases; });
    var n = (d.days || []).length || 1;
    var slot = 300 / n;
    var bw = Math.min(14, slot / 3);
    var bars = "", labels = "", vals = "";
    (d.days || []).forEach(function (o, i) {
      var x0 = 10 + i * slot + (slot - bw * 2 - 4) / 2;
      var hs = (o.sales / max) * (base - top);
      var hp = (o.purchases / max) * (base - top);
      bars += '<rect x="' + x0.toFixed(1) + '" y="' + (base - hs).toFixed(1) + '" width="' + bw + '" height="' + Math.max(0, hs).toFixed(1) + '" rx="2" fill="#0F766E"/>';
      bars += '<rect x="' + (x0 + bw + 4).toFixed(1) + '" y="' + (base - hp).toFixed(1) + '" width="' + bw + '" height="' + Math.max(0, hp).toFixed(1) + '" rx="2" fill="#8b949e"/>';
      labels += '<text x="' + (10 + i * slot + slot / 2).toFixed(1) + '" y="178" text-anchor="middle" font-size="11" fill="currentColor">' + esc(o.label) + '</text>';
      // v179: har non-zero bar ke upar us ki value — dono labels aik hi
      // unchai par hon to khareed wala 11px neechay sarak jata hai.
      var cur = bizProfileCurrency();
      var yS = Math.max(9, (base - hs) - 4), yP = Math.max(9, (base - hp) - 4);
      if (o.sales > 0 && o.purchases > 0 && Math.abs((base - hs) - (base - hp)) < 12) yP = yS + 11;
      if (o.sales > 0) vals += '<text x="' + (x0 + bw / 2).toFixed(1) + '" y="' + yS.toFixed(1) + '" text-anchor="middle" font-size="9" font-weight="700" fill="currentColor">' + esc(bizChartLabel(o.sales, cur)) + '</text>';
      if (o.purchases > 0) vals += '<text x="' + (x0 + bw + 4 + bw / 2).toFixed(1) + '" y="' + yP.toFixed(1) + '" text-anchor="middle" font-size="9" font-weight="700" fill="currentColor">' + esc(bizChartLabel(o.purchases, cur)) + '</text>';
    });
    return '<svg viewBox="0 0 320 190" role="img" aria-label="' + esc(tr("Aakhri 7 din — sales vs khareed")) + '">' + bars + vals +
      '<line x1="10" y1="160" x2="310" y2="160" stroke="currentColor" stroke-opacity="0.25"/>' + labels + '</svg>';
  }
  function bizLineSvg(d) {
    var W = 320, base = 110, top = 14;
    var pts = d.points || [];
    var max = (d.max && d.max > 0) ? d.max : 1;
    var n = pts.length || 1;
    var xs = function (i) { return 12 + (i * (W - 24)) / Math.max(1, n - 1); };
    var ys = function (v) { return base - (v / max) * (base - top); };
    var line = pts.map(function (p, i) { return xs(i).toFixed(1) + "," + ys(p.revenue).toFixed(1); }).join(" ");
    var area = "12," + base + " " + line + " " + xs(n - 1).toFixed(1) + "," + base;
    var dots = pts.map(function (p, i) { return '<circle cx="' + xs(i).toFixed(1) + '" cy="' + ys(p.revenue).toFixed(1) + '" r="3" fill="#0F766E"/>'; }).join("");
    // v179: sirf pehla, sab se bara aur aakhri point label hota hai —
    // har point par label 14 points mein takra jata (spacing ~23px);
    // takrao ho to label dot ke neechay chala jata hai.
    var labs = "";
    if (pts.length) {
      var maxI = 0;
      pts.forEach(function (p, i) { if (p.revenue > pts[maxI].revenue) maxI = i; });
      var idx = [];
      [0, maxI, n - 1].forEach(function (i) { if (idx.indexOf(i) === -1 && pts[i].revenue > 0) idx.push(i); });
      var placed = [];
      idx.forEach(function (i) {
        var lx = Math.max(18, Math.min(W - 18, xs(i)));
        var ly = ys(pts[i].revenue) - 6;
        var below = false;
        placed.forEach(function (pl) { if (Math.abs(lx - pl.x) < 32 && Math.abs(ly - pl.y) < 12) below = true; });
        if (below) ly = ys(pts[i].revenue) + 16;
        if (ly < 9) ly = 9;
        if (ly > 124) ly = 124;
        placed.push({ x: lx, y: ly });
        labs += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="middle" font-size="9" font-weight="700" fill="currentColor">' + esc(bizChartLabel(pts[i].revenue, bizProfileCurrency())) + '</text>';
      });
    }
    return '<svg viewBox="0 0 320 130" role="img" aria-label="' + esc(tr("Revenue trend — aakhri 14 din")) + '">' +
      '<polygon points="' + area + '" fill="#0F766E" fill-opacity="0.12"/>' +
      '<polyline points="' + line + '" fill="none" stroke="#0F766E" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' + dots + labs + '</svg>';
  }
  function bizCandleSvg(d) {
    var base = 148, top = 12;
    var cs = d.candles || [];
    if (!cs.length) return "";
    var lo = cs[0].low, hi = cs[0].high;
    cs.forEach(function (c) { if (c.low < lo) lo = c.low; if (c.high > hi) hi = c.high; });
    if (hi === lo) hi = lo + 1;
    var n = cs.length;
    var slot = 300 / n;
    var bw = Math.min(16, slot * 0.5);
    var ys = function (v) { return base - ((v - lo) / (hi - lo)) * (base - top); };
    var out = "";
    cs.forEach(function (c, i) {
      var cx = 10 + i * slot + slot / 2;
      var col = c.up ? "#3fb950" : "#f85149";
      var yO = ys(c.open), yC = ys(c.close);
      var yTop = Math.min(yO, yC), yBot = Math.max(yO, yC);
      if (yBot - yTop < 2) { yTop -= 1; yBot += 1; }
      out += '<line x1="' + cx.toFixed(1) + '" y1="' + ys(c.high).toFixed(1) + '" x2="' + cx.toFixed(1) + '" y2="' + ys(c.low).toFixed(1) + '" stroke="' + col + '" stroke-width="2"/>';
      out += '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + yTop.toFixed(1) + '" width="' + bw + '" height="' + (yBot - yTop).toFixed(1) + '" rx="1" fill="' + col + '"/>';
      out += '<text x="' + cx.toFixed(1) + '" y="166" text-anchor="middle" font-size="11" fill="currentColor">' + esc(c.label) + '</text>';
    });
    return '<svg viewBox="0 0 320 170" role="img" aria-label="' + esc(tr("Rozana sale range — aakhri 7 din")) + '">' + out + '</svg>';
  }
  function bizRenderCharts() {
    var card = $("bizChartsCard"); if (!card) return;
    if (bizTab !== "dash") return; // v179: charts sirf dashboard par bante hain — baaki tabs par render sasta
    var sales = bizData.sales || [];
    var purs = bizData.purchases || [];
    var today = todayLocal();
    var donut = bizChartDonut(sales, bizData.products);
    var daily = bizChartDaily(sales, purs, 7, today);
    var trend = bizChartTrend(sales, 14, today);
    var candles = bizChartCandles(sales, 7, today);
    var dEl = $("bizChartDonut");
    if (dEl) dEl.innerHTML = donut.slices.length ? bizDonutSvg(donut) : '<p class="biz-chart-empty">' + esc(tr("Abhi koi sale nahi — pehli sale ke baad charts yahan dikhenge.")) + '</p>';
    var lg = $("bizChartDonutLegend");
    if (lg) lg.innerHTML = donut.slices.length ? donut.slices.map(function (s, i) {
      return '<div class="biz-legend-row"><span class="biz-legend-dot" style="background:' + bizChartColor(s.label, i) + '"></span><span>' + esc(s.label === "Other" ? tr("Other") : s.label) + '</span><span class="muted">' + esc(s.pct + "%") + '</span><strong>' + esc(bizFmt(s.value)) + '</strong></div>';
    }).join("") : "";
    var anyActivity = false;
    daily.days.forEach(function (o) { if (o.sales > 0 || o.purchases > 0) anyActivity = true; });
    var bEl = $("bizChartBars");
    if (bEl) bEl.innerHTML = bizBarsSvg(daily) + (anyActivity ? "" : '<p class="biz-chart-empty">' + esc(tr("Aakhri 7 din mein koi sale ya khareed nahi.")) + '</p>');
    var tEl = $("bizChartTrend");
    if (tEl) tEl.innerHTML = bizLineSvg(trend) + (trend.max > 0 ? "" : '<p class="biz-chart-empty">' + esc(tr("Aakhri 14 din mein koi sale nahi.")) + '</p>');
    var cEl = $("bizChartCandles");
    if (cEl) cEl.innerHTML = candles.candles.length ? bizCandleSvg(candles) : '<p class="biz-chart-empty">' + esc(tr("Aakhri 7 din mein koi sale nahi — pehli sale ke baad candles yahan dikhenge.")) + '</p>';
    // v179: candle caption — range ki sab se bari / sab se chhoti sale.
    var cap = $("bizChartCandleCaption");
    if (cap) {
      var rg = bizCandleRange(candles.candles);
      cap.hidden = !rg;
      cap.textContent = rg ? (tr("Sab se bari sale") + ": " + bizFmt(rg.high) + " · " + tr("Sab se chhoti sale") + ": " + bizFmt(rg.low)) : "";
    }
  }
  function bizRenderLow() {
    var low = bizLowStock(bizData.products);
    var list = $("bizLowList"); if (!list) return;
    $("bizLowEmpty").hidden = low.length > 0;
    list.innerHTML = low.map(function (p) {
      return '<div class="biz-prow"><div class="biz-prow-main"><strong>' + esc(p.name) + '</strong><span class="muted">' + esc(tr("Stock") + ": " + p.stock + " " + bizUnitShort(p.unit) + " · " + tr("Reorder") + ": " + p.reorder) + '</span></div><button class="btn btn-soft biz-low-add" type="button" data-id="' + esc(p.id) + '">' + esc(tr("Stock add karein")) + '</button></div>';
    }).join("");
    list.querySelectorAll(".biz-low-add").forEach(function (b) { b.addEventListener("click", function () { bizShowTab("stock"); var s = $("bizMProduct"); if (s) s.value = b.getAttribute("data-id"); }); });
  }
  function bizRenderProducts() {
    var q = ($("bizPSearch").value || "").trim().toLowerCase();
    var cat = $("bizPCatFilter").value || "";
    var cats = bizAllCategories();
    var dl = $("bizCatList"); if (dl) dl.innerHTML = cats.map(function (c) { return "<option value=\"" + esc(c) + "\">"; }).join("");
    var cf = $("bizPCatFilter"); if (cf) { var cur = cf.value; cf.innerHTML = '<option value="">' + esc(tr("Sab")) + '</option>' + cats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join(""); cf.value = cur; }
    var rows = bizData.products.filter(function (p) {
      if (cat && String(p.category || "") !== cat) return false;
      if (q && (String(p.name || "") + " " + String(p.sku || "") + " " + String(p.category || "")).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var list = $("bizPList"); if (!list) return;
    $("bizPEmpty").hidden = rows.length > 0;
    list.innerHTML = rows.map(function (p) {
      var low = (Number(p.stock) || 0) <= (Number(p.reorder) || 0);
      return '<div class="biz-prow"><div class="biz-prow-main"><strong>' + esc(p.name) + '</strong><span class="muted">' + esc((p.category || "—") + " · " + p.unit + " · " + p.sku) + '</span><span class="muted">' + esc(tr("Kharid") + ": " + bizFmt(p.buyPrice) + " · " + tr("Sale") + ": " + bizFmt(p.sellPrice)) + '</span></div><div class="biz-prow-side"><span class="biz-badge ' + (low ? "biz-badge-low" : "biz-badge-ok") + '">' + esc(tr("Stock") + ": " + p.stock + " " + bizUnitShort(p.unit)) + '</span><span class="biz-prow-actions"><button class="btn btn-ghost biz-p-edit" type="button" data-id="' + esc(p.id) + '">' + esc(tr("Edit")) + '</button><button class="btn btn-ghost biz-p-del" type="button" data-id="' + esc(p.id) + '">' + esc(tr("Delete")) + '</button></span></div></div>';
    }).join("");
    list.querySelectorAll(".biz-p-edit").forEach(function (b) { b.addEventListener("click", function () { bizStartEdit(b.getAttribute("data-id")); }); });
    list.querySelectorAll(".biz-p-del").forEach(function (b) { b.addEventListener("click", function () { bizDeleteProduct(b.getAttribute("data-id"), b); }); });
  }
  function bizRenderMoves() {
    var sel = $("bizMProduct"); if (sel) { var cur = sel.value; sel.innerHTML = bizData.products.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + " (" + esc(tr("Stock") + ": " + p.stock + ")") + '</option>'; }).join(""); if (cur) sel.value = cur; }
    var form = $("bizMoveForm"); if (form) form.querySelectorAll("input,select,button").forEach(function (el) { el.disabled = bizData.products.length === 0; });
    var list = $("bizMoveList"); if (!list) return;
    var moves = bizData.moves.slice().sort(function (a, b) { return String(b.createdAt || "").localeCompare(String(a.createdAt || "")); }).slice(0, 50);
    $("bizMoveEmpty").hidden = moves.length > 0;
    list.innerHTML = moves.map(function (m) {
      var sign = m.type === "in" ? "+" : (m.type === "out" ? "−" : "→");
      var u = bizUnitShort(bizProductUnit(m.productId));
      return '<div class="biz-prow"><div class="biz-prow-main"><strong>' + esc(m.productName) + '</strong><span class="muted">' + esc(fmtDate(m.createdAt) + " " + String(m.createdAt || "").slice(11, 16) + (m.note ? " · " + m.note : "")) + '</span></div><span class="biz-badge ' + (m.type === "out" ? "biz-badge-low" : "biz-badge-ok") + '">' + esc(sign + " " + m.qty + (u ? " " + u : "")) + '</span></div>';
    }).join("");
  }
  function bizPrefillSalePrice(force) {
    var p = bizProductById($("bizSProduct").value); if (!p) return;
    var el = $("bizSPrice"); if (!el) return;
    if (force || el.value === "") el.value = (p.sellPrice == null ? "" : p.sellPrice);
    var u = $("bizSUnitLbl"); if (u) u.textContent = p.unit ? "(" + bizUnitShort(p.unit) + ")" : ""; // v178: qty ke sath unit dikhao
  }
  function bizRenderSales() {
    var sel = $("bizSProduct"); if (sel) { var cur = sel.value; sel.innerHTML = bizData.products.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + " (" + esc(tr("Stock") + ": " + p.stock + ")") + '</option>'; }).join(""); if (cur) sel.value = cur; bizPrefillSalePrice(false); }
    var form = $("bizSaleForm"); if (form) form.querySelectorAll("input,select,button").forEach(function (el) { el.disabled = bizData.products.length === 0; });
    var list = $("bizSaleList"); if (!list) return;
    var sales = (bizData.sales || []).slice().sort(function (a, b) { return String(b.createdAt || "").localeCompare(String(a.createdAt || "")); }).slice(0, 50);
    $("bizSaleEmpty").hidden = sales.length > 0;
    list.innerHTML = sales.map(function (s) {
      var u = bizUnitShort(bizProductUnit(s.productId));
      return '<div class="biz-prow"><div class="biz-prow-main"><strong>' + esc(s.productName) + '</strong><span class="muted">' + esc(fmtDate(s.createdAt) + " " + String(s.createdAt || "").slice(11, 16) + " · " + s.qty + (u ? " " + u : "") + " × " + bizFmt(s.price) + (s.note ? " · " + s.note : "")) + '</span></div><div class="biz-prow-side"><span class="biz-badge biz-badge-pay">' + esc(s.payment) + '</span><strong>' + esc(bizFmt(s.total)) + '</strong></div></div>';
    }).join("");
  }
  function bizPrefillPurchaseCost(force) {
    var p = bizProductById($("bizPuProduct").value); if (!p) return;
    var el = $("bizPuCost"); if (!el) return;
    if (force || el.value === "") el.value = (p.buyPrice == null ? "" : p.buyPrice);
    var u = $("bizPuUnitLbl"); if (u) u.textContent = p.unit ? "(" + bizUnitShort(p.unit) + ")" : ""; // v178: qty ke sath unit dikhao
  }
  function bizRenderPurchases() {
    var sel = $("bizPuProduct"); if (sel) { var cur = sel.value; sel.innerHTML = bizData.products.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + " (" + esc(tr("Stock") + ": " + p.stock + ")") + '</option>'; }).join(""); if (cur) sel.value = cur; bizPrefillPurchaseCost(false); }
    var form = $("bizPurchaseForm"); if (form) form.querySelectorAll("input,select,button").forEach(function (el) { el.disabled = bizData.products.length === 0; });
    var list = $("bizPuList"); if (!list) return;
    var purs = (bizData.purchases || []).slice().sort(function (a, b) { return String(b.createdAt || "").localeCompare(String(a.createdAt || "")); }).slice(0, 50);
    $("bizPuEmpty").hidden = purs.length > 0;
    list.innerHTML = purs.map(function (p) {
      var u = bizUnitShort(bizProductUnit(p.productId));
      return '<div class="biz-prow"><div class="biz-prow-main"><strong>' + esc(p.productName) + '</strong><span class="muted">' + esc(fmtDate(p.createdAt) + " " + String(p.createdAt || "").slice(11, 16) + " · " + p.qty + (u ? " " + u : "") + " × " + bizFmt(p.cost) + (p.supplier ? " · " + p.supplier : "") + (p.note ? " · " + p.note : "")) + '</span></div><div class="biz-prow-side"><span class="biz-badge biz-badge-ok">' + esc(tr("Kharid")) + '</span><strong>' + esc(bizFmt(p.total)) + '</strong></div></div>';
    }).join("");
  }
  function bizRenderProfile() {
    var el = $("bizProfileView"); if (!el) return;
    var p = bizData.profile;
    if (!p) { el.innerHTML = '<p class="muted">' + esc(tr("Setup abhi mukammal nahi — upar form bharein.")) + '</p>'; return; }
    el.innerHTML = '<div class="biz-profile"><strong>' + esc(p.name) + '</strong><span class="muted">' + esc(bizTemplateByKey(bizTemplateKeyForLabel(p.type)).label + " · " + p.currency) + '</span>' +
      (p.owner ? '<span class="muted">' + esc(tr("Malik") + ": " + p.owner) + '</span>' : "") +
      (p.phone ? '<span class="muted">' + esc(p.phone) + '</span>' : "") +
      (p.address ? '<span class="muted">' + esc(p.address) + '</span>' : "") +
      '<span class="muted">' + esc(tr("Tax") + ": " + (p.tax || 0) + "%") + '</span></div>';
  }
  function bizRenderSetupForm() {
    var p = bizData.profile || {};
    // v178: type select template keys se banta hai (JS) — purana label wali
    // profile migrate ho kar key ban chuki hoti hai (bizMigrate).
    var typeSel = $("bizSType");
    if (typeSel) {
      var cur = typeSel.value || bizSettings().type || "general";
      typeSel.innerHTML = bizBusinessTemplates().map(function (t) { return '<option value="' + esc(t.key) + '">' + esc(t.label) + '</option>'; }).join("");
      typeSel.value = cur;
      var hint = $("bizTemplateHint");
      if (hint) {
        var tpl = bizTemplateByKey(typeSel.value);
        hint.textContent = tr("Template ki categories") + ": " + (tpl.categories.length ? tpl.categories.join(", ") : tr("Koi tayyar category nahi — apni categories neechay add karein."));
      }
    }
    if ($("bizSName")) $("bizSName").value = p.name || "";
    if ($("bizSOwner")) $("bizSOwner").value = p.owner || "";
    if ($("bizSCurrency")) $("bizSCurrency").value = p.currency || "PKR";
    if ($("bizSPhone")) $("bizSPhone").value = p.phone || "";
    if ($("bizSTax")) $("bizSTax").value = (p.tax == null ? "" : p.tax);
    if ($("bizSAddress")) $("bizSAddress").value = p.address || "";
    if ($("bizSetupLowDefault")) $("bizSetupLowDefault").value = bizSettings().lowStockDefault;
    if ($("bizSetupSkuPrefix")) $("bizSetupSkuPrefix").value = bizSettings().skuPrefix;
    bizFillUnitSelect();
  }
  function renderBusiness() {
    bizLoad();
    // v179: pehli dafa categories khaali hon to template ki categories
    // lagao (sirf aik dafa — catsSeeded flag; user ka delete mehfooz).
    var seed = bizSeedCategories(bizSettings());
    if (seed.seeded) { bizData.settings = seed.settings; bizSave(); }
    bizShowTab(bizTab); // dash ho to charts bhi yahin bante hain (v179 lazy)
    bizRenderStats(); bizRenderLow(); bizRenderReports(); bizRenderProducts(); bizRenderMoves(); bizRenderSales(); bizRenderPurchases(); bizRenderProfile(); bizRenderSetupForm(); bizRenderSetupCats();
    bizSay("", "bizMsg");
  }
  function bizStartEdit(id) {
    var p = bizProductById(id); if (!p) return;
    bizEditId = id;
    $("bizPName").value = p.name || "";
    $("bizPCat").value = p.category || "";
    bizFillUnitSelect(p.unit || "Piece"); // v178: template units + custom unit
    $("bizPBuy").value = (p.buyPrice == null ? "" : p.buyPrice);
    $("bizPSell").value = (p.sellPrice == null ? "" : p.sellPrice);
    $("bizPSku").value = p.sku || "";
    $("bizPStock").value = (p.stock == null ? "" : p.stock);
    $("bizPReorder").value = (p.reorder == null ? "" : p.reorder);
    $("bizPCancelBtn").hidden = false;
    bizShowTab("products");
    window.scrollTo(0, 0);
    bizSay(tr("Edit kar rahe hain — save karte hi update ho jayega."), "bizPMsg");
  }
  function bizClearProductForm() {
    bizEditId = null;
    ["bizPName", "bizPCat", "bizPBuy", "bizPSell", "bizPSku", "bizPStock", "bizPReorder"].forEach(function (id) { var el = $(id); if (el) el.value = ""; });
    bizFillUnitSelect("Piece");
    $("bizPCancelBtn").hidden = true;
  }
  function bizSaveProduct(e) {
    if (e) e.preventDefault();
    var unitSel = $("bizPUnit").value || "Piece";
    var unit = unitSel === "__custom" ? (($("bizPUnitCustom").value || "").trim() || "Piece") : unitSel; // v178: custom unit free text
    var p = {
      id: bizEditId || newUuid(),
      name: ($("bizPName").value || "").trim(),
      category: ($("bizPCat").value || "").trim(),
      unit: unit,
      buyPrice: $("bizPBuy").value === "" ? 0 : Number($("bizPBuy").value),
      sellPrice: $("bizPSell").value === "" ? 0 : Number($("bizPSell").value),
      sku: ($("bizPSku").value || "").trim() || bizNextSku(bizData.products, bizSettings().skuPrefix),
      stock: $("bizPStock").value === "" ? 0 : Number($("bizPStock").value),
      reorder: $("bizPReorder").value === "" ? bizSettings().lowStockDefault : Number($("bizPReorder").value)
    };
    var errs = bizValidateProduct(p, bizData.products, bizEditId);
    if (errs.indexOf("name") !== -1) { bizSay(tr("Pehle product ka naam likhein."), "bizPMsg"); return; }
    if (errs.indexOf("buyPrice") !== -1 || errs.indexOf("sellPrice") !== -1) { bizSay(tr("Sahi price likhein (0 ya zyada)."), "bizPMsg"); return; }
    if (errs.indexOf("stock") !== -1 || errs.indexOf("reorder") !== -1) { bizSay(tr("Sahi stock likhein (0 ya zyada)."), "bizPMsg"); return; }
    if (errs.indexOf("skuDup") !== -1) { bizSay(tr("Ye SKU pehle se hai — koi aur SKU likhein."), "bizPMsg"); return; }
    if (bizEditId) {
      var old = bizProductById(bizEditId);
      if (old) { var oldStock = Number(old.stock) || 0; Object.keys(p).forEach(function (k) { old[k] = p[k]; }); if (oldStock !== p.stock) bizData.moves.push({ id: newUuid(), productId: old.id, productName: old.name, type: "adjust", qty: p.stock, note: tr("Edit se stock set"), createdAt: bizNowLocal() }); }
      bizSay(tr("Product update ho gaya."), "bizPMsg");
    } else {
      bizData.products.push(p);
      if (p.stock > 0) bizData.moves.push({ id: newUuid(), productId: p.id, productName: p.name, type: "in", qty: p.stock, note: tr("Opening stock"), createdAt: bizNowLocal() });
      bizSay(tr("Product save ho gaya."), "bizPMsg");
    }
    bizSave(); bizClearProductForm(); renderBusiness();
  }
  function bizDeleteProduct(id, btn) {
    var p = bizProductById(id); if (!p) return;
    if ((Number(p.stock) || 0) > 0) { bizSay(tr("Pehle stock 0 karein — Stock tab se adjust karein."), "bizPMsg"); bizShowTab("products"); return; }
    // v240: product delete par dohri confirmation (Boss order).
    askDoubleConfirm(tr("Product delete karein?"), "'" + (p.name || "") + "' — " + tr("ye product delete ho jayega."), tr("Delete"), function () {
      bizData.products = bizData.products.filter(function (q) { return q.id !== id; });
      bizSave(); renderBusiness();
      bizSay(tr("Product delete ho gaya."), "bizPMsg");
    });
  }
  function bizSaveMove(e) {
    if (e) e.preventDefault();
    var id = $("bizMProduct").value;
    var p = bizProductById(id); if (!p) { bizSay(tr("Pehle product add karein."), "bizMMsg"); return; }
    var type = $("bizMType").value;
    var qty = Number($("bizMQty").value);
    var note = ($("bizMNote").value || "").trim();
    var errs = bizValidateMove(Number(p.stock) || 0, type, qty);
    if (errs.indexOf("qty") !== -1) { bizSay(tr(type === "adjust" ? tr("Sahi quantity likhein (0 ya zyada).") : tr("Sahi quantity likhein (0 se zyada).")), "bizMMsg"); return; }
    if (errs.indexOf("insufficient") !== -1) { bizSay(tr("Stock kam hai — itna stock nahi hai."), "bizMMsg"); return; }
    if (errs.indexOf("type") !== -1) { bizSay(tr("Sahi type chunein."), "bizMMsg"); return; }
    p.stock = bizApplyMove(Number(p.stock) || 0, type, qty);
    bizData.moves.push({ id: newUuid(), productId: p.id, productName: p.name, type: type, qty: qty, note: note, createdAt: bizNowLocal() });
    bizSave(); renderBusiness();
    $("bizMQty").value = ""; $("bizMNote").value = "";
    bizSay(tr("Stock update ho gaya."), "bizMMsg");
  }
  function bizSaveSale(e) {
    if (e) e.preventDefault();
    var id = $("bizSProduct").value;
    var p = bizProductById(id);
    var qty = Number($("bizSQty").value);
    var price = $("bizSPrice").value === "" ? 0 : Number($("bizSPrice").value);
    var payment = $("bizSPayment").value || "Cash";
    var note = ($("bizSNote").value || "").trim();
    var now = bizNowLocal(); // sale + linked move — aik hi local timestamp
    var sale = { id: newUuid(), productId: id, productName: p ? p.name : "", category: p ? (p.category || "") : "", qty: qty, price: price, total: 0, buyPrice: p ? (Number(p.buyPrice) || 0) : 0, payment: payment, note: note, createdAt: now };
    var errs = bizValidateSale(sale, bizData.products);
    if (errs.indexOf("product") !== -1) { bizSay(tr("Pehle product chunein."), "bizSaleMsg"); return; }
    if (errs.indexOf("qty") !== -1) { bizSay(tr("Sahi quantity likhein (poori taadad, 0 se zyada)."), "bizSaleMsg"); return; }
    if (errs.indexOf("insufficient") !== -1) { bizSay(tr("Stock kam hai — itna stock nahi hai."), "bizSaleMsg"); return; }
    if (errs.indexOf("price") !== -1) { bizSay(tr("Sahi price likhein (0 ya zyada)."), "bizSaleMsg"); return; }
    sale.total = Math.round(qty * price * 100) / 100;
    p.stock = bizApplySale(Number(p.stock) || 0, qty);
    bizData.sales.push(sale);
    bizData.moves.push({ id: newUuid(), productId: p.id, productName: p.name, type: "out", qty: qty, note: note || (tr("Sale") + " — " + payment), createdAt: now });
    bizSave(); renderBusiness();
    $("bizSQty").value = "1"; $("bizSNote").value = ""; // v177: qty hamesha 1 se shuru — khaali placeholder wala papercut khatam
    bizSay(tr("Sale save ho gayi."), "bizSaleMsg");
  }
  function bizSavePurchase(e) {
    if (e) e.preventDefault();
    var id = $("bizPuProduct").value;
    var p = bizProductById(id);
    var qty = Number($("bizPuQty").value);
    var cost = $("bizPuCost").value === "" ? 0 : Number($("bizPuCost").value);
    var supplier = ($("bizPuSupplier").value || "").trim();
    var note = ($("bizPuNote").value || "").trim();
    var now = bizNowLocal(); // purchase + linked move — aik hi local timestamp
    var pur = { id: newUuid(), productId: id, productName: p ? p.name : "", qty: qty, cost: cost, total: 0, supplier: supplier, note: note, createdAt: now };
    var errs = bizValidatePurchase(pur);
    if (errs.indexOf("product") !== -1) { bizSay(tr("Pehle product chunein."), "bizPuMsg"); return; }
    if (errs.indexOf("qty") !== -1) { bizSay(tr("Sahi quantity likhein (0 se zyada)."), "bizPuMsg"); return; }
    if (errs.indexOf("cost") !== -1) { bizSay(tr("Sahi cost likhein (0 ya zyada)."), "bizPuMsg"); return; }
    pur.total = Math.round(qty * cost * 100) / 100;
    p.stock = bizApplyPurchase(Number(p.stock) || 0, qty);
    bizData.purchases.push(pur);
    bizData.moves.push({ id: newUuid(), productId: p.id, productName: p.name, type: "in", qty: qty, note: note || (supplier ? tr("Kharid") + " — " + supplier : tr("Kharid")), createdAt: now });
    bizSave(); renderBusiness();
    $("bizPuQty").value = "1"; $("bizPuNote").value = ""; // v177: sale wali fix — qty hamesha 1 se shuru
    bizSay(tr("Purchase save ho gaya."), "bizPuMsg");
  }
  function bizSaveSetup(e) {
    if (e) e.preventDefault();
    var name = ($("bizSName").value || "").trim();
    if (!name) { bizSay(tr("Business ka naam likhein."), "bizSMsg"); return; }
    var tax = $("bizSTax").value === "" ? 0 : Number($("bizSTax").value);
    if (!isFinite(tax) || tax < 0 || tax > 100) { bizSay(tr("Sahi tax likhein (0–100)."), "bizSMsg"); return; }
    var typeKey = ($("bizSType") && $("bizSType").value) || bizSettings().type || "general";
    var tpl = bizTemplateByKey(typeKey);
    // v178: profile mein display label, settings.type mein template key;
    // template ki categories bhi lagao (sirf missing add hoti hain).
    bizData.profile = { name: name, owner: ($("bizSOwner").value || "").trim(), type: tpl.label, currency: $("bizSCurrency").value || "PKR", phone: ($("bizSPhone").value || "").trim(), tax: tax, address: ($("bizSAddress").value || "").trim() };
    var res = bizApplyTemplate(bizSettings(), typeKey);
    bizData.settings = res.settings;
    bizSave(); renderBusiness();
    bizSay(tr("Setup save ho gaya."), "bizSMsg");
  }

  /* ---------- v178: universal setup (templates, units, setup categories) + Reports ----------
     Template change par sirf missing categories add hoti hain — products,
     sales ya purani categories kabhi delete nahi hoti. Reports sirf local
     store se banti hain; Excel/PDF wahi self-hosted vendor libs use karte
     hain jo khata ledger use karta hai (ensureReportLib) — koi CDN nahi. */
  var bizReportPreset = "today";
  function bizFillUnitSelect(selectedUnit) {
    var sel = $("bizPUnit"); if (!sel) return;
    var tpl = bizTemplateByKey(bizSettings().type);
    var opts = [];
    (tpl.units || []).concat(BIZ_UNITS).forEach(function (u) { if (opts.indexOf(u) === -1) opts.push(u); });
    var sel2 = selectedUnit || sel.value || "";
    var custom = sel2 && opts.indexOf(sel2) === -1;
    sel.innerHTML = opts.map(function (u) { return '<option value="' + esc(u) + '">' + esc(u) + '</option>'; }).join("") + '<option value="__custom">' + esc(tr("Custom unit")) + '</option>';
    sel.value = custom ? "__custom" : (sel2 || "Piece");
    var row = $("bizPUnitCustomRow");
    if (row) row.hidden = sel.value !== "__custom";
    var ci = $("bizPUnitCustom");
    if (ci) ci.value = custom ? sel2 : "";
  }
  function bizSetupTemplateChange() {
    var key = ($("bizSType") && $("bizSType").value) || "general";
    var res = bizApplyTemplate(bizSettings(), key);
    bizData.settings = res.settings;
    // v179: type label foran update — Save ka intezar nahi; profile ho
    // to us ka type bhi label ban jaye (summary line foran badle).
    var tpl = bizTemplateByKey(key);
    if (bizData.profile) bizData.profile.type = tpl.label;
    bizSave();
    bizRenderSetupForm(); bizRenderSetupCats(); bizRenderProducts(); bizFillUnitSelect(); bizRenderProfile();
    var msg = res.added > 0 ? tr("Template lag gaya — nayi categories add ho gayein.") : tr("Template lag gaya — categories pehle se maujood thiin.");
    bizSay(msg, "bizSMsg");
  }
  function bizRenderSetupCats() {
    var cl = $("bizSetupCatList"); if (!cl) return;
    var cats = bizSettings().categories;
    cl.innerHTML = cats.length ? cats.map(function (c) {
      return '<span class="biz-cat-chip">' + esc(c) + '<button type="button" data-biz-setup-cat-del="' + esc(c) + '" aria-label="' + esc(tr("Delete")) + '">\u00D7</button></span>';
    }).join("") : '<p class="muted">' + esc(tr("Abhi koi category nahi.")) + '</p>';
    cl.querySelectorAll("[data-biz-setup-cat-del]").forEach(function (b) { b.addEventListener("click", function () { bizSetupDeleteCategory(b.getAttribute("data-biz-setup-cat-del")); }); });
  }
  function bizSetupAddCategory() {
    var name = ($("bizSetupCatName").value || "").trim();
    var res = bizAddCategory(bizSettings().categories, name);
    if (!res.ok) { bizSay(tr(res.err === "dup" ? tr("Category pehle se hai.") : tr("Category ka naam likhein.")), "bizSetupCatMsg"); return; }
    bizSettings().categories = res.cats;
    bizSave();
    $("bizSetupCatName").value = "";
    bizRenderSetupCats(); bizRenderProducts();
    bizSay(tr("Category save ho gayi."), "bizSetupCatMsg");
  }
  function bizSetupDeleteCategory(name) {
    var res = bizRemoveCategory(bizSettings().categories, bizData.products, name);
    if (!res.ok) { bizSay(tr("Category istemal mein hai — pehle products se hatayein."), "bizSetupCatMsg"); return; }
    askDoubleConfirm(tr("Category delete karein?"), "'" + name + "' — " + tr("ye category delete ho jayegi."), tr("Delete"), function () {
      bizSettings().categories = res.cats;
      bizSave();
      bizRenderSetupCats(); bizRenderProducts();
      bizSay(tr("Category delete ho gayi."), "bizSetupCatMsg");
    });
  }
  function bizSetupSaveSettings() {
    var patch = {
      lowStockDefault: $("bizSetupLowDefault").value === "" ? 0 : Number($("bizSetupLowDefault").value),
      skuPrefix: ($("bizSetupSkuPrefix").value || "").trim()
    };
    var res = bizApplyAdminSettings(bizSettings(), patch);
    if (res.errs.length) { bizSay(tr(res.errs[0] === "skuPrefix" ? tr("Sahi SKU prefix likhein.") : tr("Sahi low-stock number likhein (0 ya zyada).")), "bizSetupSettingsMsg"); return; }
    bizData.settings = res.settings;
    bizSave();
    renderBusiness();
    bizSay(tr("Settings save ho gayein."), "bizSetupSettingsMsg");
  }
  function bizReportDataFor(kind, from, to) {
    if (kind === "purchases") return bizReportPurchases(bizData.purchases || [], from, to, bizData.products);
    if (kind === "stock") return bizReportStock(bizData.products);
    if (kind === "profit") return bizReportProfit(bizData.sales || [], bizData.products, from, to);
    return bizReportSales(bizData.sales || [], from, to, bizData.products);
  }
  function bizReportProfileObj() {
    var p = bizData.profile || {};
    return { name: p.name || "", typeLabel: p.type || bizTemplateByKey(bizSettings().type).label, owner: p.owner || "", phone: p.phone || "", address: p.address || "", currency: p.currency || "PKR" };
  }
  function bizReportRangeNow() {
    return bizReportRange(bizReportPreset, todayLocal(), $("bizReportFrom") ? $("bizReportFrom").value : "", $("bizReportTo") ? $("bizReportTo").value : "");
  }
  function bizRenderReports() {
    var kindEl = $("bizReportKind"); if (!kindEl) return;
    var kind = kindEl.value || "sales";
    var r = bizReportRangeNow();
    // v179: preset active ho to From/To mein us ki asal dates dikhao —
    // khaali mm/dd/yyyy placeholder na rahe; custom mein values wahi
    // rehti hain jo user ne likhi (range unhi se banta hai).
    var fEl = $("bizReportFrom"); if (fEl) fEl.value = r.from || "";
    var tEl = $("bizReportTo"); if (tEl) tEl.value = r.to || "";
    var d = bizReportDataFor(kind, r.from, r.to);
    var titles = { sales: "Sales report", purchases: "Purchase report", stock: "Stock report", profit: "Profit and loss" };
    var rangeText = (r.from || r.to) ? ((r.from ? fmtDate(r.from) : "—") + tr(" se ") + (r.to ? fmtDate(r.to) : "—")) : tr("All time");
    var titleEl = $("bizReportTitle"); if (titleEl) titleEl.textContent = tr(titles[kind]) + " · " + rangeText;
    var dateWrap = $("bizReportDateWrap"); if (dateWrap) dateWrap.hidden = kind === "stock";
    var sum = $("bizReportSummary"); if (sum) {
      if (kind === "sales") sum.innerHTML = bizStatCard(tr("Kull sales"), String(d.count), "") + bizStatCard(tr("Kull items"), String(d.totalQty), "") + bizStatCard(tr("Kull revenue"), bizFmt(d.totalRevenue), "");
      else if (kind === "purchases") sum.innerHTML = bizStatCard(tr("Kull khareed"), String(d.count), "") + bizStatCard(tr("Kull items"), String(d.totalQty), "") + bizStatCard(tr("Kull cost"), bizFmt(d.totalCost), "");
      else if (kind === "stock") sum.innerHTML = bizStatCard(tr("Kull products"), String(d.count), "") + bizStatCard(tr("Stock value (kharid)"), bizFmt(d.totalCost), "") + bizStatCard(tr("Stock value (sale)"), bizFmt(d.totalRetail), "");
      else sum.innerHTML = bizStatCard(tr("Kull revenue"), bizFmt(d.totalRevenue), "") + bizStatCard(tr("Kull cost"), bizFmt(d.totalCost), "") + bizStatCard(tr("Kull profit"), bizFmt(d.totalProfit), d.totalProfit >= 0 ? "good" : "bad");
    }
    var wrap = $("bizReportTableWrap"); var empty = $("bizReportEmpty");
    var rows = d.rows || [];
    if (empty) {
      empty.hidden = rows.length > 0;
      empty.textContent = kind === "stock" ? tr("Abhi koi product nahi — pehle product add karein.") : tr("Is range mein koi data nahi — koi aur range chunein ya pehle sale/khareed record karein.");
    }
    if (!wrap) return;
    function head(cols) { return "<thead><tr>" + cols.map(function (c) { return "<th" + (c.r ? ' class="r"' : "") + ">" + esc(c.t) + "</th>"; }).join("") + "</tr></thead>"; }
    function moneyCell(n) { return '<td class="r">' + esc(bizFmt(n)) + '</td>'; }
    function qtyCell(q, u) { return "<td>" + esc(String(q) + (u ? " " + bizUnitShort(u) : "")) + "</td>"; }
    var html = "";
    if (kind === "sales") {
      html = '<table class="biz-table">' + head([{ t: tr("Product") }, { t: tr("Category") }, { t: tr("Qty") }, { t: tr("Revenue"), r: 1 }]) + "<tbody>" +
        rows.map(function (x) { return "<tr><td>" + esc(x.productName) + "</td><td>" + esc(x.category || "—") + "</td>" + qtyCell(x.qty, x.unit) + moneyCell(x.revenue) + "</tr>"; }).join("") +
        '</tbody><tfoot><tr><td>' + esc(tr("Total")) + '</td><td></td>' + qtyCell(d.totalQty, "") + moneyCell(d.totalRevenue) + "</tr></tfoot></table>";
    } else if (kind === "purchases") {
      html = '<table class="biz-table">' + head([{ t: tr("Product") }, { t: tr("Qty") }, { t: tr("Cost"), r: 1 }]) + "<tbody>" +
        rows.map(function (x) { return "<tr><td>" + esc(x.productName) + "</td>" + qtyCell(x.qty, x.unit) + moneyCell(x.cost) + "</tr>"; }).join("") +
        '</tbody><tfoot><tr><td>' + esc(tr("Total")) + '</td>' + qtyCell(d.totalQty, "") + moneyCell(d.totalCost) + "</tr></tfoot></table>";
    } else if (kind === "stock") {
      html = '<table class="biz-table">' + head([{ t: tr("Product") }, { t: tr("Category") }, { t: tr("Stock") }, { t: tr("Buy price"), r: 1 }, { t: tr("Cost value"), r: 1 }, { t: tr("Sell price"), r: 1 }, { t: tr("Retail value"), r: 1 }]) + "<tbody>" +
        rows.map(function (x) { return "<tr><td>" + esc(x.name) + "</td><td>" + esc(x.category || "—") + "</td>" + qtyCell(x.stock, x.unit) + moneyCell(x.buyPrice) + moneyCell(x.costValue) + moneyCell(x.sellPrice) + moneyCell(x.retailValue) + "</tr>"; }).join("") +
        '</tbody><tfoot><tr><td>' + esc(tr("Total")) + '</td><td></td><td></td><td></td>' + moneyCell(d.totalCost) + "<td></td>" + moneyCell(d.totalRetail) + "</tr></tfoot></table>";
    } else {
      html = '<table class="biz-table">' + head([{ t: tr("Product") }, { t: tr("Category") }, { t: tr("Qty") }, { t: tr("Revenue"), r: 1 }, { t: tr("Cost"), r: 1 }, { t: tr("Profit"), r: 1 }]) + "<tbody>" +
        rows.map(function (x) { return "<tr><td>" + esc(x.productName) + "</td><td>" + esc(x.category || "—") + "</td>" + qtyCell(x.qty, x.unit) + moneyCell(x.revenue) + moneyCell(x.cost) + moneyCell(x.profit) + "</tr>"; }).join("") +
        '</tbody><tfoot><tr><td>' + esc(tr("Total")) + '</td><td></td>' + qtyCell(d.totalQty, "") + moneyCell(d.totalRevenue) + moneyCell(d.totalCost) + moneyCell(d.totalProfit) + "</tr></tfoot></table>";
    }
    wrap.innerHTML = html;
  }
  function bizReportFileBase(kind) {
    var names = { sales: "Sales", purchases: "Purchase", stock: "Stock", profit: "Profit" };
    return "EasyKhata-" + (names[kind] || "Business") + "-Report-" + todayLocal();
  }
  async function bizDownloadReportXlsx() {
    var kind = ($("bizReportKind") || {}).value || "sales";
    var r = bizReportRangeNow();
    var d = bizReportDataFor(kind, r.from, r.to);
    var aoa = bizReportXlsxRows(kind, d, bizReportProfileObj(), r.from, r.to, bizNowLocal().replace("T", " "));
    var base = bizReportFileBase(kind);
    var X = await ensureReportLib("xlsx");
    if (!X) {
      downloadBlob(new Blob([bizReportCsvText(aoa)], { type: "text/csv;charset=utf-8" }), base + ".csv");
      bizSay(tr("Excel library nahi mili — CSV download ho gaya."), "bizReportMsg");
      return;
    }
    try {
      var wb = X.utils.book_new();
      var ws = X.utils.aoa_to_sheet(aoa);
      var maxC = 0;
      aoa.forEach(function (row) { if (row.length > maxC) maxC = row.length; });
      var headRow = -1;
      aoa.forEach(function (row, i) { if (row && row[0] === "Product") headRow = i; });
      var totalRow = aoa.length - 1;
      ws["!merges"] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: maxC - 1 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: maxC - 1 } },
        { s: { r: 2, c: 0 }, e: { r: 2, c: maxC - 1 } }
      ];
      if (headRow > 0) ws["!merges"].push({ s: { r: headRow - 1, c: 0 }, e: { r: headRow - 1, c: maxC - 1 } });
      var widths = { sales: [28, 18, 10, 10, 16], purchases: [28, 10, 10, 16], stock: [24, 16, 10, 10, 12, 14, 12, 14], profit: [24, 16, 10, 14, 14, 14] };
      ws["!cols"] = (widths[kind] || widths.sales).map(function (w) { return { wch: w }; });
      ws["!margins"] = { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
      xCell(ws, "A1", X_TITLE);
      xCell(ws, "A2", X_META);
      xCell(ws, "A3", X_META);
      function colLetter(i) { return String.fromCharCode(65 + i); }
      if (headRow >= 0) {
        xCell(ws, "A" + headRow, X_SECTION);
        for (var c = 0; c < maxC; c++) xCell(ws, colLetter(c) + (headRow + 1), xHeadStyle(c >= 2));
        for (var ri = headRow + 1; ri < totalRow; ri++) {
          var zebra = (ri - headRow) % 2 === 0;
          for (var cj = 0; cj < maxC; cj++) {
            var cell = ws[colLetter(cj) + (ri + 1)];
            var isNum = cell && typeof cell.v === "number";
            xCell(ws, colLetter(cj) + (ri + 1), xDataStyle(zebra, isNum, false, cj === 0), isNum ? "#,##0.00" : undefined);
          }
        }
        for (var ck = 0; ck < maxC; ck++) {
          var tc = ws[colLetter(ck) + (totalRow + 1)];
          var tNum = tc && typeof tc.v === "number";
          xCell(ws, colLetter(ck) + (totalRow + 1), xTotalStyle(tNum, false), tNum ? "#,##0.00" : undefined);
        }
      }
      X.utils.book_append_sheet(wb, ws, "Report");
      var bytes = X.write(wb, { bookType: "xlsx", type: "array", cellStyles: true });
      downloadBlob(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), base + ".xlsx");
      bizSay(tr("Excel report download ho gaya."), "bizReportMsg");
    } catch (e) {
      downloadBlob(new Blob([bizReportCsvText(aoa)], { type: "text/csv;charset=utf-8" }), base + ".csv");
      bizSay(tr("Excel nahi ban saka — CSV download ho gaya."), "bizReportMsg");
    }
  }
  async function bizDownloadReportPdf() {
    var PdfCtor = await ensureReportLib("jspdf");
    if (!PdfCtor) { bizSay(tr("PDF library nahi mili — internet check karke dobara try karein."), "bizReportMsg"); return; }
    var kind = ($("bizReportKind") || {}).value || "sales";
    var r = bizReportRangeNow();
    var d = bizReportDataFor(kind, r.from, r.to);
    var prof = bizReportProfileObj();
    var titles = { sales: "Sales Report", purchases: "Purchase Report", stock: "Stock Report", profit: "Profit & Loss Report" };
    var title = titles[kind] || "Business Report";
    try {
      var base = pdfBase(new PdfCtor({ unit: "pt", format: "a4" }));
      var doc = base.doc, M = base.M, R = base.R, C = base.C;
      base.headerBand(title, fmtDateLong(todayLocal()));
      base.metaLine("Business: " + (prof.name || "") + "  ·  " + (prof.typeLabel || "") + (prof.owner ? "  ·  Malik: " + prof.owner : "") + (prof.phone ? "  ·  " + prof.phone : ""));
      if (prof.address) base.metaLine("Pata: " + prof.address);
      var rangeText = (r.from || r.to) ? (tr("Muddat: ") + (r.from ? fmtDate(r.from) : tr("Shuru se")) + tr(" se ") + (r.to ? fmtDate(r.to) : tr("Aaj tak"))) : tr("Muddat: Tamam tareekhein");
      base.metaLine(rangeText + tr("  ·  Tayyar: ") + bizNowLocal().replace("T", " "));
      if (kind === "sales") base.summaryCards([
        { label: "Kull sales", value: String(d.count), color: C.blue },
        { label: "Kull items", value: String(d.totalQty), color: C.steel },
        { label: "Kull revenue", value: bizPdfMoney(d.totalRevenue), color: C.green }
      ]);
      else if (kind === "purchases") base.summaryCards([
        { label: "Kull khareed", value: String(d.count), color: C.blue },
        { label: "Kull items", value: String(d.totalQty), color: C.steel },
        { label: "Kull cost", value: bizPdfMoney(d.totalCost), color: C.red }
      ]);
      else if (kind === "stock") base.summaryCards([
        { label: "Kull products", value: String(d.count), color: C.blue },
        { label: "Stock (kharid)", value: bizPdfMoney(d.totalCost), color: C.steel },
        { label: "Stock (sale)", value: bizPdfMoney(d.totalRetail), color: C.green }
      ]);
      else base.summaryCards([
        { label: "Kull revenue", value: bizPdfMoney(d.totalRevenue), color: C.green },
        { label: "Kull cost", value: bizPdfMoney(d.totalCost), color: C.red },
        { label: "Kull profit", value: bizPdfMoney(d.totalProfit), color: C.blue }
      ]);
      base.section(title + " — tafseel");
      var rows = d.rows || [];
      if (kind === "sales") {
        (function () {
          function head() { base.tableHead([{ t: "Product", x: M, maxW: 220 }, { t: "Qty", x: 300, align: "right", maxW: 70 }, { t: "Revenue", x: R, align: "right", maxW: 120 }]); }
          head();
          if (!rows.length) base.emptyBox(tr("Is range mein koi data nahi."));
          rows.forEach(function (x, i) {
            if (base.needPage(14)) head();
            base.tableRow([{ t: x.productName, x: M, maxW: 220 }, { t: String(x.qty) + (x.unit ? " " + bizUnitShort(x.unit) : ""), x: 300, align: "right", maxW: 70 }, { t: bizPdfMoney(x.revenue), x: R, align: "right", maxW: 120 }], i % 2 === 1);
          });
          if (rows.length) base.totalsRow([{ t: "Total", x: M, maxW: 220 }, { t: String(d.totalQty), x: 300, align: "right", maxW: 70 }, { t: bizPdfMoney(d.totalRevenue), x: R, align: "right", maxW: 120 }]);
        })();
      } else if (kind === "purchases") {
        (function () {
          function head() { base.tableHead([{ t: "Product", x: M, maxW: 220 }, { t: "Qty", x: 300, align: "right", maxW: 70 }, { t: "Cost", x: R, align: "right", maxW: 120 }]); }
          head();
          if (!rows.length) base.emptyBox(tr("Is range mein koi data nahi."));
          rows.forEach(function (x, i) {
            if (base.needPage(14)) head();
            base.tableRow([{ t: x.productName, x: M, maxW: 220 }, { t: String(x.qty) + (x.unit ? " " + bizUnitShort(x.unit) : ""), x: 300, align: "right", maxW: 70 }, { t: bizPdfMoney(x.cost), x: R, align: "right", maxW: 120 }], i % 2 === 1);
          });
          if (rows.length) base.totalsRow([{ t: "Total", x: M, maxW: 220 }, { t: String(d.totalQty), x: 300, align: "right", maxW: 70 }, { t: bizPdfMoney(d.totalCost), x: R, align: "right", maxW: 120 }]);
        })();
      } else if (kind === "stock") {
        (function () {
          function head() { base.tableHead([{ t: "Product", x: M, maxW: 150 }, { t: "Stock", x: 215, align: "right", maxW: 60 }, { t: "Cost value", x: 310, align: "right", maxW: 100 }, { t: "Retail value", x: R, align: "right", maxW: 100 }]); }
          head();
          if (!rows.length) base.emptyBox(tr("Abhi koi product nahi."));
          rows.forEach(function (x, i) {
            if (base.needPage(14)) head();
            base.tableRow([{ t: x.name, x: M, maxW: 150 }, { t: String(x.stock) + (x.unit ? " " + bizUnitShort(x.unit) : ""), x: 215, align: "right", maxW: 60 }, { t: bizPdfMoney(x.costValue), x: 310, align: "right", maxW: 100 }, { t: bizPdfMoney(x.retailValue), x: R, align: "right", maxW: 100 }], i % 2 === 1);
          });
          if (rows.length) base.totalsRow([{ t: "Total", x: M, maxW: 150 }, { t: "", x: 215 }, { t: bizPdfMoney(d.totalCost), x: 310, align: "right", maxW: 100 }, { t: bizPdfMoney(d.totalRetail), x: R, align: "right", maxW: 100 }]);
        })();
      } else {
        (function () {
          function head() { base.tableHead([{ t: "Product", x: M, maxW: 150 }, { t: "Revenue", x: 250, align: "right", maxW: 90 }, { t: "Cost", x: 360, align: "right", maxW: 90 }, { t: "Profit", x: R, align: "right", maxW: 100 }]); }
          head();
          if (!rows.length) base.emptyBox(tr("Is range mein koi data nahi."));
          rows.forEach(function (x, i) {
            if (base.needPage(14)) head();
            base.tableRow([{ t: x.productName, x: M, maxW: 150 }, { t: bizPdfMoney(x.revenue), x: 250, align: "right", maxW: 90 }, { t: bizPdfMoney(x.cost), x: 360, align: "right", maxW: 90 }, { t: bizPdfMoney(x.profit), x: R, align: "right", maxW: 100 }], i % 2 === 1);
          });
          if (rows.length) base.totalsRow([{ t: "Total", x: M, maxW: 150 }, { t: bizPdfMoney(d.totalRevenue), x: 250, align: "right", maxW: 90 }, { t: bizPdfMoney(d.totalCost), x: 360, align: "right", maxW: 90 }, { t: bizPdfMoney(d.totalProfit), x: R, align: "right", maxW: 100 }]);
        })();
      }
      base.addFooter();
      downloadBlob(doc.output("blob"), bizReportFileBase(kind) + ".pdf");
      bizSay(tr("PDF report download ho gaya."), "bizReportMsg");
    } catch (e) {
      bizSay(tr("PDF report nahi ban saki — dobara try karein."), "bizReportMsg");
    }
  }

  /* ---------- v176: Admin Panel Business controls (admin-only, local data) ----------
     Sirf adminView ke andar; guest kabhi nahi dekhta (isAdmin gate). Har
     control is device ke local business store par kaam karta hai — koi
     cross-user/cloud view nahi (v174 SQL cloud sync abhi pending hai). */
  var bizResetArm = false;
  function renderAdminBusiness() {
    var sec = $("bizAdminBizSection"); if (!sec) return;
    sec.hidden = !isAdmin() || (typeof adminPageCurrent!=="undefined" && adminPageCurrent!=="business");
    if (!isAdmin()) return;
    bizLoad();
    var ov = $("bizAdminOverview"); if (ov) {
      if (!workspaces.length) { ov.innerHTML = '<p class="muted">' + esc(tr("Koi workspace nahi.")) + '</p>'; }
      else {
        var today = todayLocal();
        ov.innerHTML = workspaces.map(function (w) {
          var d = bizReadStoreFor(w.id);
          var enabled = !d || !d.settings || d.settings.enabled !== false;
          var head = '<strong>' + esc(w.name) + '</strong>' + (w.type === "business" ? '<span class="muted"> · ' + esc(tr("Business")) + '</span>' : '');
          var body = "";
          if (!d || !bizAdminSummary(d, today).hasData) { body = '<span class="muted">' + esc(tr("Abhi business data nahi.")) + '</span>'; }
          else {
            var s = bizAdminSummary(d, today);
            body = '<span class="muted">' + esc(s.products + " " + tr("Products") + " · " + tr("Stock") + " " + fmtRs(s.stockValue) + " · " + tr("Low stock") + " " + s.lowCount) + '</span>' +
              '<span class="muted">' + esc(tr("Aaj ki sales") + " " + fmtRs(s.todaySales) + " · " + tr("Total revenue") + " " + fmtRs(s.totalRevenue)) + '</span>';
          }
          return '<div class="biz-prow"><div class="biz-prow-main">' + head + body + '</div><div class="biz-prow-side"><label class="biz-admin-toggle"><input type="checkbox" data-biz-ws-toggle="' + esc(w.id) + '"' + (enabled ? " checked" : "") + '> <span>' + esc(tr("Business module")) + '</span></label></div></div>';
        }).join("");
        ov.querySelectorAll("[data-biz-ws-toggle]").forEach(function (cb) {
          cb.addEventListener("change", function () {
            var wsid = cb.getAttribute("data-biz-ws-toggle");
            var d = bizReadStoreFor(wsid) || { profile: null, products: [], moves: [], sales: [], purchases: [], settings: { enabled: true, categories: [], lowStockDefault: 0, skuPrefix: "SKU-" } };
            if (!d.settings || typeof d.settings !== "object") d.settings = {};
            d.settings.enabled = cb.checked;
            bizWriteStoreFor(wsid, d);
            if (wsid === currentWorkspaceId) bizLoad();
            renderDrawer();
            renderAdminBusiness();
            bizSay(tr(cb.checked ? "Business module chalu kar diya." : tr("Business module band kar diya.")), "bizAdminMsg");
          });
        });
      }
    }
    var cl = $("bizAdminCatList"); if (cl) {
      var cats = bizSettings().categories;
      cl.innerHTML = cats.length ? cats.map(function (c) {
        return '<span class="biz-cat-chip">' + esc(c) + '<button type="button" data-biz-cat-del="' + esc(c) + '" aria-label="' + esc(tr("Delete")) + '">×</button></span>';
      }).join("") : '<p class="muted">' + esc(tr("Abhi koi category nahi.")) + '</p>';
      cl.querySelectorAll("[data-biz-cat-del]").forEach(function (b) { b.addEventListener("click", function () { bizAdminDeleteCategory(b.getAttribute("data-biz-cat-del")); }); });
    }
    var s = bizSettings();
    if ($("bizAdminLowDefault")) $("bizAdminLowDefault").value = s.lowStockDefault;
    if ($("bizAdminSkuPrefix")) $("bizAdminSkuPrefix").value = s.skuPrefix;
  }
  function bizAdminAddCategory() {
    if (!isAdmin()) return;
    var name = ($("bizAdminCatName").value || "").trim();
    var res = bizAddCategory(bizSettings().categories, name);
    if (!res.ok) { bizSay(tr(res.err === "dup" ? tr("Category pehle se hai.") : tr("Category ka naam likhein.")), "bizAdminMsg"); return; }
    bizSettings().categories = res.cats;
    bizSave();
    $("bizAdminCatName").value = "";
    renderAdminBusiness(); renderBusiness();
    bizSay(tr("Category save ho gayi."), "bizAdminMsg");
  }
  function bizAdminDeleteCategory(name) {
    if (!isAdmin()) return;
    var res = bizRemoveCategory(bizSettings().categories, bizData.products, name);
    if (!res.ok) { bizSay(tr("Category istemal mein hai — pehle products se hatayein."), "bizAdminMsg"); return; }
    askDoubleConfirm(tr("Category delete karein?"), "'" + name + "' — " + tr("ye category delete ho jayegi."), tr("Delete"), function () {
      bizSettings().categories = res.cats;
      bizSave();
      renderAdminBusiness(); renderBusiness();
      bizSay(tr("Category delete ho gayi."), "bizAdminMsg");
    });
  }
  function bizAdminSaveSettings() {
    if (!isAdmin()) return;
    var patch = {
      lowStockDefault: $("bizAdminLowDefault").value === "" ? 0 : Number($("bizAdminLowDefault").value),
      skuPrefix: ($("bizAdminSkuPrefix").value || "").trim()
    };
    var res = bizApplyAdminSettings(bizSettings(), patch);
    if (res.errs.length) { bizSay(tr(res.errs[0] === "skuPrefix" ? tr("Sahi SKU prefix likhein.") : tr("Sahi low-stock number likhein (0 ya zyada).")), "bizAdminMsg"); return; }
    bizData.settings = res.settings;
    bizSave();
    renderAdminBusiness(); renderBusiness();
    bizSay(tr("Settings save ho gayein."), "bizAdminMsg");
  }
  function bizAdminExport() {
    if (!isAdmin()) return;
    var blob = new Blob([bizExportJson(bizData)], { type: "application/json" });
    var url = window.URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "easy-khata-business-" + (currentWorkspaceId || "default") + ".json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { window.URL.revokeObjectURL(url); }, 1000);
    bizSay(tr("Business data export ho gaya."), "bizAdminMsg");
  }
  function bizAdminReset() {
    if (!isAdmin()) return;
    // v240: business data reset par dohri confirmation (Boss order).
    askDoubleConfirm(tr("Business data reset karein?"), tr("Saara business data reset ho jayega."), tr("Reset business data"), function () {
      try { window.localStorage.removeItem(bizStoreKey()); } catch (e) {}
      bizLoad(); renderBusiness(); renderAdminBusiness(); renderDrawer();
      bizSay(tr("Business data reset ho gaya."), "bizAdminMsg");
    });
  }

  /* ---------- v115: Ghar ka kharcha (household) ---------- */
  function renderHousehold() {
    var el = $("householdBody"); if (!el) return;
    var key = todayLocal().slice(0, 7), me = myId();
    var byCat = {}, byPerson = {}, totalMinor = 0;
    balanceTxns().forEach(function (t) {
      if (String(t.txn_date || "").slice(0, 7) !== key) return;
      if (t.payer_id !== me) return; // sirf diye hue = kharcha
      var a = moneyToMinor(t.amount);
      totalMinor += a;
      var cat = cleanCategory(t.category);
      byCat[cat] = (byCat[cat] || 0) + a;
      byPerson[t.receiver_id] = (byPerson[t.receiver_id] || 0) + a;
    });
    if (!totalMinor) { el.innerHTML = '<p class="empty">' + tr("Is mahine abhi koi kharcha nahi.") + '</p>'; return; }
    var cats = Object.keys(byCat).sort(function (x, y) { return byCat[y] - byCat[x]; });
    var maxCat = byCat[cats[0]] || 1;
    var html = '<div class="hh-total"><span>' + tr("Is mahine kul kharcha") + '</span><strong>' + esc(fmtRs(moneyFromMinor(totalMinor))) + "</strong></div>";
    html += '<p class="section-label">CATEGORY</p>';
    cats.forEach(function (cat) {
      var pct = Math.round((byCat[cat] / maxCat) * 100);
      html += '<div class="hh-row hh-cat-row"><span class="hh-cat">' + esc(cat) + '</span><div class="hh-bar"><i style="width:' + pct + '%"></i></div><span class="hh-pct">' + pct + '%</span><strong>' + esc(fmtRs(moneyFromMinor(byCat[cat]))) + "</strong></div>";
    });
    var persons = Object.keys(byPerson).sort(function (x, y) { return byPerson[y] - byPerson[x]; });
    if (persons.length) {
      html += '<p class="section-label">MEMBER</p>';
      persons.forEach(function (pid) {
        var nm = profileName(pid);
        var initial = (nm && nm !== "Naam nahi mila") ? nm.trim().charAt(0).toUpperCase() : "?";
        var nameHtml = (nm === "Naam nahi mila") ? partyNameMarkup(pid) : esc(nm);
        html += '<div class="hh-row hh-member-row"><span class="hh-avatar">' + esc(initial) + '</span><span class="hh-name">' + nameHtml + '</span><strong>' + esc(fmtRs(moneyFromMinor(byPerson[pid]))) + "</strong></div>";
      });
    }
    el.innerHTML = html;
  }

  /* ---------- v118: English/Urdu switch (core labels) + Home shortcuts ---------- */
  var LANG_KEY = "easykhata_lang_v1";
  var lang = "en"; // v211: default language English (pehle "ur" tha) — saved preference (LANG_KEY) ab bhi jeet-ti hai, sirf fresh user English dekhega
  try { var savedLang = window.localStorage.getItem(LANG_KEY); if (savedLang === "en" || savedLang === "ur") lang = savedLang; } catch (e) {}
  // v121: FULL-APP i18n — v118 ke 11 core labels + poora dictionary.
  // Keys: v118 semantic keys (subtitle, nav_khata, ...) + har UI string ka
  // Roman Urdu text (gettext-style). t(key) fallback = key khud, is liye
  // Urdu mode ke liye en-only entries kaafi hain; ur dict mein sirf v118 keys.
  var I18N = {
    ur: {
      subtitle: "Aapka rozmarra ka hisaab", nav_khata: "Khata", nav_map: "Map", nav_account: "Account",
      friends: "DOST", customers: "CUSTOMERS", lenden: "LEN-DEN",
      diary: "\uD83D\uDCC5 Kharcha Diary", household: "\uD83C\uDFE0 Ghar ka kharcha",
      due: "\u23F0 Due-soon", budget: "\uD83D\uDCB0 Monthly Budget", goal: "\uD83C\uDFAF Bachat Goal",
      gave: "\u2191 Mainey Diye", took: "\u2193 Mainey Liye",
      TIME: "WAQT", DIYE: "DIYE", LIYE: "LIYE", Food: "Khana",
      // v241: English keys ka Roman Urdu — Urdu mode mein English mix na ho
      Delete: "Delete karein", Cancel: "Cancel karein", Save: "Save karein",
      Close: "Band karein", Edit: "Edit karein", Search: "Talash karein",
      Continue: "Jari rakhein", Confirm: "Confirm karein", OK: "Theek hai",
      "Confirm action": "Confirm karein", "Enter details": "Tafseel likhein",
      "Contact name": "Contact ka naam", Unknown: "Naam nahi mila",
      "Largest amounts first": "Sab se bari raqam pehle",
      "Latest first": "Sab se naya pehle",
      "Today's transactions": "Aaj ke len-den",
      "Excel download": "Excel download karein", "Find & join": "Dhoondhein aur join karein", "Verify & request to join": "Verify kar ke join request bhejein",
      On: "On", Off: "Band", Yes: "Haan", No: "Nahi",
      Back: "Wapas", Next: "Agla", Skip: "Chhor dein", Done: "Ho gaya",
      Loading: "Load ho raha hai", "Please wait": "Thori der rukain"
    },
    en: {
      subtitle: "Your daily ledger", nav_khata: "Ledger", nav_map: "Map", nav_account: "Account",
      friends: "FRIENDS", customers: "CUSTOMERS", lenden: "TRANSACTIONS",
      diary: "\uD83D\uDCC5 Expense Diary", household: "\uD83C\uDFE0 Household Expenses",
      due: "\u23F0 Due Soon", budget: "\uD83D\uDCB0 Monthly Budget", goal: "\uD83C\uDFAF Savings Goal",
      gave: "\u2191 I Gave", took: "\u2193 I Took",

  // ---- Header / nav ----
  "Aapka rozmarra ka hisaab": "Your daily ledger",
  "Khata": "Ledger",
  "Account se link karein": "Link with account",
  "Record link ho gaya!": "Records linked!",
  "Phone number add karein": "Add phone number",
  "Number save ho gaya!": "Number saved!",
  "Account": "Account",
  "Login": "Login",
  "Logout": "Logout",
  "Language": "Language",
  "Developed by Asad": "Developed by Asad",
  "Easy Khata": "Easy Khata",
  "Easy Khata — Rozmarra ka Hisaab": "Easy Khata — Daily Ledger",
  "DOST": "FRIENDS",
  "CUSTOMERS": "CUSTOMERS",
  "LEN-DEN": "TRANSACTIONS",
  // ---- Khata view ----
  "Apna len-den asaani se darj karein": "Record your transactions easily",
  "Naya record": "New record",
  "Raqam (Rs)": "Amount (Rs)",
  "Aap ne diye (Rs)": "You paid (Rs)",
  "Aap ne diye": "You paid",
  "Kull khana: ": "Total meal: ",
  "ko aap ko dene hain": "owes you",
  "ko aap ne dene hain": "you owe",
  "Dost ka naam": "Friend's name",
  "Kis ke saath?": "With whom?",
  "Kisam": "Type",
  "Maine dene hain": "I have to give",
  "Maine lene hain": "I have to take",
  "Note": "Note",
  "Tareekh": "Date",
  "Category": "Category",
  "Khana": "Food",
  "Udhaar": "Loan",
  "Kiraya": "Rent",
  "Bijli": "Electricity",
  "Petrol": "Petrol",
  "Shopping": "Shopping",
  "Transport": "Transport",
  "Health": "Health",
  "Education": "Education",
  "Other": "Other",
  "All categories": "All categories",
  "Wapsi ki tareekh": "Return date",
  "Udhaar ho to kab wapas milna hai — yaad-dihani ke liye.": "If it's a loan, when is it due back — for a reminder.",
  "Bill ki photo": "Bill photo",
  "⬇ Save karein": "⬇ Save", // v188
  "Photo save ho gayi — Downloads mein dekhein.": "Photo saved — check your Downloads.", // v188
  "Photo save nahi hui — dobara try karein.": "Photo could not be saved — please try again.", // v188
  "Photo share ho gayi.": "Photo shared.", // v188
  "Share nahi ho raha — Save se download karein.": "Sharing is not available here — use Save to download it.", // v188
  "Nayi photo — abhi save nahi hui": "New photo — not saved yet", // v188
  "Pinch se zoom karein • Double-tap se 2x": "Pinch to zoom • Double-tap for 2x", // v189
  "Online": "Online", // v156: map online status (donon zabanon mein yahi lafz)
  "Offline": "Offline", // v156
  "Ye HEIC photo hai — phone ki settings se JPG chunein ya photo dobara JPG mein save kar ke lagayein.": "This is a HEIC photo — choose JPG in your phone settings or save the photo as JPG and try again.", // v156
  "Ye photo khaali/kaali hai — is mein kuch nazar nahi aa raha. Koi doosri photo chunein.": "This photo looks blank/black — nothing is visible in it. Please choose another photo.", // v156
  "Photo load nahi hui — dobara try karein.": "Photo could not be loaded — please try again.", // v156
  "Dost add karein": "Add friend",
  "Dost save karein": "Save friend",
  "Naya dost": "New friend",
  "Dost chunein (baantne ke liye)": "Choose friends (to split)",
  "Aik khana, kai dost — barabar baant lein": "One meal, many friends — split equally",
  "Split · tafseel dekhein": "Split · view details", // v247
  "Tafseel dekhein": "View details",
  "Khane ki tafseel": "Meal split details",
  "Record ki tafseel": "Record details",
  "Kull raqam": "Total amount",
  "Kull log": "Total people",
  "Doston ki tadaad": "Friends",
  "Hissa": "Share",
  "Balance par asar": "Balance effect",
  "dene hain": "to give",
  "lene hain": "to take",
  "Barabar ✓": "Settled ✓",
  "Aap": "You",
  "Ye purana record hai — us waqt kull raqam aur kis ne kitne diye, ye detail save nahi hoti thi. Upar sirf pakki maloomat hai: dost aur har aik ke balance par asar. Naye split records mein poori detail milegi.": "This is an old record — back then the total amount and who paid how much were not saved. Above is only confirmed information: the friends and each person's balance effect. New split records will show full details.",
  "Apna balance": "My balance",
  "All Records": "All Records",
  "All records — newest first.": "All records — newest first.",
  "Is mahine ka hisaab": "This month's ledger",
  "Is mahine ke Diye / Liye / Records": "This month's Given / Taken / Records",
  "Hisaab barabar": "Settled",
  "Diye / Liye / Net + aakhri record — sirf apne liye ya kisi khaas bande ko": "Given / Taken / Net + last record — just for you or one person",
  "Dost ko remove karein": "Remove friend",
  "Neeche scroll karein — purane len-den dekhne ke liye": "Scroll down — to see older transactions",
  "Neeche scroll karein — purane records dekhne ke liye": "Scroll down — to see older records",
  "Search name, food or amount...": "Search name, food or amount...",
  "Dost dhoondhein…": "Find a friend…",
  // ---- History (v150) ----
  "🕐 History": "🕐 History",
  "History — doston ki list dekhein": "History — see the friends list",
  "History": "History",
  "Doston ki list — kisi dost par tap karein, us ka hisaab dekhein.": "Friends list — tap a friend to see their ledger.",
  // ---- History (v152 correction: doston ki list main page par wapas; History = All Records) ----
  "History — purane records dekhein": "History — see old records",
  "Customer dhoondhein…": "Find a customer…",
  "Name A–Z": "Name A–Z",
  "From": "From",
  "To": "To",
  "Clear filters": "Clear filters",
  "Rs 0": "Rs 0",
  // ---- Person detail ----
  "Mainey Diye": "I Gave",
  "Mainey Liye": "I Took",
  "Settle karein — JazzCash / Easypaisa": "Settle — JazzCash / Easypaisa",
  "Unlink": "Unlink",
  "Credit limit (Rs) — is customer ko kitna udhaar de sakte hain": "Credit limit (Rs) — how much credit this customer can get",
  "Detail / category": "Detail / category",
  // ---- Diary / calendar ----
  "Kharcha Diary": "Expense Diary",
  "Har din ka hisaab — din par tap karein, us din ke records dekhein.": "Daily ledger — tap a day to see that day's records.",
  "Mon": "Mon",
  "Tue": "Tue",
  "Wed": "Wed",
  "Thu": "Thu",
  "Fri": "Fri",
  "Sat": "Sat",
  "Sun": "Sun",
  // ---- Household ----
  "Ghar ka kharcha": "Household Expenses",
  "Is mahine ghar par kitna kharcha hua — category aur member ke hisaab se.": "How much was spent at home this month — by category and member.",
  // ---- Due / budget / goal ----
  "Due-soon": "Due Soon",
  "Aane wale 7 din mein due hone wale udhaar — aur overdue.": "Loans due in the next 7 days — and overdue ones.",
  "Monthly Budget": "Monthly Budget",
  "Mera Personal Hisaab": "My Personal Account",
  "🧾 Personal": "🧾 Personal",
  "Aaj ka kharcha, mahine ki aamdani, budget aur bacha hua — sirf aap ka apna hisaab.": "Today's expense, monthly income, budget and savings — only your own account.",
  "Login ho to ye hisaab database mein save hota hai — sirf aap ka apna, dusra user nahi dekh sakta. Bina login phone par save hota hai.": "When logged in, this account is saved in the database — only yours, no other user can see it. Without login it is saved on the phone.",
  "Database mein save ho gaya ✓": "Saved in database ✓",
  "Phone par save hai — database sync baaki hai": "Saved on phone — database sync pending",
  "Database se sync ho raha hai…": "Syncing with database…",
  "Login karein to ye hisaab database mein save hoga.": "Log in to save this account in the database.",
  "Mahine ka opening aur budget": "Month opening and budget",
  "Mahine ke shuru mein mere paas (Rs)": "I had at month start (Rs)",
  "Is mahine ka budget (Rs)": "This month's budget (Rs)",
  "Kharcha": "Expense", "Aamdani": "Income",
  "Kahan laga (note)": "Where it went (note)",
  "Aaj ka kharcha": "Today's expense",
  "Is mahine aamdani": "Income this month",
  "Is mahine kharcha": "Expense this month",
  "Shuru mein thay": "At month start",
  "Budget baqi": "Budget left",
  "Budget set nahi hai": "No budget set",
  "Dost / Udhaar": "Friends / Loan",
  "Doston ke hisaab se auto add/deduct": "Auto add/deduct from friends ledger",
  "Dost ko diye to personal kharcha, dost se mile to personal aamdani — khud add ho jayega.": "Paid a friend = personal expense, received from a friend = personal income — added automatically.",
  "Doston ke hisaab se auto": "Auto from friends ledger",
  "%1 purana record personal mein auto add ho gaya.": "%1 old record(s) auto-added to your personal account.",
  "%1 galat auto entry personal se hata di gayi.": "%1 incorrect auto entry removed from your personal account.",
  "Safe / bacha hua": "Safe / saved",
  "Kahan kahan laga": "Where it went",
  "Is mahine koi personal entry nahi hai.": "No personal entries this month.",
  "PDF download": "Download PDF", "Excel download": "Download Excel",
  "Jo history mein dikh raha hai wahi download hoga (filter ke sath) — summary poore mahine ka hoga.": "What you see in history is what downloads (with filters) — the summary is for the full month.",
  "Mera Personal Hisaab": "My Personal Account",
  "Mahine ka budget": "Monthly budget",
  "Entries (filter ke sath)": "Entries (with filters)",
  "Koi entry nahi hai.": "No entries.",
  "Personal report download ho gaya.": "Personal report downloaded.",
  "Entry": "Entry",
  "e.g. Ghar ka rashan": "e.g. Groceries for home",
  "⚠️ Budget ka 80% kharch ho gaya — hoshiyar rahein.": "⚠️ 80% of the budget is spent — be careful.",
  "Entry save ho gayi: ": "Entry saved: ",
  "Entry delete ho gayi.": "Entry deleted.",
  "Entry delete ho gayi!": "Entry deleted!",
  "Record delete ho gaya!": "Record deleted!",
  "Ye record pehle se maujood hai": "This record already exists",
  "Duplicate record delete ho gaya!": "Duplicate record deleted!",
  "%1 duplicate record delete ho gaye.": "%1 duplicate records deleted.",
  "Kya aap phir bhi save karna chahte hain?": "Do you still want to save it?",
  "Phir bhi save karein": "Save anyway",
  "Entry delete karein?": "Delete this entry?",
  "Pakka delete karein? Ye wapis nahi ayega.": "Delete for sure? This cannot be undone.",
  "Haan, pakka delete karein": "Yes, delete for sure",
  "Wapis lao": "Undo",
  "Wapas": "Go back",
  "Entry wapis aa gayi.": "Entry restored.",
  "%1 delete hua record personal mein wapis aa gaya.": "%1 deleted record restored to your personal account.",
  "Mahine ka opening aur budget save ho gaya.": "Month opening and budget saved.",
  "Opening / budget 0 ya zyada likhein.": "Enter opening / budget as 0 or more.",
  "Raqam 0 se zyada likhein.": "Enter an amount greater than 0.",
  "Raqam zyada se zyada Rs 10,000,000 ho sakti hai.": "Amount can be at most Rs 10,000,000.",
  "Sahi tareekh likhein.": "Enter a correct date.",
  "Save nahi ho saka — phone storage full ho sakti hai.": "Could not save — phone storage may be full.",
  "PDF nahi ban saka — dobara try karein.": "Could not make the PDF — please try again.",
  "PDF tayyar nahi ho saki. Internet check karke dobara try karein.": "PDF could not be prepared. Check your internet and try again.",
  "Excel nahi ban saka — dobara try karein.": "Could not make the Excel file — please try again.",
  "Pichhla mahina": "Previous month", "Agla mahina": "Next month",
  "Entry add karein": "Add entry",
  "Entry edit karein": "Edit entry",
  "Tabdeeli save karein": "Save changes",
  "Entry update ho gayi: ": "Entry updated: ",
  "Entry update ho gayi!": "Entry updated!",
  "Edit cancel ho gaya.": "Edit cancelled.",
  "Edit kiya gaya": "Edited",
  "Auto · edit kiya gaya": "Auto · edited",
  "Ye entry doston ke hisaab se auto aayi thi — edit sirf personal hisaab mein hoga, doston ka hisaab nahi badlega.": "This entry came automatically from the friends ledger — editing changes only your personal account, not the friends ledger.",
  "Ye entry mil nahi rahi — shayad delete ho gayi hai.": "This entry was not found — it may have been deleted.",
  "Salary": "Salary", "Business": "Business", "Udhaar wapas": "Loan returned", "Mobile": "Mobile", "Ghar": "Home",
  "Is mahine kitna kharch kar sakte hain — 80% par alert milega.": "How much you can spend this month — alert at 80%.",
  "Bachat Goal": "Savings Goal",
  "Kuch khaas ke liye bachat karein — target set karein aur progress dekhein.": "Save for something special — set a target and track progress.",
  "Goal Save": "Save Goal",
  "Yaad Dehani": "Reminder",
  // ---- Account menu ----
  "Backup": "Backup",
  "Backup, restore aur transfer — apna hisaab mehfooz rakhein.": "Backup, restore and transfer — keep your ledger safe.",
  "Backup — CSV download karein": "Backup — download CSV",
  "JSON Backup — poora hisaab download karein": "JSON Backup — download full ledger",
  "JSON Restore — backup se wapas layein": "JSON Restore — restore from backup",
  "PIN Lock set karein": "Set PIN Lock",
  "Abhi lock karein": "Lock now",
  "PIN bhool gaye?": "Forgot PIN?",
  "Apna 4-digit PIN likhein.": "Enter your 4-digit PIN.",
  "Recurring records": "Recurring records",
  "Recurring": "Recurring",
  "Har mahina ya har hafta khud record ban jayega — dobara likhne ki zaroorat nahi.": "A record is created every month or week automatically — no need to write it again.",
  "Har mahina": "Every month",
  "Har hafta": "Every week",
  "Kab repeat ho?": "When to repeat?",
  "Kis din?": "Which day?",
  "Agli tareekh par record khud ban jayega": "A record will be created automatically on the next date",
  "Har dafa repeat karein": "Repeat every time",
  "Monthly report": "Monthly report",
  "Pichhle mahine ka hisaab — PDF mein, aik dafa mein.": "Last month's ledger — as a PDF, in one go.",
  "PDF Report download karein": "Download PDF Report",
  "Excel Report download karein": "Download Excel Report",
  "Download PDF Report": "Download PDF Report",
  "Download karein": "Download",
  "Excel": "Excel",
  "PDF Report": "PDF Report",
  "Share Easy Khata": "Share Easy Khata",
  "Rate Easy Khata": "Rate Easy Khata",
  "Easy Khata ko rate karein": "Rate Easy Khata",
  "App kaisi lagi? Sitare chun kar batayein — aap ki rai se app behtar hoti hai.": "How's the app? Pick stars to tell us — your feedback makes the app better.",
  "Rate karein": "Rate",
  "WhatsApp helpline": "WhatsApp helpline",
  "WhatsApp": "WhatsApp",
  "Privacy": "Privacy",
  "Privacy Policy — Easy Khata": "Privacy Policy — Easy Khata",
  "Full Privacy Policy parhein": "Read the Full Privacy Policy",
  "Aap ka hisaab, aap ka data.": "Your ledger, your data.",
  "Aap ke personal contacts private rehte hain. Group mein add kiye gaye transactions us group ke authorized members dekh sakte hain. Bina login ke hisaab sirf isi device par save hota hai; account ke sath aap apna hisaab doosre devices par bhi dekh sakte hain.": "Your personal contacts stay private. Transactions added in a group can be seen by that group's authorized members. Without login, your ledger is saved only on this device; with an account, you can see your ledger on other devices too.",
  "Kya save hota hai:": "What is saved:",
  "aap ka naam, phone number, contacts, transactions, profile photo aur notifications ki settings.": "your name, phone number, contacts, transactions, profile photo and notification settings.",
  "Kya share nahi hota:": "What is never shared:",
  "aap ka data kabhi kisi teesri party ko nahi becha jata aur na hi ads ke liye use hota hai. Doston ko sirf wahi dikhta hai jo aap khud share karein (WhatsApp/Share message) — poora hisaab nahi.": "your data is never sold to any third party and never used for ads. Friends only see what you share yourself (WhatsApp/Share message) — not the full ledger.",
  "Profile:": "Profile:",
  "aap ki profile ki maloomat group ke members ko dikh sakti hai. Aap apni profile details khud update kar sakte hain.": "your profile information may be visible to group members. You can update your profile details yourself.",
  "Account band karna:": "Closing your account:",
  "account band karwane ke liye WhatsApp helpline se rabta karein.": "to close your account, contact the WhatsApp helpline.",
  "Hidden records": "Hidden records",
  "Hidden records — Restore": "Hidden records — Restore",
  "Yahan se record apni history mein restore karein.": "Restore a record to your history from here.",
  "Guest hisaab transfer karein": "Transfer guest ledger",
  "Notifications On karein": "Turn Notifications On",
  "Service worker ready nahi hua — app band kar ke dobara kholein.": "Service worker is not ready — close and reopen the app.",
  "Admin Panel": "Admin Panel",
  "Admin": "Admin",
  "Admin Dashboard": "Admin Dashboard",
  // ---- Guest box ----
  "Guest mode — bina login ke": "Guest mode — without login",
  "Ye hisaab sirf is phone/browser par save hai — account banane par cloud par save hoga.": "This ledger is saved only on this phone/browser — it will be saved to the cloud when you create an account.",
  "hisaab sirf is phone/browser par save hota hai — koi account nahi chahiye.": "ledger is saved only on this phone/browser — no account needed.",
  "Apna naam": "Your name",
  "Aap ka naam": "Your name",
  "Naam save karein": "Save name",
  "Account Banayein": "Create Account",
  "Account banane ke baad aap se poocha jayega ke guest hisaab cloud mein save karna hai ya nahi.": "After creating an account, you'll be asked whether to save the guest ledger to the cloud.",
  "Guest mode se bahar niklein": "Exit guest mode",
  "Bina Login Ke Istemal Karein": "Use Without Login",
  "Bina login ke:": "Without login:",
  "Doston aur family ke saath kharchon ka hisaab — asaan tareeqe se": "Track expenses with friends and family — the easy way",
  "Doston ke saath khane ka hisaab": "Food ledger with friends",
  "aap ka naam hisaab mein aa jata hai, dost shared kharchon ke liye chun sakte hain; phone WhatsApp reminder ke liye hai — baad mein bhi add ho sakta hai.": "your name appears in the ledger, friends can pick you for shared expenses; phone is for WhatsApp reminders — it can be added later too.",
  // ---- Profile edit / password ----
  "Profile edit karein": "Edit profile",
  "Mera naam": "My name",
  "Mera WhatsApp number": "My WhatsApp number",
  "Username (optional — dosray aap ko is se pehchanenge)": "Username (optional — others will recognise you by this)",
  "Email (badla nahi ja sakta)": "Email (cannot be changed)",
  "Email": "Email",
  "Email address": "Email address",
  "Full name": "Full name",
  "Phone / WhatsApp number": "Phone / WhatsApp number",
  "WhatsApp number": "WhatsApp number",
  "Profile save karein": "Save profile",
  "Photo badlein": "Change photo",
  "Photo hatayein": "Remove photo",
  "Photo 512px tak chhoti kar ke save hogi.": "Photo will be shrunk to 512px and saved.",
  "Photo chunein — phir zoom aur crop karke save karein. Final pic 512px hogi.": "Pick a photo — then zoom and crop it before saving. The final picture will be 512px.",
  "Photo adjust karein": "Adjust photo",
  "Photo ko ghaseetein, zoom karein — gol dairay ke andar wala hissa profile pic banega.": "Drag the photo and zoom — the part inside the circle becomes your profile picture.",
  "Crop save karein": "Save crop",
  "Crop tayyar hai — ab 'Profile save karein' dabayein.": "Crop is ready — now tap 'Save profile'.",
  "Zoom in": "Zoom in",
  "Zoom out": "Zoom out",
  "Zoom": "Zoom",
  "Password badlein": "Change password",
  "Change password": "Change password",
  "Naya password": "New password",
  "Naya password dobara": "New password again",
  "Naya password likhein.": "Write the new password.",
  "Password save karein": "Save password",
  "Save password": "Save password",
  "Password": "Password",
  "Password bhool gaye?": "Forgot password?",
  "Reset link bhejein": "Send reset link",
  "Leave blank to keep current": "Leave blank to keep current",
  "Save karein": "Save",
  "Save": "Save",
  // ---- v180: save popup + sound, multi-payer split, auto reminders ----
  "Save ki awaz": "Save sound",
  "Auto yaad-dihani": "Auto reminders",
  "Record save ho gaya!": "Record saved!",
  "Record update ho gaya!": "Record updated!",
  "Hisaab barabar ho gaya!": "Settled!",
  "Theek hai": "OK",
  "Agla": "Next", // v194: yaad-dihani popup mein agle shakhs par jane ka button
  "%1 ko %2 diye": "%2 given to %1",
  "%1 se %2 liye": "%2 taken from %1",
  "%1 doston mein %2 baant diye": "%2 split among %1 friends",
  "%1 se hisaab barabar — %2": "Settled with %1 — %2",
  "Sab ne apna hissa de diya — koi udhaar nahi bana.": "Everyone paid their share — no balance left.",
  "Doston ne diye: ": "Friends paid: ",
  "Aap ne diye: ": "You paid: ",
  "Udhaar ki yaad-dihani": "Balance reminders",
  "Ye hisaab abhi baaqi hai.": "These balances are still outstanding.",
  "Diye (Rs)": "Paid (Rs)",
  "Diye": "Paid",
  "Cancel karein": "Cancel",
  "Cancel": "Cancel",
  "Band karein": "Close",
  "Continue": "Continue",
  "Back": "Back",
  "Wapas": "Back",
  "Add": "Add",
  "Edit": "Edit",
  "Description": "Description",
  "Short description (optional)": "Short description (optional)",
  "(optional)": "(optional)",
  "Optional": "Optional",
  // ---- Auth ----
  "Login karein": "Login",
  "Login par wapas": "Back to login",
  "Create account": "Create account",
  "Naya Account": "New Account",
  "Account banane par:": "When you create an account:",
  "Account banne ke baad aap apna group bana sakte hain aur us ke owner honge.": "After creating an account, you can make your own group and be its owner.",
  "Barah-e-karam kuch dair baad dobara koshish karein ya support se rabta karein.": "Please try again after a while or contact support.",
  // ---- Share sheet ----
  "Kya share karein?": "What to share?",
  "Jo share karna hai woh chunein — preview neeche dikhe ga, aur sirf wohi jayega jo aap chunein ge.": "Choose what to share — the preview below shows it, and only what you choose will be sent.",
  "Sirf app link": "App link only",
  "Safe — sirf Easy Khata ka link, koi raqam nahi": "Safe — only the Easy Khata link, no amounts",
  "Apna balance share karein": "Share my balance",
  "Share": "Share",
  "Share karein": "Share",
  "Barcode — camera se scan kar ke app kholein": "Barcode — scan with camera to open the app",
  "Preview — yehi jayega": "Preview — this is what will be sent",
  "Copy invite link": "Copy invite link",
  // ---- Group ----
  "Group": "Group",
  "Group dhoondhein": "Find group",
  "Find Group": "Find Group",
  "Find & join": "Find & join",
  "Join a group": "Join a group",
  "Create Group": "Create Group",
  "Create group": "Create group",
  "Nayi Group": "New Group",
  "Group name": "Group name",
  "Group username": "Group username",
  "Group password": "Group password",
  "New group password": "New group password",
  "Apni company, office ya group ke liye private group banayein. Aik unique username aur mazboot password rakhein.": "Make a private group for your company, office or group. Pick a unique username and a strong password.",
  "Apna group dhoondhein ya account banane ke baad naya group banayein.": "Find your group, or make a new one after creating an account.",
  "Apna group dhoondhein. Join karne ke liye us ka username aur password darj karein. Owner ki approval ke baad aap shamil ho jayenge.": "Find your group. To join, enter its username and password. After the owner's approval, you'll be added.",
  "Group list load karne ke liye search karein.": "Search to load the group list.",
  "Groups load ho rahe hain…": "Groups are loading…",
  "Explore groups": "Explore groups",
  "All groups": "All groups",
  "All group members": "All group members",
  "Group management": "Group management",
  "GROUP MANAGEMENT": "GROUP MANAGEMENT",
  "EASY KHATA GROUPS": "EASY KHATA GROUPS",
  "Manage Members": "Manage Members",
  "Members": "Members",
  "Members & requests": "Members & requests",
  "Pending join requests": "Pending join requests",
  "Verify & request to join": "Verify & request to join",
  "Join link ya email invite share karein — naya member password verify karke join karega.": "Share a join link or email invite — a new member joins after verifying the password.",
  "Power House group ko doosre members ke liye dhoondhna asaan banane ke liye password set karein.": "Set a password to make it easy for other members to find the Power House group.",
  "Show in public group directory": "Show in public group directory",
  "Edit group": "Edit group",
  "Save group changes": "Save group changes",
  "Invite Member": "Invite Member",
  "Invite by email": "Invite by email",
  "Copy group join link": "Copy group join link",
  "Jab koi aap ke saath record save kare, to yahan message aayega.": "When someone saves a record with you, a message will appear here.",
  "Jo abhi Easy Khata par nahi hain": "Who are not on Easy Khata yet",
  "Contacts se chunein": "Choose from contacts",
  "Number dene se baad mein unka account banne par dost automatically link ho sakta hai.": "Giving a number means the friend can be linked automatically later when their account is created.",
  "Is user ka hisaab": "This user's ledger",
  "Is user ke liye aik record banayein — opening balance ya correction. Record aap aur is user ke beech hoga, aur unhein notification bhi milegi.": "Make a record for this user — opening balance or correction. The record will be between you and this user, and they'll get a notification too.",
  "Raqam set karein": "Set amount",
  "Raqam set karein (admin)": "Set amount (admin)",
  "User ko dene hain": "User has to give",
  "User se lene hain": "User has to take",
  "Temporary password": "Temporary password",
  "User ID": "User ID",
  "Deactivate user": "Deactivate user",
  "Block": "Block",
  "Active": "Active",
  "Active only": "Active only",
  "Blocked only": "Blocked only",
  "Suspended": "Suspended",
  "All users": "All users",
  "All roles": "All roles",
  "All statuses": "All statuses",
  "All": "All",
  "All business groups · edit, suspend, restore and safe delete": "All business groups · edit, suspend, restore and safe delete",
  "EASY KHATA · CONTROL CENTER": "EASY KHATA · CONTROL CENTER",
  "PLATFORM ADMIN": "PLATFORM ADMIN",
  "Users aur account controls": "Users and account controls",
  "Users, ledger activity aur platform health — sab aik jagah.": "Users, ledger activity and platform health — all in one place.",
  "User management": "User management",
  "Manage roles, access and group ownership. Ledger history remains intact.": "Manage roles, access and group ownership. Ledger history remains intact.",
  "LIVE DATA": "LIVE DATA",
  "Analytics haal hi mein load kiye gaye 500 transactions par mabni hain.": "Analytics are based on the 500 recently loaded transactions.",
  "Last 14 days · loaded ledger records": "Last 14 days · loaded ledger records",
  "Last 6 months · total recorded amount": "Last 6 months · total recorded amount",
  "Latest transactions available in this session": "Latest transactions available in this session",
  "Transaction activity": "Transaction activity",
  "Monthly volume": "Monthly volume",
  "Most active users": "Most active users",
  "Most records": "Most records",
  "Ranked by user record count": "Ranked by user record count",
  "Recent ledger activity": "Recent ledger activity",
  "Newest joined": "Newest joined",
  "Joined": "Joined",
  "Naye (0)": "New (0)",
  "Parhe hue (0)": "Read (0)",
  "Sab (0)": "All (0)",
  "Sab parha hua karein": "Mark all as read",
  "Updating…": "Updating…",
  "Offline": "Offline",
  "Refresh": "Refresh",
  "Refresh data": "Refresh data",
  "Fori updates": "Instant updates",
  "WhatsApp reminders": "WhatsApp reminders",
  "Dukaan mode: Off": "Shop mode: Off",
  "Dukaan mode: dukaan ke customers ke liye": "Shop mode: for shop customers",
  "Accountant": "Accountant",
  "Owner": "Owner",
  "Staff": "Staff",
  "Viewer": "Viewer",
  "Add user": "Add user",
  // ---- Placeholders (inputs) ----
  "Apni rai likhein (optional)": "Write your feedback (optional)",
  "At least 10 characters": "At least 10 characters",
  "At least 8 characters": "At least 8 characters",
  "Bachat add karein (Rs)": "Add savings (Rs)",
  "Group name ya @username": "Group name or @username",
  "Dobara likhein": "Write again",
  "Exact username": "Exact username",
  "Example: 0300 1234567": "Example: 0300 1234567",
  "Example: 500": "Example: 500",
  "Example: Ali Khan": "Example: Ali Khan",
  "Example: Asad": "Example: Asad",
  "Example: Asad Amanat Ali": "Example: Asad Amanat Ali",
  "Example: Opening balance": "Example: Opening balance",
  "Example: Power House": "Example: Power House",
  "Example: asad_ali": "Example: asad_ali",
  "Goal ka naam (e.g. Bike)": "Goal name (e.g. Bike)",
  "Kam se kam 8 harf": "At least 8 characters",
  "Khana, Cash, Other ya kuch bhi likhein": "Write Food, Cash, Other or anything",
  "Member email address": "Member email address",
  "Member search karein…": "Search members…",
  "Misal: Yaseen": "Example: Yaseen",
  "Search group name or username": "Search group name or username",
  "Search group name or username…": "Search group name or username…",
  "Search member, email or group…": "Search member, email or group…",
  "Search name, email or phone…": "Search name, email or phone…",
  "Target (Rs)": "Target (Rs)",
  "What is this group for?": "What is this group for?",
  "ali@example.com": "ali@example.com",
  "e.g. 20000": "e.g. 20000",
  "e.g. 5000": "e.g. 5000",
  "example: powerhouse": "example: powerhouse",
  "you@email.com": "you@email.com",
  // ---- Titles / aria-labels ----
  "Agla mahina": "Next month",
  "Pichhla mahina": "Previous month",
  "Balance chhupayein": "Hide balance",
  "Balance chhupayein / dikhayein": "Hide / show balance",
  "Category filter": "Category filter",
  "From (date)": "From (date)",
  "To (date)": "To (date)",
  "Language badlein": "Change language",
  "Login / Sign up": "Login / Sign up",
  "New record": "New record",
  "Notifications": "Notifications",
  "Show password": "Show password",
  "Theme badlein": "Change theme",
  "Close": "Close",
  "1 star": "1 star",
  "2 stars": "2 stars",
  "3 stars": "3 stars",
  "4 stars": "4 stars",
  "5 stars": "5 stars",
  "Group options": "Group options",
  "Daily transaction activity chart": "Daily transaction activity chart",
  "Easy Khata app link QR code": "Easy Khata app link QR code",
  "Filter members by group": "Filter members by group",
  "Filter members by role": "Filter members by role",
  "Filter users": "Filter users",
  "Hisaab ya group select karein": "Select a ledger or group",
  "Invite role": "Invite role",
  "Loading": "Loading",
  "Monthly transaction volume chart": "Monthly transaction volume chart",
  "Notifications filter": "Notifications filter",
  "Rating": "Rating",
  "Search groups": "Search groups",
  "Search group members": "Search group members",
  "Search members": "Search members",
  "Search public groups": "Search public groups",
  "Search users": "Search users",
  "Share options": "Share options",
  // ---- Misc UI ----
  "Easy Khata abhi tayyar nahi": "Easy Khata is not ready yet",
  "Easy Khata locked hai": "Easy Khata is locked",
  "Unlock": "Unlock",
  "Confirm action": "Confirm action",
  "ya": "or",
  "Poora hisaab": "Full ledger",
  "@powerhouse": "@powerhouse",
  // ---- JS dynamic strings (main render paths + messages) ----
  "Aaj due": "Due today",
  "din baaki": "days left",
  "din overdue": "days overdue",
  "Baqi": "Remaining",
  "Kharch": "Spent",
  "Budget": "Budget",
  "Goal poora ho gaya — mubarak ho!": "Goal complete — congratulations!",
  "Budget se zyada kharch ho gaya!": "You spent more than the budget!",
  "80% budget istemal ho gaya — kharch par nazar rakhein.": "80% of the budget is used — watch your spending.",
  "Limit se zyada": "Over the limit",
  "Ye card kisi se link nahi hai": "This card is not linked to anyone",
  "Record save ho gaya": "Record saved",
  "Dost save ho gaya": "Friend saved",
  "Naam save ho gaya": "Name saved",
  "Profile save ho gayi": "Profile saved",
  "Password badal gaya": "Password changed",
  "PIN set ho gaya": "PIN set",
  "PIN band ho gaya": "PIN turned off",
  "Backup download ho gaya": "Backup downloaded",
  "Report download ho rahi hai…": "Report is downloading…",
  "Internet nahi hai — offline mode": "No internet — offline mode",
  "Dobara koshish karein": "Try again",
  "Kuch ghalat ho gaya": "Something went wrong",
  "Raqam likhein": "Enter an amount",
  "Dost chunein": "Choose a friend",
  "Aaj": "Today",
  "Kal": "Yesterday",
  "Diye": "Given",
  "Liye": "Taken",
  "Net": "Net",
  "Total": "Total",
  "Records": "Records",
  "Search": "Search",
  "No records": "No records",
  "Koi record nahi": "No records",
  "Koi dost nahi": "No friends",
  "Loading…": "Loading…",
  "Naam": "Name",
  "Naam aur number add karein": "Add name and number",
  "QUICK ENTRY": "QUICK ENTRY",
  "Record banayein": "Create record",
  "TOTAL BALANCE": "TOTAL BALANCE",
  "Sort users": "Sort users",
  "“Har dafa repeat karein” tick karein": "Tick “Repeat every time”",
  "← Account": "← Account",
  "← Wapas": "← Back",
  "↑ Mainey Diye": "↑ I Gave",
  "↓ Export users": "↓ Export users",
  "↓ Mainey Liye": "↓ I Took",
  "↓ Neeche scroll karein — purane len-den dekhne ke liye": "↓ Scroll down — to see older transactions",
  "↓ Neeche scroll karein — purane records dekhne ke liye": "↓ Scroll down — to see older records",
  "↗ Share karein": "↗ Share",
  "↻ Refresh data": "↻ Refresh data",
  "⏰ Due-soon": "⏰ Due Soon",
  "☁️ Account Banayein": "☁️ Create Account",
  "⚡ Fori updates": "⚡ Instant updates",
  "✉️ Invite Member": "✉️ Invite Member",
  "✉️ Invite by email": "✉️ Invite by email",
  "＋ Add user": "＋ Add user",
  "＋ Create group": "＋ Create group",
  "＋ Naya Group": "＋ New Group",
  "🌐 EN": "🌐 EN",
  "🎯 Bachat Goal": "🎯 Savings Goal",
  "🏠 Ghar ka kharcha": "🏠 Household Expenses",
  "🏪 Dukaan mode: Off": "🏪 Shop mode: Off",
  "🏪 Dukaan mode: On": "🏪 Shop mode: On",
  "👁 Preview — yehi jayega": "👁 Preview — this is what will be sent",
  "👤 Guest": "👤 Guest",
  "👥 Manage Members": "👥 Manage Members",
  "💬 WhatsApp reminders": "💬 WhatsApp reminders",
  "💰 Monthly Budget": "💰 Monthly Budget",
  "💸 Settle karein — JazzCash / Easypaisa": "💸 Settle — JazzCash / Easypaisa",
  "📄 Download PDF Report": "📄 Download PDF Report",
  "📄 Download karein": "📄 Download",
  "📄 PDF Report": "📄 PDF Report",
  "📅 Kharcha Diary": "📅 Expense Diary",
  "📅 Diary": "📅 Diary",
  "📷 Bill photo chunein": "📷 Choose bill photo",
  "Poori photo dekhne ke liye photo par tap karein": "Tap the photo to view it in full",
  "🏠 Ghar": "🏠 Home",
  "⏰ Due": "⏰ Due",
  "💰 Budget": "💰 Budget",
  "🎯 Goal": "🎯 Goal",
  "Ghar ka kharcha dekhein": "View household expenses",
  "Due-soon udhaar dekhein": "View due loans",
  "Monthly Budget dekhein": "View monthly budget",
  "Bachat Goal dekhein": "View savings goal",
  "Diary — calendar kholein": "Open the diary calendar",
  "📊 Excel": "📊 Excel",
  "📒 Poora hisaab": "📒 Full ledger",
  "📤 Apna balance share karein": "📤 Share my balance",
  "📷 Barcode — camera se scan kar ke app kholein": "📷 Barcode — scan with camera to open the app",
  "📷 Photo badlein": "📷 Change photo",
  "🔁 Har dafa repeat karein": "🔁 Repeat every time",
  "🔁 Recurring records": "🔁 Recurring records",
  "🔍 Find Group": "🔍 Find Group",
  "🔑 Login": "🔑 Login",
  "🔑 Password badlein": "🔑 Change password",
  "🔒 Group Password": "🔒 Group Password",
  "🔗 Copy group join link": "🔗 Copy group join link",
  "🟡 Easypaisa": "🟡 Easypaisa",
  "🟢 JazzCash": "🟢 JazzCash",
  // ---- v130: detail page + JazzCash/Easypaisa settle ----
  "Pehla len-den": "First transaction",
  "Abhi koi len-den nahi": "No transactions yet",
  "Koi balance nahi": "No balance",
  "Abhi koi len-den nahi — neeche se pehla record add karein.": "No transactions yet — add the first record below.",
  "lene hain": "to take",
  "dene hain": "to give",
  "settled": "settled",
  "Settled": "Settled",
  "Locked": "Locked",
  "TIME": "TIME",
  "DIYE": "GAVE",
  "LIYE": "TOOK",
  "Food": "Food",
  "Hisaab barabar karein?": "Settle the balance?",
  "Confirm karein": "Confirm",
  "Hisaab barabar ho gaya!": "Balance settled!",
  "Hisaab barabar ho gaya": "Balance settled",
  "Hisaab barabar nahi ho saka": "Could not settle the balance",
  "dobara try karein.": "Please try again.",
  "mujhe denge": "will give me",
  "main dunga": "I will give",
  "Settlement record ban jayega.": "A settlement record will be created.",
  "Hisaab barabar hai — kuch dene/lene nahi.": "Balance is settled — nothing to give or take.",
  "Yaad dilayein": "Send a reminder",
  "Notification bhej di gayi": "Notification sent",
  "Pehle se aik yaad-dihani bheji hui hai": "A reminder was already sent",
  "Notification nahi ja saki — dobara try karein": "Notification could not be sent — please try again",
  "Band karne ke liye dobara dabayein": "Press back again to exit", // v213: home par double-back exit toast
  "Login karein — guest mode mein notification nahi bhej sakte.": "Please log in — notifications can't be sent in guest mode.",
  "Is dost ka Easy Khata account link nahi hai — notification nahi ja sakti. Unhein app ka link bhej dein taake woh join karein.": "This friend's Easy Khata account isn't linked — the notification can't be sent. Send them the app link so they can join.",
  "Hisaab barabar hai — yaad dilane ke liye koi baaqi rakam nahi.": "The balance is settled — nothing left to remind about.",
  "Is dost ka number nahi hai — pehle number add karein.": "This friend's number is missing — add the number first.",
  "JazzCash ya Easypaisa se settle karein.": "Settle with JazzCash or Easypaisa.",
  "Payment ho gaya?": "Payment done?",
  "Kitni raqam bheji? (Rs)": "How much did you send? (Rs)",
  "Raqam ghalat hai — 0 se zyada aur balance se zyada nahi honi chahiye.": "Invalid amount — it must be more than 0 and not more than the balance.",
  "Ye juzvi payment hai.": "This is a partial payment.",
  "Baaki": "Remaining",
  "Sirf tab Confirm karein jab payment kamyab hua ho — warna record nahi banega.": "Only confirm if the payment succeeded — otherwise no record will be saved.",
  "khul raha hai — copy nahi ho saka, amount aur number khud likh dein:": "is opening — could not copy, please type the amount and number yourself:",
  "✅ Ho gaya — record save karein": "✅ Done — save record",
  "Ye poora balance settle karega. Sirf tab Confirm karein jab payment kamyab hua ho — warna record nahi banega.": "This will settle the full balance. Only confirm if the payment succeeded — otherwise no record will be saved.",
  "khul raha hai — amount aur number copy ho gaye. App mein paste kar dein (agar app na khule to khud khol kar paste karein).": "is opening — amount and number copied. Paste them in the app (if the app does not open, open it yourself and paste).",
  "liye": "received",
  "diye": "given",
  "Server se rabta nahi ho saka": "Could not reach the server",
  "Hisaab phone mein save ho gaya; thodi der mein khud update ho jayega.": "Saved on your phone; it will update by itself shortly.",
  "Hisaab save ho gaya. Internet aate hi update ho jayega.": "Saved. It will update once the internet is back.",
  "Due: ": "Due: ",
  "Manual": "Manual",
  "Abhi koi dost nahi — neeche se pehla dost add karein.": "No friends yet — add your first friend below.",
  "Abhi koi dost nahi — dost account banayenge to yahan nazar aayenge.": "No friends yet — friends will appear here when they create an account.",
  "Abhi koi dost ya record nahi.": "No friends or records yet.",
  "Abhi koi record nahi.": "No records yet.",
  "Abhi koi record nahi — upar se pehla record add karein.": "No records yet — add your first record above.",
  "Is mahine abhi koi kharcha nahi.": "No expenses this month yet.",
  "Koi due udhaar nahi — agle 7 din mein kuch due nahi hai.": "No loans due — nothing is due in the next 7 days.",
  "Koi bachat goal set nahi hai — upar naam aur target likh kar Goal Save karein.": "No savings goal set yet — enter a name and target above, then save the goal.",
  "Is mahine kul kharcha": "Total spent this month",
  "Abhi koi dost nahi.": "No friends yet.",
  "⚠️ Budget se zyada kharch ho gaya!": "⚠️ You spent more than the budget!",
  "🎉 Goal poora ho gaya — mubarak ho!": "🎉 Goal complete — congratulations!",
  "Record badlein": "Edit record",
  "Pehle dost chunein, phir raqam likhein.": "Choose friends first, then enter the amount.",
  "Bina login ke — personal hisaab": "Without login — personal ledger",
  "Notifications: Is browser mein nahi": "Notifications: Not in this browser",
  "Notifications: Android app mein available": "Notifications: Available in the Android app",
  "Notifications: On ✓": "Notifications: On ✓",
  "Notifications: Blocked — browser settings se on karein": "Notifications: Blocked — turn on from browser settings",
  "Bohot koshishen — thodi der ruk kar dobara try karein.": "Too many attempts — wait a bit and try again.",
  "4-digit PIN likhein.": "Enter a 4-digit PIN.",
  "Ghalat PIN hai": "Wrong PIN",
  "Download ho gaya": "Downloaded",
  "Aaj tak": "So far",
  "Aap ki PDF report download ho gayi (": "Your PDF report downloaded (",
  "Aap ko mile": "You receive",
  "Aap ne diye": "You gave",
  "Offline · ": "Offline · ",
  "Sync pending": "Sync pending",
  "changes baqi": "changes left",
  "changes baqi hain": "changes left",
  "Dark mode": "Dark mode",
  "5 dafa ghalat PIN — ": "Wrong PIN 5 times — ",
  " second ruk kar dobara try karein.": " — wait seconds and try again.",
  "Ghalat PIN hai (": "Wrong PIN (",
  "Mahine ki ": "Day ",
  " tareekh": "",
  "Pehla repeat: ": "First repeat: ",
  " — us ke baad ": " — after that ",
  "har hafta usi din": "same day every week",
  "har mahine ki ": "of every month",
  "Har aik ka hissa: ": "Each person's share: ",
  "dost": "friend",
  "aap": "you",
  "kull": "total",
  "aap ka hissa": "your share",
  "PIN Lock — change / band karein": "PIN Lock — change / turn off",
  "records": "records",
  // ---- Map view (v140 + v141) ----
  "Map par location": "Location on map",
  "Map — Naqsha": "Map",
  "Map par sirf woh dost dikhte hain jinhon ne apni location share karne ki ijazat di hai. Location sirf tab update hoti hai jab app khuli ho — app band ho to location update nahi hoti.": "Only friends who allowed sharing their location appear on the map. Location updates only while the app is open — it does not update when the app is closed.",
  "Location update karein": "Update location",
  "Map ke tiles ke liye internet chahiye — slow ya offline par tiles nahi dikh sakte, lekin pins aur zoom buttons dikhte rahenge.": "The map tiles need internet — on slow or offline connections tiles may not load, but pins and zoom buttons stay visible.",
  "Map load ho raha hai…": "Loading map…",
  "Abhi koi dost location share nahi kar raha": "No friend is sharing their location yet",
  "Account se apni location share karein — aap ka pin map par dikhega.": "Share your location from Account — your pin will appear on the map.",
  "Apni location share karein": "Share my location",
  "Map ke tiles nahi load ho rahe — internet slow hai.": "Map tiles are not loading — internet is slow.",
  "Dobara try karein": "Try again",
  "Map ke baare mein": "About the map",
  // ---- Map view v142 (tiles fallback + progress + locate + count i18n) ----
  "1 dost location share kar raha hai.": "1 friend is sharing their location.",
  "dost location share kar rahe hain.": "friends are sharing their location.",
  "Abhi koi dost location share nahi kar raha — Account se apni location on karein to aap ka pin dikhega.": "No friend is sharing their location yet — turn on your location from Account and your pin will appear.",
  "Map ka table abhi nahi bana — admin ko SQL run karna hai, phir pins dikhenge.": "The map table isn't created yet — the admin needs to run the SQL, then pins will appear.",
  "Locations load nahi hui — internet check kar ke dobara try karein.": "Locations didn't load — check your internet and try again.",
  "Map load nahi hua — internet check kar ke dobara try karein.": "Map didn't load — check your internet and try again.",
  "Map load nahi hua — dobara try karein.": "Map didn't load — try again.",
  "Band": "Off",
  "Location update ho rahi hai…": "Updating location…",
  "Location save nahi hui — internet check kar ke dobara try karein.": "Location didn't save — check your internet and try again.",
  "Location li ja rahi hai — phone par Allow dabayein…": "Getting your location — tap Allow on your phone…",
  "Location share on ho gaya — map par aap ka pin dikhega jab app khuli ho.": "Location sharing is on — your pin will appear on the map while the app is open.",
  "Location ki ijazat nahi mili — phone ki Settings se location allow karein, phir dobara try karein.": "Location permission wasn't given — allow location in your phone settings, then try again.",
  "Location waqt par nahi mili — dobara try karein.": "Location didn't arrive in time — try again.",
  "Location nahi mili — dobara try karein.": "Location not found — try again.",
  "Is browser mein location support nahi hai.": "This browser doesn't support location.",
  "Location share band ho raha hai…": "Turning off location sharing…",
  "Band nahi ho saka — internet check kar ke dobara try karein.": "Couldn't turn it off — check your internet and try again.",
  "Location share band ho gaya — aap ka pin map se hat gaya.": "Location sharing is off — your pin is removed from the map.",
  "Location share karne ke liye pehle login karein.": "Login first to share your location.",
  "Location save nahi hui — map ka table abhi nahi bana (SQL run karna baaki hai).": "Location didn't save — the map table isn't created yet (the SQL still needs to be run).",
  "Meri location": "My location",
  "Aap yahan hain": "You are here",
  // ---- Map view v144 (avatar pins + popup card + profile role/address) ----
  "Role set nahi hai": "Role not set",
  "Phone number nahi diya": "No phone number given",
  "Call karein": "Call",
  "Mera kaam (role)": "My role",
  "Mera pata (address)": "My address",
  "Example: Lahore, Pakistan": "Example: Lahore, Pakistan",
  "Role galat hai — list se chunein.": "Invalid role — choose from the list.",
  "Pata 200 harf se zyada nahi ho sakta.": "Address can't be longer than 200 characters.",
  // ---- Map view v146 (guest map — bina login ke pins, phone nahi) ----
  "Call ya WhatsApp karne ke liye login karein.": "Login to call or WhatsApp.",
  // ---- Map view v155 (live location) ----
  "Live location on hai": "Live location is on",
  // ---- Friend suggestions v147 (category-based, DOST list ke upar) ----
  "Aap ke liye suggestions": "Suggestions for you",
  "Aap ke kaam ka hai — faida de sakta hai": "Useful for your work — can benefit you",
  "Aap ki tarah hi hain": "Same as you",
  "Aap ke area mein hain": "In your area",
  "Location share kar raha hai": "Sharing their location",
  "Suggestion chhupayein": "Hide suggestion",
  "Dost add ho gaya!": "Friend added!",
  "Internet aate hi update ho jayega.": "It will update once you're back online.",
  "Dost add nahi ho saka — dobara try karein.": "Couldn't add friend — try again.",
  "dost ban gaya!": "is now your friend!",
  // ---- Proper profile v148 (Account → Profile: business name + bio) ----
  "Mera business / dukaan ka naam": "My business / shop name",
  "Example: Asad General Store": "Example: Asad General Store",
  "Mere baare mein (bio — optional)": "About me (bio — optional)",
  "Example: General store chalata hoon — Lahore": "Example: I run a general store — Lahore",
  "Business ka naam 80 harf se zyada nahi ho sakta.": "Business name can't be longer than 80 characters.",
  "Bio 200 harf se zyada nahi ho sakta.": "Bio can't be longer than 200 characters.",
  // ---- v151: Attraction Pack — Khata Card + QR, Bharosa Score, Nearby shops, Install ----
  "Bharosa Score": "Trust Score",
  "Bharosa": "Trust",
  "Naya": "New",
  "Mera Khata Card": "My Khata Card",
  "Khata Card": "Khata Card",
  "QR dikhayein": "Show QR",
  "QR chhupayein": "Hide QR",
  "Link copy karein": "Copy link",
  "Link copy ho gaya": "Link copied",
  "Card load ho raha hai…": "Loading card…",
  "Card nahi mila — link ghalat ho sakta hai. Login kar ke dobara try karein.": "Card not found — the link may be wrong. Try again after logging in.",
  "Dost add karne ke liye pehle login karein.": "Log in first to add a friend.",
  "Khata Card share karne ke liye login karein.": "Log in to share your Khata Card.",
  "Ye aap ka apna card hai": "This is your own card",
  "Pehle se dost hain": "Already friends",
  "Map": "Map",
  "Nearby shops": "Nearby shops",
  "Aas-paas ki dukaanen": "Nearby shops",
  "Sab": "All",
  "Koi dukaan nahi mili": "No shops found",
  "App install karein": "Install the app",
  "iPhone par: Safari mein Share button dabayein, phir \"Add to Home Screen\" chunein.": "On iPhone: tap Share in Safari, then choose \"Add to Home Screen\".",
  "QR tayyar nahi ho saka — internet check kar ke dobara try karein.": "QR could not be created — check the internet and try again.",
  "Waqt par ada kiye gaye udhaar ki bunyaad par": "Based on loans repaid on time",
  // ---- v154: hamburger drawer (☰) — super-home menu: Settings + Tools ----
  "Menu": "Menu",
  "Settings": "Settings",
  "Tools": "Tools",
  "Theme": "Theme",
  "Menu kholein": "Open menu",
  "Light": "Light",
  "Dark": "Dark",
  "On": "On",
  "Off": "Off",
  "Dukaan mode": "Shop mode",
  // ---- Business module (v174) ----
  "Business": "Business",
  "Unit": "Unit",
  "Dukaan ka mukammal setup — products, stock aur hisaab, aik jagah.": "Complete shop setup — products, stock and accounts, in one place.",
  "Dashboard": "Dashboard",
  "Talash karein (note ya category)": "Search (note or category)",
  "Is filter se koi entry nahi mili.": "No entries match this filter.",
  "Products": "Products",
  "Stock": "Stock",
  "Setup": "Setup",
  "Low stock — foran action": "Low stock — act now",
  "Koi product low stock par nahi.": "No product is low on stock.",
  "Product add karein": "Add product",
  "Stock add karein": "Add stock",
  "Product ka naam": "Product name",
  "Kharid price (Rs)": "Purchase price (Rs)",
  "Sale price (Rs)": "Sale price (Rs)",
  "SKU (khali ho to khud ban jayega)": "SKU (auto-generated if left empty)",
  "Opening stock": "Opening stock",
  "Low-stock alert (is se kam ho to khabar)": "Low-stock alert (warn when below this)",
  "Abhi koi product nahi — upar se pehla product add karein.": "No products yet — add your first product above.",
  "Stock in / out": "Stock in / out",
  "Product": "Product",
  "Type": "Type",
  "Stock in (+)": "Stock in (+)",
  "Stock out (−)": "Stock out (−)",
  "Adjust (set karein)": "Adjust (set value)",
  "Quantity": "Quantity",
  "Note (wajah)": "Note (reason)",
  "Stock update karein": "Update stock",
  "Stock ki keemat": "Stock value",
  "Stock history": "Stock history",
  "Abhi koi stock movement nahi.": "No stock movements yet.",
  "Business setup": "Business setup",
  "Business / dukaan ka naam": "Business / shop name",
  "Business type": "Business type",
  "Currency": "Currency",
  "Phone": "Phone",
  "Tax % (0 matlab koi tax nahi)": "Tax % (0 means no tax)",
  "Address": "Address",
  "Setup save karein": "Save setup",
  "Aap ka business": "Your business",
  "Business data is device par mehfooz hai — offline bhi kaam karta hai. Cloud sync agle hisse mein aayega.": "Business data stays on this device — works offline too. Cloud sync comes in the next part.",
  "Masalan: Surf Excel 1kg": "E.g. Surf Excel 1kg",
  "Masalan: Karyana": "E.g. Grocery",
  "Masalan: Supplier se maal aaya": "E.g. Stock arrived from supplier",
  "Masalan: Asad General Store": "E.g. Asad General Store",
  "Dukaan ka pata": "Shop address",
  "Product dhoondhein…": "Search products…",
  "Total products": "Total products",
  "Stock value (kharid)": "Stock value (purchase)",
  "Stock value (sale)": "Stock value (sale)",
  "Low stock": "Low stock",
  "Kharid keemat": "Purchase value",
  "Sale keemat": "Sale value",
  "Expected profit": "Expected profit",
  "Reorder": "Reorder",
  "Delete": "Delete",
  "Kharid": "Purchase",
  "Sale": "Sale",
  "Tax": "Tax",
  "Pakka delete karein?": "Delete for sure?",
  "Dobara dabayein to product delete ho jayega.": "Tap again to delete the product.",
  "Pehle stock 0 karein — Stock tab se adjust karein.": "Set stock to 0 first — adjust it from the Stock tab.",
  "Product delete ho gaya.": "Product deleted.",
  "Edit kar rahe hain — save karte hi update ho jayega.": "Editing — it will update when you save.",
  "Pehle product ka naam likhein.": "Enter the product name first.",
  "Sahi price likhein (0 ya zyada).": "Enter a valid price (0 or more).",
  "Sahi stock likhein (0 ya zyada).": "Enter valid stock (0 or more).",
  "Ye SKU pehle se hai — koi aur SKU likhein.": "This SKU already exists — enter a different one.",
  "Product update ho gaya.": "Product updated.",
  "Product save ho gaya.": "Product saved.",
  "Pehle product add karein.": "Add a product first.",
  "Sahi quantity likhein (0 se zyada).": "Enter a valid quantity (more than 0).",
  "Sahi quantity likhein (0 ya zyada).": "Enter a valid quantity (0 or more).",
  "Stock kam hai — itna stock nahi hai.": "Not enough stock.",
  "Sahi type chunein.": "Choose a valid type.",
  "Stock update ho gaya.": "Stock updated.",
  "Business ka naam likhein.": "Enter the business name.",
  "Sahi tax likhein (0–100).": "Enter a valid tax (0–100).",
  "Setup save ho gaya.": "Setup saved.",
  "Setup abhi mukammal nahi — upar form bharein.": "Setup is not complete yet — fill in the form above.",
  "Edit se stock set": "Stock set by edit",
  // ---- Business module (v176) — Sales / Purchases + admin controls ----
  "Sales": "Sales",
  "Purchases": "Purchases",
  "Sale add karein": "Add a sale",
  "Sale karein": "Sell",
  "Kharid karein": "Buy",
  "Sale price (Rs)": "Sale price (Rs)",
  "Payment": "Payment",
  "Cash": "Cash",
  "Sale save karein": "Save sale",
  "Sale history": "Sales history",
  "Abhi koi sale nahi.": "No sales yet.",
  "Kharid add karein": "Add a purchase",
  "Cost price (Rs)": "Cost price (Rs)",
  "Supplier": "Supplier",
  "Purchase save karein": "Save purchase",
  "Purchase history": "Purchase history",
  "Abhi koi khareed nahi.": "No purchases yet.",
  "Aaj ki sales": "Today's sales",
  "Total revenue": "Total revenue",
  "Profit (andaza)": "Profit (estimated)",
  "Total khareed": "Total purchases",
  "Pehle product chunein.": "Choose a product first.",
  "Sahi quantity likhein (poori taadad, 0 se zyada).": "Enter a valid quantity (whole number, more than 0).",
  "Sahi cost likhein (0 ya zyada).": "Enter a valid cost (0 or more).",
  "Sale save ho gayi.": "Sale saved.",
  "Purchase save ho gaya.": "Purchase saved.",
  "Masalan: Cash sale": "E.g. Cash sale",
  "Masalan: Al-Rahman Traders": "E.g. Al-Rahman Traders",
  "Business — dukaan data": "Business — shop data",
  "Business settings": "Business settings",
  "Sirf is device par maujood business data — cloud sync abhi nahi hai.": "Only business data on this device — no cloud sync yet.",
  "Business overview": "Business overview",
  "Abhi business data nahi.": "No business data yet.",
  "Koi workspace nahi.": "No workspaces.",
  "Business module": "Business module",
  "Business module chalu kar diya.": "Business module enabled.",
  "Business module band kar diya.": "Business module disabled.",
  "Categories": "Categories",
  "Category add karein": "Add category",
  "Category ka naam": "Category name",
  "Abhi koi category nahi.": "No categories yet.",
  "Category save ho gayi.": "Category saved.",
  "Category pehle se hai.": "Category already exists.",
  "Category ka naam likhein.": "Enter the category name.",
  "Category istemal mein hai — pehle products se hatayein.": "Category is in use — remove it from products first.",
  "Category delete ho gayi.": "Category deleted.",
  "Default low-stock alert": "Default low-stock alert",
  "SKU prefix": "SKU prefix",
  "Settings save karein": "Save settings",
  "Settings save ho gayein.": "Settings saved.",
  "Sahi low-stock number likhein (0 ya zyada).": "Enter a valid low-stock number (0 or more).",
  "Sahi SKU prefix likhein.": "Enter a valid SKU prefix.",
  "Data tools": "Data tools",
  "Export business data (JSON)": "Export business data (JSON)",
  "Business data export ho gaya.": "Business data exported.",
  "Reset business data": "Reset business data",
  "Pakka reset karein?": "Reset for sure?",
  "Product delete karein?": "Delete this product?",
  "ye product delete ho jayega.": "this product will be deleted.",
  "Category delete karein?": "Delete this category?",
  "ye category delete ho jayegi.": "this category will be deleted.",
  "Business data reset karein?": "Reset business data?",
  "Saara business data reset ho jayega.": "All business data will be reset.",
  "Dobara dabayein to business data reset ho jayega.": "Tap again to reset the business data.",
  "Business data reset ho gaya.": "Business data reset.",
  "Charts — dukaan ki tasveer": "Charts — shop at a glance",
  "Sales by category": "Sales by category",
  "Aakhri 7 din — sales vs khareed": "Last 7 days — sales vs purchases",
  "Neela: sales · Grey: khareed": "Blue: sales · Grey: purchases",
  "Revenue trend — aakhri 14 din": "Revenue trend — last 14 days",
  "Rozana sale range — aakhri 7 din": "Daily sale range — last 7 days",
  "Har candle aik din hai — body pehli sale se aakhri sale tak, line din ki sab se bari aur sab se chhoti sale tak.": "Each candle is one day — the body runs from the first to the last sale, the line reaches the day's biggest and smallest sale.",
  "Abhi koi sale nahi — pehli sale ke baad charts yahan dikhenge.": "No sales yet — charts appear after your first sale.",
  "Aakhri 7 din mein koi sale ya khareed nahi.": "No sales or purchases in the last 7 days.",
  "Aakhri 14 din mein koi sale nahi.": "No sales in the last 14 days.",
  "Aakhri 7 din mein koi sale nahi — pehli sale ke baad candles yahan dikhenge.": "No sales in the last 7 days — candles appear after your first sale.",
  "Other": "Other",
  "Business kholein": "Open Business",
  // ---- Business module (v178) — universal setup + reports ----
  "Reports": "Reports",
  "Reports dekhein": "View reports",
  "Today": "Today",
  "Last 7 days": "Last 7 days",
  "Last 30 days": "Last 30 days",
  "This month": "This month",
  "All time": "All time",
  "Report type": "Report type",
  "Sales report": "Sales report",
  "Purchase report": "Purchase report",
  "Stock report": "Stock report",
  "Profit and loss": "Profit and loss",
  "Download Excel": "Download Excel",
  "Download PDF": "Download PDF",
  "Business details": "Business details",
  "Owner ka naam": "Owner name",
  "Masalan: Asad Amanat Ali": "E.g. Asad Amanat Ali",
  "Custom unit": "Custom unit",
  "Masalan: Plate, Bottle, Service": "E.g. Plate, Bottle, Service",
  "Template ki categories": "Template categories",
  "Koi tayyar category nahi — apni categories neechay add karein.": "No ready-made categories — add your own below.",
  "Template lag gaya — nayi categories add ho gayein.": "Template applied — new categories added.",
  "Template lag gaya — categories pehle se maujood thiin.": "Template applied — categories already existed.",
  "Malik": "Owner",
  "Kull sales": "Total sales",
  "Kull items": "Total items",
  "Kull revenue": "Total revenue",
  "Kull khareed": "Total purchases",
  "Kull cost": "Total cost",
  "Kull products": "Total products",
  "Kull profit": "Total profit",
  "Is range mein koi data nahi — koi aur range chunein ya pehle sale/khareed record karein.": "No data in this range — choose another range or record a sale/purchase first.",
  "Is range mein koi data nahi.": "No data in this range.",
  "Abhi koi product nahi — pehle product add karein.": "No products yet — add a product first.",
  "Abhi koi product nahi.": "No products yet.",
  "Excel report download ho gaya.": "Excel report downloaded.",
  "PDF report download ho gaya.": "PDF report downloaded.",
  "Excel library nahi mili — CSV download ho gaya.": "Excel library not found — CSV downloaded instead.",
  "Excel nahi ban saka — CSV download ho gaya.": "Excel could not be made — CSV downloaded instead.",
  "PDF library nahi mili — internet check karke dobara try karein.": "PDF library not found — check the internet and try again.",
  "PDF report nahi ban saki — dobara try karein.": "PDF report could not be made — try again.",
  "Qty": "Qty",
  "Revenue": "Revenue",
  "Cost": "Cost",
  "Profit": "Profit",
  "Buy price": "Buy price",
  "Cost value": "Cost value",
  "Sell price": "Sell price",
  "Retail value": "Retail value",
  "Sab se bari sale": "Highest single sale",
  "Sab se chhoti sale": "Lowest single sale",
  // v208: onboarding wizard — har feature ka chhota card (Roman Urdu key -> English).
  // "Dost add karein", "Recurring records" aur "Notifications" pehle se hain — dobara nahi.
  "Skip": "Skip",
  "Shuru karein": "Get started",
  "App ka taaruf": "App introduction",
  "Easy Khata mein khush aamdeed": "Welcome to Easy Khata",
  "Doston ke saath khane aur udhaar ka hisaab — sab kuch aik jagah, aasan aur mehfooz.": "Track shared meals and loans with friends — everything in one place, simple and safe.",
  "Neeche se dost ka naam likhein aur save karein. Dost ko dhoondhne ke liye search bhi hai.": "Type a friend's name below and save it. You can also search to find a friend fast.",
  "Record likhein — Diye / Liye": "Add a record — Gave / Took",
  "Jab paise dein to 'Mainey Diye', jab lein to 'Mainey Liye' — raqam, tareekh aur bill ki photo bhi laga sakte hain.": "When you give money tap 'I Gave', when you take tap 'I Took' — you can add the amount, date and a bill photo too.",
  "Total Balance — aankh se chhupayein": "Total balance — hide it with the eye",
  "Upar dono cardon mein lene aur dene ka total dikhta hai. Aankh wala button dabayein to raqam chhup jati hai.": "The two cards on top show your total to take and to give. Tap the eye button to hide the amounts.",
  "Dost ka poora hisaab": "A friend's full ledger",
  "Dost par tap karein — us ki poori history, aakhri len-den aur total balance dikhega.": "Tap a friend to see their full history, last transaction and total balance.",
  "Hisaab barabar karein": "Settle up",
  "Jab hisaab clear ho jaye to 'Hisaab barabar' dabayein — balance zero ho jata hai, history mehfooz rehti hai.": "When the account is clear, tap 'Settle up' — the balance becomes zero and the history stays safe.",
  "JazzCash / Easypaisa se settle karein": "Settle with JazzCash / Easypaisa",
  "Dost ke detail mein JazzCash ya Easypaisa chun kar seedha payment karein.": "In a friend's detail, pick JazzCash or Easypaisa and pay directly.",
  "Dost ke profile par ghanti dabayein to use yaad-dihani jati hai. Auto yaad-dihani har subah khud bhi bhejti hai.": "Tap the bell on a friend's profile to send them a reminder. The auto-reminder sends one every morning too.",
  "Drawer (☰) se Notifications kholein — saari yaad-dihaniyan aur updates aik jagah milengi.": "Open Notifications from the drawer (☰) — all reminders and updates in one place.",
  "Map — dost kahan hain": "Map — where friends are",
  "Neeche Map tab se doston ki location dekhein. Apni location share karein to aap ka pin bhi dikhega.": "Use the Map tab below to see friends' locations. Share your location and your pin shows too.",
  "Tools — Diary, Ghar, Due, Budget, Goal": "Tools — Diary, Home, Due, Budget, Goal",
  "Kharcha Diary, Ghar ka kharcha, Due-soon, Monthly Budget aur Bachat Goal — sab home screen par hain.": "Expense Diary, household expenses, Due-soon, Monthly Budget and Savings Goal — all on the home screen.",
  "Har mahina ya har hafta aane wala kharcha aik dafa set karein — record khud ban jayega.": "Set a monthly or weekly expense once — the record is created on its own.",
  "Reports — PDF aur Excel": "Reports — PDF and Excel",
  "Monthly report, PDF Report aur Excel download karein — poora hisaab aik file mein.": "Download the monthly report, PDF report or Excel — the full ledger in one file.",
  "Backup aur Restore": "Backup and restore",
  "Apna hisaab CSV ya JSON mein backup karein, aur kabhi bhi wapas layein — data kabhi nahi khoyega.": "Back up your ledger as CSV or JSON and restore it any time — your data is never lost.",
  "Khata Card aur QR": "Khata Card and QR",
  "Account se apna Khata Card aur QR dikhayein — dost scan karein aur seedha aap se jud jayein.": "Show your Khata Card and QR from Account — a friend scans it and connects with you directly.",
  "Dukaan mode aur Business": "Shop mode and Business",
  "Dukaan chalate hain? Dukaan mode aur Business se products, stock, sale aur khareed ka hisaab rakhein.": "Run a shop? Use Shop mode and Business to track products, stock, sales and purchases.",
  "Settings — PIN, Theme, Language": "Settings — PIN, Theme, Language",
  "Drawer (☰) se PIN Lock lagayein, Light/Dark theme aur Roman Urdu / English badlein.": "From the drawer (☰), set a PIN Lock, switch Light/Dark theme and Roman Urdu / English.",
  "Guest ya Account — aap ki marzi": "Guest or account — your choice",
  "Bina login ke bhi chala sakte hain. Account banayein to hisaab cloud mein mehfooz ho jata hai.": "You can use it without logging in. Create an account and your ledger is saved safely in the cloud.",
  "Bas! Ab shuru karein": "That's it — let's start",
  "Aap tayyar hain — pehla dost add karein aur apna hisaab shuru karein.": "You're ready — add your first friend and start your ledger.",
  // v241: hardcoded Roman Urdu strings ki English (Boss order: language all over app aik sath)
  "  |  Aap ke records: ": "  |  Your records: ",
  " (diye)": " (gave)",
  " (liye)": " (took)",
  " / mahina": " / month",
  " ab login kar sakta hai.": " can now log in.",
  " bachat add ho gayi — total ": " savings added — total ",
  " changes baqi hain": " changes remaining",
  " dene hain": " to give",
  " dene hain — Easy Khata par hisaab dekhein.": " to give — see the ledger on Easy Khata.",
  " din pehle": " days ago",
  " diye (hissa ": " gave (share ",
  " diye — ": " gave — ",
  " dost aap ke account mein save ho jayenge, aur guest mode se hat jayenge. Ye wapas nahi hoga.": " friends will be saved into your account and removed from guest mode. This cannot be undone.",
  " dost is account mein save ho jayenge — phir ye cloud par mehfooz rahenge.": " friends will be saved into this account — then they will stay safe in the cloud.",
  " dost ka hissa barabar tha.": " friend's share was equal.",
  " dost ko": " friend",
  " dost se": " friend",
  " dost).": " friend).",
  " dost, ": " friend, ",
  " doston ko": " friends",
  " doston se": " friends",
  " fail — dobara check karein.": " failed — please check again.",
  " ghanta pehle": " hour ago",
  " ghante pehle": " hours ago",
  " ka khana — aap ne ": "'s food — you gave ",
  " ka record ab khud nahi banega. Pehle se bane hue records nahi hatenge.": " record will no longer be created automatically. Existing records will not be removed.",
  " ka report tayyar hai</strong> — ": "'s report is ready</strong> — ",
  " ka udhaar ": "'s loan ",
  " ko due hai. Barah-e-karam jald ada kar dein. Shukriya!": " is due. Please pay soon. Thank you!",
  " lene hain": " to receive",
  " minute pehle": " minutes ago",
  " naye dost, ": " new friends, ",
  " naye records. Pehle wala hisaab waisa hi hai.": " new records. Your previous ledger is unchanged.",
  " ne aap ko ": " gave you ",
  " ne yaad dilaya": " reminded you",
  " records aur ": " records and ",
  " records migrate nahi hue — guest hisaab mehfooz hai, agle login par phir poocha jayega.": " records were not migrated — your guest ledger is safe, you will be asked again at next login.",
  " records phone mein save ho gaye. Internet aate hi update ho jayenge!": " records saved on the phone. They will update when the internet returns!",
  " records save ho gaye (barabar baant diye)!": " records saved (split equally)!",
  " records save ho gaye, ": " records saved, ",
  " records sirf aapki history se hat jayenge — doosre dost ko koi fark nahi parega. Ye wapas nahi hoga.": " records will only be removed from your history — the other friend will not be affected. This cannot be undone.",
  " records · Diye ": " records · Gave ",
  " recurring rules bhi saath aayenge.": " recurring rules will also come along.",
  " udhaar — ": " loan — ",
  " · Liye ": " · Took ",
  " — Chrome mein kholein (WhatsApp/Facebook ke andar wale browser se nahi), internet check karein, phir try karein.": " — open it in Chrome (not the browser inside WhatsApp/Facebook), check your internet, then try again.",
  " — Hisaab Report": " — Ledger Report",
  " — app refresh kar ke dobara try karein.": " — refresh the app and try again.",
  " — dobara try karein.": " — please try again.",
  " — internet check karein aur app refresh kar ke dobara try karein.": " — check your internet, refresh the app and try again.",
  " • Aap": " • You",
  "! Easy Khata par aap ka Rs ": "! On Easy Khata your Rs ",
  "' ko contacts se remove karein?": "' from contacts?",
  "' permanently delete sirf tab hoga jab is mein transactions aur contacts na hon aur sirf ek active member ho. Financial data wala group delete nahi hoga. Continue?": "' will only be permanently deleted when it has no transactions or contacts and only one active member. A group with financial data will not be deleted. Continue?",
  "' — BLOCK karein?\n\nWo dobara login nahi kar sakega (un ka data mehfooz rahega).": "' — BLOCK?\n\nThey will not be able to log in again (their data will stay safe).",
  "' — UNBLOCK karein?": "' — UNBLOCK?",
  "' — account deactivate karein?\n\nUn ka login band ho jayega aur group ka access ruk jayega. Purane hisaab mehfooz rahenge.": "' — deactivate this account?\n\nTheir login will be disabled and group access will stop. Old ledgers will stay safe.",
  "' — contacts se remove karein? Un ke ": "' from contacts? Their ",
  "(+ ka matlab dost aap ko denge, - ka matlab aap dost ko denge)": "(+ means the friend will give you, - means you will give the friend)",
  "(+ ka matlab dost ko aap ko dene hain, − ka matlab aap ko dost ko dene hain)": "(+ means the friend has to give you, − means you have to give the friend)",
  ") — dobara try karein.": ") — please try again.",
  "). Account banane ke baad password darj karke join request bhej dein.": "). After creating the account, enter the password and send the join request.",
  ". Dost ka naam phone mein save ho gaya; thodi der mein khud update ho jayega.": ". The friend's name is saved on the phone; it will update itself shortly.",
  ". Record hide kar diya gaya; thodi der mein khud update ho jayega.": ". The record is hidden; it will update itself shortly.",
  ". Record phone mein save ho gaya; thodi der mein khud update ho jayega.": ". The record is saved on the phone; it will update itself shortly.",
  ". Tabdeeli phone mein save ho gayi; thodi der mein khud update ho jayegi.": ". The change is saved on the phone; it will update itself shortly.",
  "4-digit PIN set karein (jaise 1234):": "Set a 4-digit PIN (like 1234):",
  "5 dafa ghalat PIN — PIN change band ho gaya. Dobara Account se try karein.": "5 wrong PIN attempts — PIN change is locked. Try again from Account.",
  "7 din valid invite link copy ho gaya. Isay ": "Invite link valid for 7 days copied. Send it to ",
  ": nahi mil raha": ": not found",
  ": theek hai (": ": OK (",
  ": waqt par jawab nahi mila (slow/timeout)": ": no reply in time (slow/timeout)",
  "Aakhri len-den: ": "Last transaction: ",
  "Aap": "You",
  "Aap ka guest hisaab account mein save ho gaya! ✓": "Your guest ledger has been saved into your account! ✓",
  "Aap ke guest mode ke ": "Your guest mode's ",
  "Aap ke pending records update ho rahe hain…": "Your pending records are updating…",
  "Aap ko ": "You ",
  "Aap ne ": "You gave ",
  "Aap pehle se is group ke member hain.": "You are already a member of this group.",
  "Abhi": "Now",
  "Abhi koi member nahi.": "No members yet.",
  "Abhi koi notification nahi.": "No notifications yet.",
  "Abhi koi parhi hui notification nahi.": "No read notifications yet.",
  "Abhi koi public group nahi mila. Username se search karein.": "No public group found yet. Search by username.",
  "Abhi lock": "Lock now",
  "Abhi nahi": "Not now",
  "Account ban gaya! Email mein bheja gaya confirmation link khol kar account confirm karein, phir login karein. Us ke baad aap apna hisaab shuru kar sakte hain ya group bana/join kar sakte hain.": "Account created! Open the confirmation link sent to your email to confirm your account, then log in. After that you can start your ledger or create/join a group.",
  "Admin update nahi ho saki. Dobara koshish karein.": "Admin could not be updated. Please try again.",
  "Apna email likhein.": "Enter your email.",
  "Apna naam likhein.": "Enter your name.",
  "App abhi tayyar nahi. Barah-e-karam support se rabta karein.": "The app is not ready yet. Please contact support.",
  "App par dost": "Friend on the app",
  "App server: check ho raha hai…": "App server: checking…",
  "Assalam o Alaikum! Easy Khata app ke baare mein madad chahiye — barah-e-karam rehnumai farmayein. Shukriya!": "Assalam o Alaikum! I need help with the Easy Khata app — please guide me. Thank you!",
  "Baantne ke liye kam se kam aik dost chunein.": "Choose at least one friend to split with.",
  "Bachat add nahi ho saki. Dobara try karein.": "Savings could not be added. Please try again.",
  "Bachat goal save ho gaya: ": "Savings goal saved: ",
  "Backup file bohot bari hai — ye Easy Khata ka backup nahi lagti.": "The backup file is too large — this does not look like an Easy Khata backup.",
  "Block update nahi hua — dobara try karein.": "Block could not be updated — please try again.",
  "Budget save ho gaya: ": "Budget saved: ",
  "Budget save nahi ho saka — pehle login karein.": "Budget could not be saved — please log in first.",
  "Budget save nahi ho saka. Dobara try karein.": "Budget could not be saved. Please try again.",
  "CSV download ho gaya (": "CSV downloaded (",
  "Chrome ne permission ka popup nahi dikhaya — aap ne pehle kai dafa mana kiya hoga, is liye Chrome ne prompt band kar diya hai. Chrome ke address bar mein lock 🔒 icon par tap karein → Site settings → Notifications → Allow karein, phir dobara try karein.": "Chrome did not show the permission popup — you may have declined several times before, so Chrome has blocked the prompt. Tap the lock 🔒 icon in Chrome's address bar → Site settings → Notifications → Allow, then try again.",
  "Confirmation email bhejne mein masla hua — thori der baad dobara try karein.": "There was a problem sending the confirmation email — please try again after a while.",
  "Connection issue — changes save nahi huay.": "Connection issue — changes were not saved.",
  "Connection issue — group delete nahi hua.": "Connection issue — the group was not deleted.",
  "Connection issue — member add nahi hua.": "Connection issue — the member was not added.",
  "Connection issue — member update nahi hua.": "Connection issue — the member was not updated.",
  "Connection issue — owner add nahi hua.": "Connection issue — the owner was not added.",
  "Connection issue — status update nahi hua.": "Connection issue — the status was not updated.",
  "Connection nahi mil raha. Filhal aapko is group ka aakhri saved hisaab dikhaya ja raha hai.": "No connection. For now you are seeing this group's last saved ledger.",
  "Contact delete nahi hua.": "Contact was not deleted.",
  "Contact remove ho gaya.": "Contact removed.",
  "Copy nahi hua — number save karein ya text khud likh kar bhej dein.": "Copy failed — save the number or write and send the text yourself.",
  "Credit limit save ho gayi: ": "Credit limit saved: ",
  "Dashboard data load ho raha hai…": "Dashboard data is loading…",
  "Dashboard update ho gaya · ": "Dashboard updated · ",
  "Delete nahi ho saka. Dobara koshish karein.": "Could not delete. Please try again.",
  "Dene hain": "To give",
  "Dene wala": "Giver",
  "Detail nahi": "No detail",
  "Diye hue paisay 0 se zyada likhein.": "Enter an amount greater than 0.",
  "Diye: ": "Gave: ",
  "Dono PIN same nahi — dobara likhein:": "The two PINs do not match — enter again:",
  "Dost": "Friend",
  "Dost ka naam likhein.": "Enter the friend's name.",
  "Dost ka naam remove ho gaya. Internet aate hi update ho jayega.": "Friend's name removed. It will update when the internet returns.",
  "Dost ka naam save ho gaya. Internet aate hi update ho jayega.": "Friend's name saved. It will update when the internet returns.",
  "Dost remove karein?": "Remove this friend?",
  "Dost save nahi hua (": "Friend was not saved (",
  "Dost: ": "Friend: ",
  "Doston ka hisaab": "Friends' ledger",
  "Doston ke hisaab se auto add/deduct OFF ho gaya — purani linked entries rehti hain.": "Auto add/deduct from friends' ledger is OFF — old linked entries stay.",
  "Doston ke hisaab se auto add/deduct ON ho gaya.": "Auto add/deduct from friends' ledger is ON.",
  "Download ke liye koi record nahi.": "No record to download.",
  "Easy Khata — Hisaab Report": "Easy Khata — Ledger Report",
  "Easy Khata — Is mahine ka hisaab (": "Easy Khata — This month's ledger (",
  "Easy Khata — apna rozmarra ka hisaab aasani se rakhein!\n\nEasy Khata: ": "Easy Khata — keep your daily ledger easily!\n\nEasy Khata: ",
  "Email aur password zaroori hain.": "Email and password are required.",
  "Email confirm nahi hui — inbox mein confirmation link check karein, phir login karein.": "Email is not confirmed — check the confirmation link in your inbox, then log in.",
  "Email ya password ghalat hai.": "Email or password is incorrect.",
  "Empty group delete ho gaya.": "Empty group deleted.",
  "Excel Report download ho gaya (": "Excel Report downloaded (",
  "Excel library load nahi hui — internet check kar ke dobara try karein.": "Excel library did not load — check your internet and try again.",
  "FCM token nahi mila": "FCM token not found",
  "File bohot bari hai (5 MB se zyada) — backup file chhoti hoti hai.": "File is too large (over 5 MB) — a backup file is smaller.",
  "File parhi nahi gayi — dobara koshish karein.": "File could not be read — please try again.",
  "Firebase start nahi hua": "Firebase did not start",
  "Form band karein": "Close the form",
  "Ghalat PIN hai — dobara try karein:": "Wrong PIN — try again:",
  "Goal ka naam likhein.": "Enter the goal name.",
  "Goal save nahi ho saka. Dobara try karein.": "Goal could not be saved. Please try again.",
  "Group change nahi ho saka. Dobara koshish karein.": "Group could not be changed. Please try again.",
  "Group change nahi ho saka. Internet check karke dobara koshish karein.": "Group could not be changed. Check your internet and try again.",
  "Group create ho gaya. Admin group list refresh ho rahi hai…": "Group created. The admin group list is refreshing…",
  "Group create nahi hua. Internet check karein.": "Group was not created. Check your internet.",
  "Group create nahi hua. Username availability check karein.": "Group was not created. Check username availability.",
  "Group delete nahi hua. Data wale group ko suspend karein.": "Group was not deleted. Suspend a group that has data.",
  "Group join link copy ho gaya. Link khol kar username aur password se join request bheji ja sakti hai.": "Group join link copied. Open the link and send a join request with the username and password.",
  "Group member update ho gaya.": "Group member updated.",
  "Group name 2-100 characters ka hona chahiye.": "Group name must be 2-100 characters.",
  "Group name ya username sahi nahi.": "Group name or username is incorrect.",
  "Group restore karein? Ledger history delete nahi hogi.": "Restore this group? Ledger history will not be deleted.",
  "Group select ho gaya: ": "Group selected: ",
  "Group status update ho gaya.": "Group status updated.",
  "Group status update nahi hua.": "Group status was not updated.",
  "Group suspend karein? Ledger history delete nahi hogi.": "Suspend this group? Ledger history will not be deleted.",
  "Group update ho gaya.": "Group updated.",
  "Group update nahi hua.": "Group was not updated.",
  "Group username aur password dono likhein.": "Enter both group username and password.",
  "Group username set nahi hai. Owner se setup complete karwayein.": "Group username is not set. Ask the owner to complete setup.",
  "Guest hisaab save karein?": "Save the guest ledger?",
  "Guest mode mein PIN bhool jane par hisaab wapas NAHI mil sakta. Reset karne se is device ka guest hisaab DELETE ho jayega. Pakka reset karein?": "In guest mode, if you forget the PIN the ledger cannot be recovered. Resetting will DELETE this device's guest ledger. Reset for sure?",
  "Haan, reset karein": "Yes, reset",
  "Haan, save karein": "Yes, save",
  "Har mahina · ": "Every month · ",
  "Hisaab": "Ledger",
  "Hisaab Report": "Ledger Report",
  "Hisaab transfer nahi ho saka. Internet check karke dobara koshish karein. Aapka mehmaan wala hisaab mehfooz hai.": "Ledger could not be transferred. Check your internet and try again. Your guest ledger is safe.",
  "Ho gaya!": "Done!",
  "Ho gaya! ": "Done! ",
  "Internet connection nahi mil raha. Dobara koshish karein.": "No internet connection. Please try again.",
  "Internet se rabta nahi ho raha — dobara try karein.": "No internet connection — please try again.",
  "Internet se rabta nahi ho raha. Dobara try karein.": "No internet connection. Please try again.",
  "Internet slow hai — dobara koshish ho rahi hai…": "Internet is slow — retrying…",
  "Internet slow hai — dobara koshish karein.": "Internet is slow — please try again.",
  "Invite accept nahi hua. Email, login aur expiry check karein.": "Invite was not accepted. Check the email, login and expiry.",
  "Invite create nahi hua.": "Invite was not created.",
  "Invite create nahi hua. Owner/admin permission check karein.": "Invite was not created. Check owner/admin permission.",
  "Is browser mein notifications available nahi hain. Chrome mein app khol kar try karein.": "Notifications are not available in this browser. Open the app in Chrome and try again.",
  "Is device par koi guest hisaab nahi hai.": "There is no guest ledger on this device.",
  "Is dost ka WhatsApp number nahi hai — copy nahi ho saka, text khud likh kar bhej dein: ": "This friend has no WhatsApp number — copy failed, write and send the text yourself: ",
  "Is dost ka WhatsApp number nahi hai — reminder text copy ho gaya, khud bhej dein.": "This friend has no WhatsApp number — reminder text copied, send it yourself.",
  "Is dost ka WhatsApp number nahi hai.": "This friend has no WhatsApp number.",
  "Is dost ka locked hisaab history mein save hai — usay delete nahi kar sakte.": "This friend's locked ledger is saved in history — it cannot be deleted.",
  "Is email par account pehle se hai — login karein.": "An account already exists on this email — log in.",
  "Is filter mein aap ka koi record nahi mila.": "No record of yours was found in this filter.",
  "Is member ka group access band karein? Purana hisaab mehfooz rahega.": "Disable this member's group access? The old ledger will stay safe.",
  "Is member ko group owner banayein? Baaki owners owner hi rahenge — ek group mein kayi owner ho sakte hain.": "Make this member the group owner? Other owners will stay owners — a group can have several owners.",
  "Is member ko temporarily suspend karein? Un ka group access ruk jayega, purana hisaab mehfooz rahega.": "Temporarily suspend this member? Their group access will stop, the old ledger will stay safe.",
  "Is notification se mutaliq user ka profile nahi mila.": "The profile of the user related to this notification was not found.",
  "Is record mein is shakhs ka asal naam likhein:": "Enter this person's real name in this record:",
  "JSON backup download ho gaya (": "JSON backup downloaded (",
  "Join request submit ho gayi.": "Join request submitted.",
  "Khud ko block nahi kar sakte.": "You cannot block yourself.",
  "Koi member nahi mila — search badal kar dekhein.": "No member found — change the search and look again.",
  "Koi nahi": "None",
  "Koi nayi yaad dehani nahi — sab parha hua hai. ✓": "No new reminders — everything is read. ✓",
  "Koi pending join request nahi.": "No pending join requests.",
  "Koi public group nahi mila. Aap apna group create kar sakte hain.": "No public group found. You can create your own group.",
  "Kuch ghalat ho gaya — dobara try karein.": "Something went wrong — please try again.",
  "Kull diye": "Total gave",
  "Kull liye": "Total took",
  "Len-den history (": "Transaction history (",
  "Len-den ki tafseel (": "Transaction details (",
  "Lene hain": "To receive",
  "Lene wala": "Receiver",
  "Limit save nahi ho saki. Dobara try karein.": "Limit could not be saved. Please try again.",
  "Link copy ho gaya — kisi bhi app mein paste karein.": "Link copied — paste it in any app.",
  "Liye: ": "Took: ",
  "Logout karein": "Log out",
  "Maujooda PIN likhein:": "Enter your current PIN:",
  "Member add nahi hua. Email account registered hona chahiye.": "Member was not added. The email account must be registered.",
  "Member remove nahi hua.": "Member was not removed.",
  "Member restore ho gaya.": "Member restored.",
  "Member role update ho gaya.": "Member role updated.",
  "Member suspend ho gaya.": "Member suspended.",
  "Member update nahi hua — owner/admin permission check karein.": "Member was not updated — check owner/admin permission.",
  "Member update nahi hua. Last owner ko transfer kiye baghair remove nahi kar sakte.": "Member was not updated. The last owner cannot be removed without transferring ownership.",
  "Monthly report download ho gaya (": "Monthly report downloaded (",
  "Naam 80 harf se zyada nahi ho sakta.": "Name cannot be longer than 80 characters.",
  "Naam 80 haroof se chhota rakhein.": "Keep the name under 80 characters.",
  "Naam khaali nahi ho sakta.": "Name cannot be empty.",
  "Naam khali nahi ho sakta.": "Name cannot be empty.",
  "Naam likhein.": "Enter a name.",
  "Naam nahi mila": "Name not found",
  "Naam save ho gaya — ab har record mein yehi naam nazar aayega.": "Name saved — this name will now appear in every record.",
  "Naam save ho gaya! ✓": "Name saved! ✓",
  "Naam save nahi hua — internet check karein.": "Name was not saved — check your internet.",
  "Naam save nahi hua. Dobara try karein.": "Name was not saved. Please try again.",
  "Naam: ": "Name: ",
  "Naya 4-digit PIN likhein:": "Enter a new 4-digit PIN:",
  "Naya PIN dobara likhein:": "Enter the new PIN again:",
  "Naya PIN set karein": "Set a new PIN",
  "Naya dost add karna cancel karein": "Cancel adding a new friend",
  "Naya owner add ho gaya.": "New owner added.",
  "Naya password kam az kam 10 characters ka ho.": "New password must be at least 10 characters.",
  "Nayi notification aayi hai.": "A new notification has arrived.",
  "Nayi raqam (Rs):": "New amount (Rs):",
  "Net bahut slow hai — login poora nahi ho saka. Speed behtar hote hi 'Login karein' dobara dabayein.": "The net is very slow — login could not complete. As soon as the speed improves, tap 'Log in' again.",
  "Net − : doston ko dene hain   |   Net + : doston se milne hain": "Net − : to give to friends   |   Net + : to receive from friends",
  "Net − : mujhe dene hain   |   Net + : mujhe milne hain": "Net − : I have to give   |   Net + : I have to receive",
  "Note zyada se zyada 500 harf ka ho sakta hai.": "Note can be at most 500 characters.",
  "Notifications block hain — Chrome ki site settings mein ja kar Easy Khata ke liye Notifications allow karein.": "Notifications are blocked — go to Chrome site settings and allow Notifications for Easy Khata.",
  "Notifications on ho gayi! ✓ Ab jab koi record save karega to popup aayega — app band ho to bhi.": "Notifications are on! ✓ Now when someone saves a record a popup will arrive — even if the app is closed.",
  "Notifications on ho rahi hain…": "Notifications are turning on…",
  "Notifications on nahi ho sakin. App dobara khol kar try karein.": "Notifications could not be turned on. Reopen the app and try again.",
  "Notifications on nahi hui — dobara try karein.": "Notifications were not turned on — please try again.",
  "Notifications pehle se on hain ✓": "Notifications are already on ✓",
  "Number nahi diya": "Number not given",
  "Owner add nahi hua.": "Owner was not added.",
  "PDF Report download ho gaya (": "PDF Report downloaded (",
  "PDF ban raha hai…": "PDF is being created…",
  "PDF library load nahi hui — internet check kar ke dobara try karein.": "PDF library did not load — check your internet and try again.",
  "PDF report nahi ban saki. Dobara koshish karein.": "PDF report could not be created. Please try again.",
  "PIN Lock band ho gaya.": "PIN Lock is off.",
  "PIN Lock band kar dein? Is ke baad app khulte hi PIN nahi poochha jayega.": "Turn off PIN Lock? After this, the app will not ask for a PIN when it opens.",
  "PIN Lock band karein ya naya PIN set karein?": "Turn off PIN Lock or set a new PIN?",
  "PIN Lock set ho gaya. App agli dafa khulte hi PIN poochhega — aur Account se abhi bhi lock kar sakte hain.": "PIN Lock is set. The app will ask for the PIN next time it opens — and you can also lock it now from Account.",
  "PIN band karein": "Turn off PIN",
  "PIN change ho gaya. App agli dafa khulte hi PIN poochhega.": "PIN changed. The app will ask for the PIN next time it opens.",
  "PIN dobara likhein:": "Enter the PIN again:",
  "PIN reset karne ke liye logout hona parega. Dobara login karne ke baad PIN dobara set kar sakte hain. Aap ka hisaab account mein mehfooz hai.": "To reset the PIN you must be logged out. After logging in again you can set the PIN again. Your ledger is safe in your account.",
  "PIN sirf 4 digits ka hota hai (jaise 1234):": "PIN is only 4 digits (like 1234):",
  "Pakka save karein?": "Save for sure?",
  "Password badal gaya — naye password se login karein.": "Password changed — log in with the new password.",
  "Password badal gaya — user naye password se login kar sakta hai.": "Password changed — the user can now log in with the new password.",
  "Password kam az kam 10 characters ka hona chahiye.": "Password must be at least 10 characters.",
  "Password nahi badla — dobara try karein.": "Password was not changed — please try again.",
  "Password save nahi hua.": "Password was not saved.",
  "Password save nahi hua. Sirf group owner change kar sakta hai.": "Password was not saved. Only the group owner can change it.",
  "Pehle bachat goal set karein (naam + target).": "First set a savings goal (name + target).",
  "Pehle dost chunein.": "First choose a friend.",
  "Personal Hisaab": "Personal Ledger",
  "Personal hisaab": "Personal ledger",
  "Phone mein jagah kam hai. Kuch space khaali karke dobara try karein.": "There is little space on the phone. Free up some space and try again.",
  "Photo 8MB se chhoti honi chahiye.": "Photo must be smaller than 8MB.",
  "Photo upload nahi hui — dobara try karein.": "Photo was not uploaded — please try again.",
  "Pichhle mahine ka koi record nahi.": "No record from last month.",
  "Profile nahi mila": "Profile not found",
  "Profile save ho gaya! ✓": "Profile saved! ✓",
  "Profile save ho rahi hai…": "Profile is saving…",
  "Profile save nahi hui — dobara try karein.": "Profile was not saved — please try again.",
  "Profit & loss — product ke hisaab se": "Profit & loss — by product",
  "Purchase report — product ke hisaab se": "Purchase report — by product",
  "Push service se rabta nahi ho raha (Google push service) — purani subscription saaf karke dobara try kiya, phir bhi nahi bani. Chrome mein kholein (WhatsApp/Facebook ke andar wale browser se nahi), phone restart karein aur Google Play Services update check karein, phir dobara try karein.": "No connection to the push service (Google push service) — the old subscription was cleared and retried, but it still was not created. Open it in Chrome (not the browser inside WhatsApp/Facebook), restart the phone and check for a Google Play Services update, then try again.",
  "Raqam": "Amount",
  "Raqam 0 se zyada honi chahiye.": "Amount must be greater than 0.",
  "Raqam Rs 10,000,000 se zyada nahi ho sakti.": "Amount cannot be more than Rs 10,000,000.",
  "Raqam poore rupay mein (zyada se zyada Rs 10,000,000), note 500 harf tak, aur date sahi likhein.": "Enter the amount in whole rupees (maximum Rs 10,000,000), note up to 500 characters, and a correct date.",
  "Raqam set ho gayi!": "Amount set!",
  "Raqam set nahi hui — dobara try karein.": "Amount was not set — please try again.",
  "Record delete ho gaya.": "Record deleted.",
  "Record delete nahi ho saka. Dobara try karein.": "Record could not be deleted. Please try again.",
  "Record hamesha ke liye delete ho gaya.": "Record permanently deleted.",
  "Record hataya nahi gaya": "Record was not removed",
  "Record history se hide ho gaya — total aur friend balance same hain.": "Record hidden from history — total and friend balance are the same.",
  "Record history se hide ho gaya. Balance par koi asar nahi padega.": "Record hidden from history. The balance will not be affected.",
  "Record save ho gaya, lekin recurring rule save nahi hua — dobara try karein.": "Record saved, but the recurring rule was not saved — please try again.",
  "Record save ho gaya. Internet aate hi update ho jayega.": "Record saved. It will update when the internet returns.",
  "Record save nahi hua": "Record was not saved",
  "Record save nahi hua — app band karke dobara kholen, phir try karein.": "Record was not saved — close and reopen the app, then try again.",
  "Record update ho gaya.": "Record updated.",
  "Record update nahi ho saka. Dobara try karein.": "Record could not be updated. Please try again.",
  "Record wapas nahi aa saka. Dobara try karein.": "Record could not be brought back. Please try again.",
  "Records load nahi hue — refresh karein.": "Records did not load — please refresh.",
  "Records update nahi ho sake. Dobara login karke try karein.": "Records could not be updated. Log in again and try.",
  "Recurring dobara on ho gaya.": "Recurring is on again.",
  "Recurring hataya nahi gaya — dobara try karein.": "Recurring was not removed — please try again.",
  "Recurring pause ho gaya — agla record nahi banega.": "Recurring paused — the next record will not be created.",
  "Registered user ka valid email likhein.": "Enter a registered user's valid email.",
  "Remove karein": "Remove",
  "Request owner ko bhej di gayi hai. Approval ke baad group aapki list mein aa jayega.": "Request sent to the owner. After approval the group will appear in your list.",
  "Request submit nahi hui. Internet check karein.": "Request was not submitted. Check your internet.",
  "Request update nahi hui.": "Request was not updated.",
  "Reset link bhej diya — apna inbox (aur spam/junk bhi) check karein.": "Reset link sent — check your inbox (and spam/junk too).",
  "Restore ho gaya: ": "Restored: ",
  "Restore nahi ho saka — internet check karke dobara koshish karein.": "Could not restore — check your internet and try again.",
  "Role update nahi hua — owner/admin permission check karein.": "Role was not updated — check owner/admin permission.",
  "Rozmarra ka Hisaab": "Daily Ledger",
  "Sab barabar — kisi par koi udhaar nahi bana.": "All equal — no one owes anything.",
  "Sahi amount likhein (0 se zyada).": "Enter a correct amount (greater than 0).",
  "Sahi budget likhein (0 ya zyada).": "Enter a correct budget (0 or more).",
  "Sahi email likhein.": "Enter a correct email.",
  "Sahi limit likhein (0 ya zyada).": "Enter a correct limit (0 or more).",
  "Sahi phone number likhein (example: 0300 1234567).": "Enter a correct phone number (example: 0300 1234567).",
  "Sahi target likhein (0 se zyada).": "Enter a correct target (greater than 0).",
  "Sales report — product ke hisaab se": "Sales report — by product",
  "Service worker ready nahi hua — app band kar ke dobara kholein, phir try karein.": "Service worker did not start — close and reopen the app, then try again.",
  "Session khatam ho gaya — dobara login karein.": "Session has ended — please log in again.",
  "Shukriya! Aap ki rating save ho gayi — aap ki rai se Easy Khata behtar hoga.": "Thank you! Your rating has been saved — your feedback will make Easy Khata better.",
  "Shukriya! ★★★★★\n\nAap ko Easy Khata pasand aaya — kya aap ise doston ke saath share karna chahenge?": "Thank you! ★★★★★\n\nYou liked Easy Khata — would you like to share it with friends?",
  "Shuru se": "From the start",
  "Sirf admin user bana sakta hai.": "Only an admin can create a user.",
  "Subscription nahi bani": "Subscription was not created",
  "Supabase server: check ho raha hai…": "Supabase server: checking…",
  "Tabdeeli save ho gayi. Internet aate hi update ho jayegi.": "Change saved. It will update when the internet returns.",
  "Tabdeeli save nahi hui": "Change was not saved",
  "Tareekh likhein.": "Enter a date.",
  "Tayyar ho raha hai…": "Getting ready…",
  "Text copy ho gaya — WhatsApp ya kisi bhi app mein paste karein.": "Text copied — paste it in WhatsApp or any app.",
  "Thori der ruk kar dobara try karein.": "Wait a little and try again.",
  "Update nahi hua — dobara try karein.": "Was not updated — please try again.",
  "User block ho gaya — ab login nahi kar sakega.": "User blocked — they will not be able to log in now.",
  "User deactivate ho gaya. Un ka ledger data mehfooz hai.": "User deactivated. Their ledger data is safe.",
  "User delete nahi hua — dobara try karein.": "User was not deleted — please try again.",
  "User group mein add ho gaya.": "User added to the group.",
  "Ye user pehle se is group ka member hai.": "This user is already a member of this group.",
  "Ye user blocked hai — pehle unblock karein, phir add karein.": "This user is blocked — unblock them first, then add.",
  "Is email ka Easy Khata account nahi mila. Email ki spelling check karein — aur user ko kahein Easy Khata mein isi email se account bana kar aik dafa login kare, phir add karein. Doosri app par bana account yahan nahi chalta.": "No Easy Khata account was found for this email. Check the spelling — and ask the user to create an account in Easy Khata with this email and log in once, then add them. An account made in another app does not work here.",
  "Member add ho gaya!": "Member added!",
  "🔐 Password laga hua hai — naya likh kar badal sakte hain.": "🔐 A password is set — type a new one to change it.",
  "🔓 Abhi password nahi laga — neeche naya password likh kar laga dein.": "🔓 No password is set yet — type a new password below to set one.",
  "Group password badal gaya — purana password ab nahi chalega.": "Group password changed — the old password will no longer work.",
  "Password badal gaya!": "Password changed!",
  "Purana password band ho gaya hai. Naya password sirf un doston ko dein jin ko join karwana hai.": "The old password has stopped working. Give the new password only to friends you want to let join.",
  "User nahi bana — dobara try karein.": "User was not created — please try again.",
  "User unblock ho gaya.": "User unblocked.",
  "User update ho gaya.": "User updated.",
  "Username 3–30 harf ka ho — sirf harf, number, _ aur . chalenge.": "Username must be 3–30 characters — only letters, numbers, _ and . are allowed.",
  "Username ya password sahi nahi.": "Username or password is incorrect.",
  "Users load nahi hue (": "Users did not load (",
  "Valid email address likhein.": "Enter a valid email address.",
  "WhatsApp khul raha hai — agar na khule to text copy hai, WhatsApp mein paste karein.": "WhatsApp is opening — if it does not open, the text is copied, paste it in WhatsApp.",
  "Ye email pehle se registered hai.": "This email is already registered.",
  "Ye file Easy Khata ka backup nahi hai.": "This file is not an Easy Khata backup.",
  "Ye file Easy Khata ka backup nahi lagti — JSON nahi hai.": "This file does not look like an Easy Khata backup — it is not JSON.",
  "Ye number pehle se aap ke contacts mein hai (": "This number is already in your contacts (",
  "Ye number pehle se app par hai (": "This number is already on the app (",
  "Ye record dono users ki history se hamesha ke liye delete ho jayega. Isay wapas nahi la sakenge. Kya aap jari rakhna chahte hain?": "This record will be permanently deleted from both users' history. You will not be able to bring it back. Do you want to continue?",
  "Ye record locked hai — settled history ko edit/delete nahi kar sakte.": "This record is locked — settled history cannot be edited/deleted.",
  "Ye record sirf history se hide hoga. Aapka total balance aur dost ki list ka balance bilkul change nahi hoga. Doosre dost ko bhi koi fark nahi parega.": "This record will only be hidden from history. Your total balance and the friend list balance will not change at all. The other friend will also not be affected.",
  "Ye repeat band ho jayega — ": "This repeat will stop — ",
  "Ye username kisi aur ne liya hua hai — koi aur chunein.": "This username is taken by someone else — choose another.",
  "change / band": "change / off",
  "✓ Download ho gaya": "✓ Downloaded",
  "Aaj koi transaction nahi.": "No transactions today.",
  "Aamdani": "Income",
  "Excel download": "Download Excel",
  "Mera Personal Hisaab dekhein": "View my Personal Ledger",
  "  ·  Tayyar: ": "  ·  Ready: ",
  "\">Naam set karein</button>": "\">Set name</button>",
  ") mein aap ka koi record nahi — report banane ke liye kuch nahi.</p>": ") you have no record — nothing to make a report from.</p>",
  "</strong><small>Har record ki average</small></div>": "</strong><small>Average of every record</small></div>",
  "<div class=\"cd-empty\">Koi option nahi</div>": "<div class=\"cd-empty\">No options</div>",
  "<div class=\"khata-insight-cell\"><span>Aosat raqam</span><strong>": "<div class=\"khata-insight-cell\"><span>Average amount</span><strong>",
  "<div class=\"khata-insight-cell\"><span>Sab se bara record</span><strong>": "<div class=\"khata-insight-cell\"><span>Largest record</span><strong>",
  "<div class=\"khata-insight-cell\"><span>Sab se zyada len-den</span><strong>": "<div class=\"khata-insight-cell\"><span>Most transactions</span><strong>",
  "<div class=\"khata-stat-cell is-given\"><span>Diye</span><strong>": "<div class=\"khata-stat-cell is-given\"><span>Gave</span><strong>",
  "<div class=\"khata-stat-cell is-taken\"><span>Liye</span><strong>": "<div class=\"khata-stat-cell is-taken\"><span>Took</span><strong>",
  "<div class=\"khata-stat-head\"><span class=\"khata-stat-icon\" aria-hidden=\"true\">📅</span><div><strong>Is mahine ka hisaab</strong><small>": "<div class=\"khata-stat-head\"><span class=\"khata-stat-icon\" aria-hidden=\"true\">📅</span><div><strong>This month's ledger</strong><small>",
  "<div class=\"khata-stat-head\"><span class=\"khata-stat-icon\" aria-hidden=\"true\">📊</span><div><strong>Hisaab ki jhalak</strong><small>Aap ke tamam records</small></div></div>": "<div class=\"khata-stat-head\"><span class=\"khata-stat-icon\" aria-hidden=\"true\">📊</span><div><strong>Ledger at a glance</strong><small>All your records</small></div></div>",
  "<div class=\"rec-empty\"><div class=\"rec-empty-ico\">🔁</div><strong>Abhi koi recurring record nahi</strong><p class=\"muted\">Naya record save karte waqt “Har dafa repeat karein” tick karein — phir har mahina ya har hafta record khud ban jayega.</p><button class=\"btn btn-primary\" type=\"button\" data-rec-new>➕ Naya record banayein</button></div>": "<div class=\"rec-empty\"><div class=\"rec-empty-ico\">🔁</div><strong>No recurring records yet</strong><p class=\"muted\">When saving a new record, tick “Repeat every time” — then the record will be created automatically every month or every week.</p><button class=\"btn btn-primary\" type=\"button\" data-rec-new>➕ Create a new record</button></div>",
  "<div class=\"sum-card net\"><span class=\"sum-label\">Net (diye − liye)</span><strong>": "<div class=\"sum-card net\"><span class=\"sum-label\">Net (gave − took)</span><strong>",
  "<div class=\"sum-card\"><span class=\"sum-label\">Diye</span><strong>": "<div class=\"sum-card\"><span class=\"sum-label\">Gave</span><strong>",
  "<div class=\"sum-card\"><span class=\"sum-label\">Liye</span><strong>": "<div class=\"sum-card\"><span class=\"sum-label\">Took</span><strong>",
  "<option value=\"\">(koi dost nahi)</option>": "<option value=\"\">(no friend)</option>",
  "<p class=\"budget-alert ok\">Budget ke andar hain.</p>": "<p class=\"budget-alert ok\">You are within budget.</p>",
  "<p class=\"community-empty\">Group list load nahi hui. Internet check karein.</p>": "<p class=\"community-empty\">Group list did not load. Check your internet.</p>",
  "<p class=\"community-empty\">Group list nahi khul saki. Internet check karke dobara try karein.</p>": "<p class=\"community-empty\">Group list could not open. Check your internet and try again.</p>",
  "<p class=\"community-empty\">Members load nahi ho sake.</p>": "<p class=\"community-empty\">Members could not load.</p>",
  "<p class=\"community-empty\">Requests load nahi ho sakin.</p>": "<p class=\"community-empty\">Requests could not load.</p>",
  "<p class=\"empty\">Abhi chart ke liye data nahi.</p>": "<p class=\"empty\">No data for the chart yet.</p>",
  "<p class=\"empty\">Groups load nahi ho sakin. Refresh karein.</p>": "<p class=\"empty\">Groups could not load. Please refresh.</p>",
  "<p class=\"empty\">Is filter ke mutabiq koi user nahi mila.</p>": "<p class=\"empty\">No user matched this filter.</p>",
  "<p class=\"empty\">Is naam ka koi dost nahi mila.</p>": "<p class=\"empty\">No friend with this name was found.</p>",
  "<p class=\"empty\">Is search/filter se koi record nahi mila.</p>": "<p class=\"empty\">No record matched this search/filter.</p>",
  "<p class=\"empty\">Is user ka koi record nahi.</p>": "<p class=\"empty\">This user has no records.</p>",
  "<p class=\"empty\">Koi group member nahi mila.</p>": "<p class=\"empty\">No group member found.</p>",
  "<p class=\"empty\">Koi group nahi mila.</p>": "<p class=\"empty\">No group found.</p>",
  "<p class=\"empty\">Koi hidden record nahi.</p>": "<p class=\"empty\">No hidden records.</p>",
  "<p class=\"empty\">Members load nahi ho sake.</p>": "<p class=\"empty\">Members could not load.</p>",
  "<p class=\"empty\">Monthly budget set nahi hai — upar amount likh kar Save karein.</p>": "<p class=\"empty\">Monthly budget is not set — enter an amount above and save.</p>",
  "<p class=\"muted\">Diye ": "<p class=\"muted\">Gave ",
  "<p class=\"muted\">Groups load ho rahe hain…</p>": "<p class=\"muted\">Groups are loading…</p>",
  "<p class=\"muted\">Is din koi record nahi.</p>": "<p class=\"muted\">No record on this day.</p>",
  "<p class=\"muted\">Kisi din par tap karein — us din ke records yahan dikhenge.</p>": "<p class=\"muted\">Tap a day — that day's records will appear here.</p>",
  "<p class=\"muted\">Members load ho rahe hain…</p>": "<p class=\"muted\">Members are loading…</p>",
  "<p class=\"muted\">PDF tayyar hai — Download dabayein.</p>": "<p class=\"muted\">PDF is ready — tap Download.</p>",
  "<p class=\"muted\">PDF tayyar ho raha hai…</p>": "<p class=\"muted\">PDF is being prepared…</p>",
  "<p class=\"muted\">Pichhle mahine (": "<p class=\"muted\">Last month (",
  "<p class=\"muted\">Requests load ho rahi hain…</p>": "<p class=\"muted\">Requests are loading…</p>",
  "Password kam se kam 8 harf ka ho.": "Password must be at least 8 characters.",
  "Confirm": "Confirm",
  "Contact name": "Contact name",
  "Enter details": "Enter details",
  "Largest amounts first": "Largest amounts first",
  "Latest first": "Latest first",
  "OK": "OK",
  "Today's transactions": "Today's transactions",
  "Unknown": "Unknown",
  "Password kam az kam 10 characters ka rakhein.": "Keep the password at least 10 characters.",
  "🔗 Member invite link — password lazmi": "🔗 Member invite link — password required",
  "Ye link koi bhi member bhej sakta hai. Link kholne wale ko group password likhna hoga, phir join request owner/admin ke paas jayegi.": "Any member can send this link. Whoever opens it must enter the group password, then the join request goes to the owner/admin.",
  "🔗 Member link copy": "🔗 Copy member link",
  "💬 WhatsApp par bhejein": "💬 Send on WhatsApp",
  "sirf admin": "admin only",
  "👑 Admin invite link — password nahi": "👑 Admin invite link — no password",
  "Sirf owner/admin ye link bana sakta hai. Link sirf usi email ke liye hai jo neeche likhein ge, 7 din valid hai aur aik dafa use hoga. User login/signup karke bina group password seedha member ban jayega.": "Only the owner/admin can create this link. It works only for the email you enter below, is valid for 7 days and can be used once. After login/signup the user becomes a member directly, without the group password.",
  "👑 Admin link banayein": "👑 Create admin link",
  "Copy karein": "Copy",
  "Copied": "Copied",
  "Member link (password lazmi)": "Member link (password required)",
  "Admin link (password nahi)": "Admin link (no password)",
  "Member link copy ho gaya. Link kholne wale ko group password likhna hoga, phir join request jayegi.": "Member link copied. Whoever opens it must enter the group password, then the join request will be sent.",
  "Member link copy ho gaya!": "Member link copied!",
  "Password lazmi hoga.": "Password will be required.",
  "Member link: ": "Member link: ",
  "Assalam-o-Alaikum! Easy Khata par hamare group mein join karein. Link khol kar group password likhein aur join request bhejein:": "Assalam-o-Alaikum! Join our group on Easy Khata. Open the link, enter the group password and send the join request:",
  "Sirf ": "Only for ",
  " ke liye · aik dafa use hoga · expiry: ": " · single use · expiry: ",
  " · naya link banane ke liye dobara Admin link banayein dabayein.": " · tap Create admin link again to make a new link.",
  "Admin invite link nahi bana. Sirf group owner/admin ye link bana sakta hai.": "Admin invite link was not created. Only the group owner/admin can create this link.",
  "Admin invite link nahi bana. Dobara try karein.": "Admin invite link was not created. Please try again.",
  "Admin invite link copy ho gaya — bina group password, sirf ": "Admin invite link copied — no group password, only for ",
  " ke liye, 7 din valid.": ", valid for 7 days.",
  "Admin invite link tayyar hai — neeche se copy karein.": "Admin invite link is ready — copy it below.",
  "Admin invite link tayyar!": "Admin invite link ready!",
  " · bina group password · 7 din valid": " · no group password · valid 7 days",
  "Admin invite link nahi bana.": "Admin invite link was not created.",
  "Admin invite accept nahi hua. Wohi email se login karein jis par invite bheja gaya tha — link 7 din valid aur aik dafa use hota hai.": "Admin invite was not accepted. Log in with the same email the invite was sent to — the link is valid for 7 days and can be used once.",
  "Group join ho gaya!": "Group joined!",
  "Admin invite se bina group password member ban gaye hain.": "You became a member through the admin invite, without the group password.",
  "Group username set nahi hai.": "Group username is not set.",
  "Member link copy ho gaya — link kholne wale ko group password likhna hoga.": "Member link copied — whoever opens it must enter the group password.",
  "Admin link ke liye pehle user ka email upar wale box mein likhein.": "For the admin link, first enter the user's email in the box above.",
  "Admin invite link nahi bana. Ye link sirf group owner/admin bana sakta hai — agar aap is group ke owner/admin nahi, to pehle khud ko member add karein ya group owner se link banwayein.": "Admin invite link was not created. Only the group owner/admin can create it — if you are not this group's owner/admin, add yourself as a member first or ask the group owner to create the link.",
  " ke liye, 7 din valid, aik dafa use hoga.": ", valid for 7 days, single use.",
  "Admin invite link: ": "Admin invite link: ",
  "Connection issue — admin invite link nahi bana.": "Connection issue — the admin invite link was not created.",
  "Admin invite link copy ho gaya.": "Admin invite link copied.",
  "Assalam-o-Alaikum! Easy Khata par hamare group mein join karein. Ye admin invite hai — group password ki zaroorat nahi, bas isi email se login/signup karein:": "Assalam-o-Alaikum! Join our group on Easy Khata. This is an admin invite — no group password needed, just log in/sign up with this email:",

  " ko bhej dein.": " send it to them.",
  " ko ": " ",
  " ke saath ": " with ",
  " — kholein": " — open",
  " fail hue (shayad doosre account ka data ho).": " failed (may be another account's data).",
  "Muddat: ": "Period: ",
  " se ": " to ",
  "Tamam tareekhein": "All dates",
  "Muddat: Tamam tareekhein": "Period: All dates",
  "Recurring hatayein?": "Remove recurring?",
  "Hata dein": "Remove",
  "Internet check karein": "Check internet",
  "✕ Filter saaf karein": "✕ Clear filter",
  "Find & join": "Find & join",
  "Verify & request to join": "Verify & request to join",
  "<span class=\"p-limit-warn\">⚠️ Limit se zyada</span>": "<span class=\"p-limit-warn\">⚠️ Over the limit</span>",
  "<p class=\"budget-alert warn\">⚠️ Budget ka 80% kharch ho gaya — hoshiyar rahein.</p>": "<p class=\"budget-alert warn\">⚠️ 80% of the budget is spent — be careful.</p>",
    }
  };
  // v121: tr() — translation. Naam "tr" is liye ke "t" aksar local
  // variable hota hai (transaction, event target) aur shadow kar deta hai.
  // undefined check (not ||) — kuch English translations khaali string
  // hain (e.g. " tareekh" -> ""), aur "" falsy hota hai, is liye || galat
  // fallback deta. Missing key par Urdu text (key khud) wapas milta hai.
  function tr(key) {
    // v242 BUGFIX: tr() top-level par bhi chalta hai (guestMeName line
    // ~379, LOCK_MSG ~817) — I18N dictionary (line ~10453) us waqt bani
    // hi nahi hoti, I18N[lang] throw karta tha aur poora boot ruk jata
    // tha (v241 regression: login screen + "App start hone mein masla").
    // Dictionary tayyar na ho to key (Roman Urdu) wapas — applyLanguage
    // baad mein sahi zaban mein refresh kar deta hai.
    if (typeof I18N === "undefined" || !I18N) return key;
    var d = I18N[lang];
    if (d && d[key] !== undefined) return d[key];
    if (I18N.ur && I18N.ur[key] !== undefined) return I18N.ur[key];
    return key;
  }
  function peopleLabelText() { return tr(dukaanMode ? "customers" : "friends"); }
  // v121: FULL-APP language switch — static text (data-i18n), placeholders,
  // titles aur aria-labels bhi translate karo; phir dynamic content dobara
  // render karo taake JS se bane labels/messages bhi badal jayen.
  // v121: textContent = translation child elements (badges, counts, "Optional"
  // spans) ko bhi mita deta hai — e.g. Pending-join-requests h3 ke andar
  // communityRequestsCount span. Sirf direct text nodes badlo, children salamat.
  function setI18nText(el, text) {
    var nodes = [];
    for (var i = 0; i < el.childNodes.length; i++) {
      if (el.childNodes[i].nodeType === 3) nodes.push(el.childNodes[i]);
    }
    if (!nodes.length) { el.textContent = text; return; }
    var tail = "";
    var m = (nodes[0].nodeValue || "").match(/\s+$/);
    if (m) tail = m[0];
    nodes[0].nodeValue = text + tail;
    for (var j = 1; j < nodes.length; j++) nodes[j].nodeValue = "";
  }
  function applyLanguage() {
    document.querySelectorAll("[data-i18n]").forEach(function (el) { setI18nText(el, tr(el.getAttribute("data-i18n"))); });
    document.querySelectorAll("[data-i18n-ph]").forEach(function (el) { el.setAttribute("placeholder", tr(el.getAttribute("data-i18n-ph"))); });
    document.querySelectorAll("[data-i18n-title]").forEach(function (el) { el.setAttribute("title", tr(el.getAttribute("data-i18n-title"))); });
    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) { el.setAttribute("aria-label", tr(el.getAttribute("data-i18n-aria"))); });
    var lbl = $("peopleSectionLabel"); if (lbl) lbl.textContent = peopleLabelText();
    // v234: personal module dynamic hai (hero/sync/history JS se banta hai) —
    // zaban badle to dobara render karo, warna English mode mein Roman Urdu
    // hero/sync aur Urdu mode mein English toast mix ho jata tha. Purana
    // toast bhi saaf karo taake purani zaban ka message na rahe.
    try { var pm234 = $("personalMsg"); if (pm234) pm234.textContent = ""; if (typeof renderPersonal === "function") renderPersonal(); } catch (e) {}
    // v241 (Boss order: language all over app aik sath): khule hue
    // modules/dialogs bhi bina refresh nayi zaban mein — wizard card,
    // category dropdowns, business/admin dynamic lists.
    try { if (typeof wizardOpen !== "undefined" && wizardOpen) renderWizardCard(); } catch (e) {}
    try { if (typeof fillPersonalCategories === "function") fillPersonalCategories(); } catch (e) {}
    try { if (typeof renderBusiness === "function") renderBusiness(); } catch (e) {}
    try { if (typeof renderAdminDashboard === "function" && typeof currentView !== "undefined" && currentView === "admin") renderAdminDashboard(); } catch (e) {}
    // v242: boot par dictionary se pehle bane hue labels nayi zaban mein.
    try { LOCK_MSG = tr("Ye record locked hai — settled history ko edit/delete nahi kar sakte."); } catch (e) {}
    try { if (guestMeName === "Aap" || guestMeName === "You") guestMeName = tr("Aap"); } catch (e) {}
    renderAcctLang(); // v123: Account Language row ki value update karein (header button hata diya gaya)
    renderOffline(); // v136: badge ka text wapas sahi state par lao (data-i18n ne "Offline" likh diya hota hai)
    if (typeof lastMapPinCount === "number" && lastMapPinCount >= 0) renderMapCount(lastMapPinCount); // v142: map count bhi nayi zaban mein
  }
  // v123: Account Language row ki value — zaban ka naam (proper name, translate nahi hota).
  function renderAcctLang() {
    var v = $("acctLangValue"); if (v) v.textContent = lang === "ur" ? "Roman Urdu" : "English";
  }
  // v124/v125: tool modals (Diary + Household + Due + Budget + Goal) — aik waqt
  // mein sirf aik khulta hai; app-dialog-overlay pattern (body.dialog-open =
  // background scroll band). dialog-open sirf tab hat-ta hai jab koi overlay khula na ho.
  var TOOL_MODALS = ["diaryModal", "householdModal", "dueModal", "budgetModal", "goalModal"]; // v229: personal ab full module hai, modal nahi
  function openToolModal(id) {
    TOOL_MODALS.forEach(function (x) { var m = $(x); if (m && x !== id) m.hidden = true; });
    var m = $(id); if (!m) return;
    var wasHidden = m.hidden;
    m.hidden = false;
    document.body.classList.add("dialog-open");
    if (wasHidden) backPush({ kind: "modal", id: id }); // v213: back par modal band ho
  }
  function closeToolModals() {
    backRemoveKind("modal"); // v213: UI se band ho to back level bhi hatao
    TOOL_MODALS.forEach(function (x) { var m = $(x); if (m) m.hidden = true; });
    if (!document.querySelector(".app-dialog-overlay:not([hidden])")) document.body.classList.remove("dialog-open");
  }
  // v124: Diary button → diary modal card kholein (inline card hata diya gaya).
  function jumpToDiary() { openToolModal("diaryModal"); renderDiary(); } // taaza calendar
  function closeDiaryModal() { closeToolModals(); }
  // v125: baaki tools — kholne se pehle taaza render.
  function jumpToHousehold() { renderHousehold(); openToolModal("householdModal"); }
  function jumpToDue() { renderDueSoon(); openToolModal("dueModal"); }
  function jumpToBudget() { renderBudget(); openToolModal("budgetModal"); }
  function jumpToGoal() { renderSavingsGoal(); openToolModal("goalModal"); }
  function jumpToPersonal() { personalMonth = todayLocal().slice(0, 7); showPersonalTab("dash"); showView("personal"); runPersonalDupCleanupLocal(); runPersonalBackfill(); } // v229 module + v238 auto-backfill (andar sync bhi) + v246 guest duplicate cleanup

  /* ---------- v208: first-time onboarding wizard ----------
     Naya user pehli dafa app khole to har feature ka chhota card, aik aik
     kar ke (Boss order 13:41 PKT 4 Dec 2026). Cards sirf ASLI features ke
     hain (code se verify — neeche list). Compact overlay: aik icon, aik
     chhota title, aik-do lines; Back / Next / Skip / dots / counter;
     aakhri card par Next = tr("Shuru karein"). Dono zabanein tr() se (Roman
     Urdu + English), dono themes CSS tokens se.
     RULES: (1) sirf tab khulta hai jab wizard flag na ho AUR koi dost/
     record na ho — purana user kabhi interrupt nahi hota; (2) Skip ya
     tr("Shuru karein") flag hamesha ke liye set karta hai; (3) drawer
     (☰ → Tools → App ka taaruf) se dobara khul sakta hai, flag ke bawajood;
     (4) wizard ki koi bhi ghalti app ko kabhi nahi torti — boot check
     try/catch mein hai, aur open/close bhi. */
  var WIZARD_KEY = "easykhata_wizard_seen_v1";
  // v210: wizard card icons — har card mein us feature ka ASLI icon (app ke
  // apne UI se, wohi jo user ko app mein nazar aata hai). App ki icon
  // language zyada tar emoji hai (mi-ico / nav-ico / da-ico) + aik SVG
  // (balance eye) — is liye zyada cards mein emoji wahi hai jo UI mein hai.
  // Badle gaye 7: (2) 👥 -> 👤 "Naya dost" panel ka avatar; (3) ✍️ -> ＋
  // Quick Entry form ka mark; (4) 💰 -> eye-open SVG (balanceEyeBtn ka
  // asli SVG — card aankh wale button ke baare mein hai); (6) ✅ -> ✓
  // detailSettleBtn ka da-ico; (11) 🧰 -> 📅 pehla tool (Diary — 5 tools
  // ke apne icons 📅🏠⏰💰🎯 hain, aik tile mein sab nahi aate);
  // (15) 📷 -> 🪪 "Mera Khata Card" heading ka icon (QR 📷 us ka
  // sub-action hai); (17) ⚙️ -> 🔒 PIN Lock (drawer Settings ka koi gear
  // nahi — ⚙️ sirf Business Setup tab mein hai). (19) 🚀 waisa hi hai —
  // aakhri card koi feature nahi, is liye us ka koi asli feature icon hai
  // hi nahi. Baaki 11 cards ke icon pehle se hi UI se milte thay.
  // v210: eye SVG — balanceEyeBtn (index.html) ka eye-open, wohi markup.
  var WIZARD_EYE_ICON = '<svg class="eye-open" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  var wizardCards = [
    { icon: "👋", title: "Easy Khata mein khush aamdeed", body: "Doston ke saath khane aur udhaar ka hisaab — sab kuch aik jagah, aasan aur mehfooz." },
    { icon: "👤", title: "Dost add karein", body: "Neeche se dost ka naam likhein aur save karein. Dost ko dhoondhne ke liye search bhi hai." },
    { icon: "＋", title: "Record likhein — Diye / Liye", body: "Jab paise dein to 'Mainey Diye', jab lein to 'Mainey Liye' — raqam, tareekh aur bill ki photo bhi laga sakte hain." },
    { icon: WIZARD_EYE_ICON, title: "Total Balance — aankh se chhupayein", body: "Upar dono cardon mein lene aur dene ka total dikhta hai. Aankh wala button dabayein to raqam chhup jati hai." },
    { icon: "📒", title: "Dost ka poora hisaab", body: "Dost par tap karein — us ki poori history, aakhri len-den aur total balance dikhega." },
    { icon: "✓", title: "Hisaab barabar karein", body: "Jab hisaab clear ho jaye to 'Hisaab barabar' dabayein — balance zero ho jata hai, history mehfooz rehti hai." },
    { icon: "🟢", title: "JazzCash / Easypaisa se settle karein", body: "Dost ke detail mein JazzCash ya Easypaisa chun kar seedha payment karein." },
    { icon: "🔔", title: "Yaad dilayein", body: "Dost ke profile par ghanti dabayein to use yaad-dihani jati hai. Auto yaad-dihani har subah khud bhi bhejti hai." },
    { icon: "🔔", title: "Notifications", body: "Drawer (☰) se Notifications kholein — saari yaad-dihaniyan aur updates aik jagah milengi." },
    { icon: "🗺️", title: "Map — dost kahan hain", body: "Neeche Map tab se doston ki location dekhein. Apni location share karein to aap ka pin bhi dikhega." },
    { icon: "📅", title: "Tools — Diary, Ghar, Due, Budget, Goal", body: "Kharcha Diary, Ghar ka kharcha, Due-soon, Monthly Budget aur Bachat Goal — sab home screen par hain." },
    { icon: "🔁", title: "Recurring records", body: "Har mahina ya har hafta aane wala kharcha aik dafa set karein — record khud ban jayega." },
    { icon: "📄", title: "Reports — PDF aur Excel", body: "Monthly report, PDF Report aur Excel download karein — poora hisaab aik file mein." },
    { icon: "💾", title: "Backup aur Restore", body: "Apna hisaab CSV ya JSON mein backup karein, aur kabhi bhi wapas layein — data kabhi nahi khoyega." },
    { icon: "🪪", title: "Khata Card aur QR", body: "Account se apna Khata Card aur QR dikhayein — dost scan karein aur seedha aap se jud jayein." },
    { icon: "🏪", title: "Dukaan mode aur Business", body: "Dukaan chalate hain? Dukaan mode aur Business se products, stock, sale aur khareed ka hisaab rakhein." },
    { icon: "🔒", title: "Settings — PIN, Theme, Language", body: "Drawer (☰) se PIN Lock lagayein, Light/Dark theme aur Roman Urdu / English badlein." },
    { icon: "☁️", title: "Guest ya Account — aap ki marzi", body: "Bina login ke bhi chala sakte hain. Account banayein to hisaab cloud mein mehfooz ho jata hai." },
    { icon: "🚀", title: "Bas! Ab shuru karein", body: "Aap tayyar hain — pehla dost add karein aur apna hisaab shuru karein." }
  ];
  var wizardIndex = 0;
  var wizardOpen = false;
  var wizardChecked = false; // aik page load mein sirf aik dafa check
  var wizardDataReady = false; // data load ho gaya (guest sync / cache / server fetch)
  function wizardSeen() { try { return window.localStorage.getItem(WIZARD_KEY) === "1"; } catch (e) { return false; } }
  function wizardMarkSeen() { try { window.localStorage.setItem(WIZARD_KEY, "1"); } catch (e) {} }
  function wizardHasData() { return (myContacts && myContacts.length > 0) || (txns && txns.length > 0); }
  function maybeShowWizard() {
    try {
      if (wizardChecked) return;
      if (!wizardDataReady) return; // data abhi load nahi hua — agle renderAll par dobara check
      wizardChecked = true;
      if (wizardSeen()) return;
      if (wizardHasData()) return; // purana user — kabhi interrupt nahi
      var shell = $("appShell"); if (!shell || shell.hidden) return;
      var pin = $("pinLockOverlay"); if (pin && !pin.hidden) return; // lock khula ho to wizard nahi
      openWizard();
    } catch (e) {}
  }
  function renderWizardCard() {
    var c = wizardCards[wizardIndex]; if (!c) return;
    var ic = $("wizardIcon"); if (ic) ic.innerHTML = c.icon; // v210: icon HTML hai (eye SVG) — saare icon strings apne code ke static literals hain, koi user input nahi
    var t = $("wizardTitle"); if (t) t.textContent = tr(c.title);
    var b = $("wizardBody"); if (b) b.textContent = tr(c.body);
    var dots = $("wizardDots");
    if (dots) {
      var h = "";
      for (var i = 0; i < wizardCards.length; i++) h += '<span class="wizard-dot' + (i === wizardIndex ? " is-active" : "") + (i < wizardIndex ? " is-done" : "") + '"></span>';
      dots.innerHTML = h;
    }
    var cnt = $("wizardCount"); if (cnt) cnt.textContent = (wizardIndex + 1) + " / " + wizardCards.length;
    var back = $("wizardBackBtn"); if (back) back.hidden = wizardIndex === 0;
    var next = $("wizardNextBtn"); if (next) next.textContent = wizardIndex === wizardCards.length - 1 ? tr("Shuru karein") : tr("Agla");
    var skip = $("wizardSkipBtn"); if (skip) skip.hidden = wizardIndex === wizardCards.length - 1;
  }
  function openWizard() {
    try {
      var ov = $("wizardOverlay"); if (!ov) return;
      var wasOpen = wizardOpen;
      wizardIndex = 0; wizardOpen = true;
      renderWizardCard();
      ov.hidden = false;
      document.body.classList.add("dialog-open");
      if (!wasOpen) backPush({ kind: "wizard" }); // v213: back par wizard band / pehla card
    } catch (e) { wizardOpen = false; }
  }
  function closeWizard(markSeen) {
    try {
      backDropWizard(); // v213: UI se band ho (Skip/Shuru) to card level bhi hatao
      var ov = $("wizardOverlay"); if (ov) ov.hidden = true;
      wizardOpen = false;
      if (!document.querySelector(".app-dialog-overlay:not([hidden])")) document.body.classList.remove("dialog-open");
      if (markSeen) wizardMarkSeen();
    } catch (e) {}
  }
  function wizardNext() { if (wizardIndex >= wizardCards.length - 1) { closeWizard(true); return; } backPush({ kind: "wizardCard", index: wizardIndex }); wizardIndex++; renderWizardCard(); } // v213: har card aik back level
  function wizardBack() { appBack(); } // v213: wizard ka Back bhi system back jaisa (pehla card → wizard band)
  function toggleLanguage() {
    lang = lang === "ur" ? "en" : "ur";
    try { window.localStorage.setItem(LANG_KEY, lang); } catch (e) {}
    applyLanguage();
    // v122: Dukaan button/label/placeholder bhi nayi zaban mein — applyLanguage
    // button ko us ke data-i18n key ("Off") par set karta hai, jo mode ON ho to
    // ghalat hota hai; applyDukaanMode() (tr() wala) sahi state lagata hai.
    try { applyDukaanMode(); } catch (e) {}
    // v121: dynamic content (JS renders) bhi dobara banao — warna sirf static
    // labels badalte aur list/detail ke labels purani zaban mein rehte.
    try { renderAll(); } catch (e) {}
  }
  var shortcutHandled = false;
  function handleShortcutAction() {
    if (shortcutHandled) return;
    var action = null;
    try { action = new URLSearchParams(window.location.search).get("action"); } catch (e) {}
    if (!action) return;
    shortcutHandled = true;
    if (action === "add") {
      showView("khata");
      var card = $("txnFormCard");
      if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
      var amt = $("txnAmount");
      if (amt) setTimeout(function () { amt.focus({ preventScroll: true }); }, 400);
    } else if (action === "balance") {
      showView("khata");
      var people = $("peopleList"); // #peopleCard does not exist — boot-repro flags unknown ids
      if (people) people.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    try { window.history.replaceState(null, "", window.location.pathname); } catch (e) {}
  }

  /* ---------- v117: Bachat Goal + JazzCash/Easypaisa settle ---------- */
  function cleanSavingsGoal(g) {
    if (!g || typeof g !== "object") return null;
    var target = Number(g.target);
    if (!g.name || !isFinite(target) || target <= 0) return null;
    var contribs = Array.isArray(g.contributions) ? g.contributions.filter(function (c) {
      return c && isFinite(Number(c.amount)) && Number(c.amount) > 0;
    }).map(function (c) { return { id: String(c.id || newUuid()), amount: Math.round(Number(c.amount)), date: String(c.date || todayLocal()) }; }) : [];
    return { name: String(g.name), target: Math.round(target), contributions: contribs };
  }
  function getSavingsGoal() {
    if (guestMode) return savingsGoal;
    var p = myProfile();
    return cleanSavingsGoal(p && p.savings_goal);
  }
  function goalSavedTotal(goal) {
    if (!goal) return 0;
    var sum = 0;
    goal.contributions.forEach(function (c) { sum += Number(c.amount) || 0; });
    return sum;
  }
  function setGoalMsg(msg) { var el = $("goalMsg"); if (el) el.textContent = msg || ""; }
  function persistSavingsGoal(goal) {
    if (guestMode) {
      savingsGoal = goal;
      saveGuestStore();
      return Promise.resolve(true);
    }
    var me = myProfile(); if (!me) return Promise.resolve(false);
    var prev = me.savings_goal;
    me.savings_goal = goal;
    return sb("khata_profiles?id=eq." + encodeURIComponent(me.id), { method: "PATCH", prefer: "return=minimal", body: { savings_goal: goal } })
      .then(function (res) { if (!res.ok) { me.savings_goal = prev; return false; } return true; })
      .catch(function () { me.savings_goal = prev; return false; });
  }
  function renderSavingsGoal() {
    var body = $("goalBody"); if (!body) return;
    var goal = getSavingsGoal();
    if (!goal) { body.innerHTML = '<div class="tool-empty"><div class="tool-empty-icon">\uD83C\uDFAF</div><p>' + tr("Koi bachat goal set nahi hai — upar naam aur target likh kar Goal Save karein.") + '</p></div>'; return; }
    var saved = goalSavedTotal(goal);
    var pct = Math.round((saved / goal.target) * 100);
    var remaining = goal.target - saved;
    var doneHtml = saved >= goal.target
      ? '<p class="goal-done">' + tr("\uD83C\uDF89 Goal poora ho gaya — mubarak ho!") + '</p>'
      : '<p class="muted">Baqi: <strong>' + esc(fmtRs(remaining)) + '</strong> \u00B7 ' + goal.contributions.length + ' dafa bachat add ki</p>';
    body.innerHTML =
      '<div class="goal-head"><span class="goal-name">' + esc(goal.name) + '</span><span class="goal-pct">' + pct + '%</span></div>' +
      '<div class="budget-bar goal-bar"><i style="width:' + Math.min(pct, 100) + '%"></i></div>' +
      '<div class="goal-stats"><div class="goal-stat"><span>Bachat</span><strong>' + esc(fmtRs(saved)) + '</strong></div><div class="goal-stat"><span>Target</span><strong>' + esc(fmtRs(goal.target)) + '</strong></div></div>' +
      doneHtml;
  }
  function saveSavingsGoal() {
    var name = ($("goalNameInput").value || "").trim();
    var raw = ($("goalTargetInput").value || "").trim();
    var target = raw === "" ? NaN : Number(raw);
    if (!name) { setGoalMsg(tr("Goal ka naam likhein.")); return; }
    if (!isFinite(target) || target <= 0) { setGoalMsg(tr("Sahi target likhein (0 se zyada).")); return; }
    var prev = getSavingsGoal();
    var goal = { name: name, target: Math.round(target), contributions: prev ? prev.contributions : [] };
    persistSavingsGoal(goal).then(function (ok) {
      if (!ok) { setGoalMsg(tr("Goal save nahi ho saka. Dobara try karein.")); return; }
      renderSavingsGoal();
      setGoalMsg(tr("Bachat goal save ho gaya: ") + name + " — " + fmtRs(goal.target));
      confirmRecordSaved(tr("Bachat goal save ho gaya!"), name + " — " + fmtRs(goal.target));
    });
  }
  function addSavings() {
    var goal = getSavingsGoal();
    if (!goal) { setGoalMsg(tr("Pehle bachat goal set karein (naam + target).")); return; }
    var raw = ($("goalAddInput").value || "").trim();
    var amount = raw === "" ? NaN : Number(raw);
    if (!isFinite(amount) || amount <= 0) { setGoalMsg(tr("Sahi amount likhein (0 se zyada).")); return; }
    amount = Math.round(amount);
    var updated = { name: goal.name, target: goal.target, contributions: goal.contributions.concat([{ id: newUuid(), amount: amount, date: todayLocal() }]) };
    persistSavingsGoal(updated).then(function (ok) {
      if (!ok) { setGoalMsg(tr("Bachat add nahi ho saki. Dobara try karein.")); return; }
      $("goalAddInput").value = "";
      renderSavingsGoal();
      setGoalMsg("Rs " + amount.toLocaleString("en-PK") + tr(" bachat add ho gayi — total ") + fmtRs(goalSavedTotal(updated)) + " / " + fmtRs(updated.target));
      confirmRecordSaved(tr("Bachat add ho gayi!"), fmtRs(amount));
    });
  }
  function setDetailPayMsg(msg) { var el = $("detailPayMsg"); if (el) el.textContent = msg || ""; }
  function renderDetailPay() {
    var box = $("detailPayBox"); if (!box) return;
    var s = personStats(detailPersonId); // personStats (renderPersonDetail bhi yehi use karta hai)
    if (!s || !s.net) { box.hidden = true; return; }
    box.hidden = false;
    var name = "";
    myContacts.forEach(function (c) { if (c.id === detailPersonId || c.linked_profile_id === detailPersonId) name = c.name || ""; }); // v154: linked row bhi naam override deti hai
    if (!name) { profiles.forEach(function (p) { if (p.id === detailPersonId) name = p.name || ""; }); }
    var amount = Math.abs(s.net);
    $("detailPayText").textContent = name + ": " + fmtRs(amount) + " " + (s.net > 0 ? tr("lene hain") : tr("dene hain")) + " — " + tr("JazzCash ya Easypaisa se settle karein.");
  }
  function settleVia(app) {
    var s = personStats(detailPersonId); // personStats (renderPersonDetail bhi yehi use karta hai)
    if (!s || !s.net) { setDetailPayMsg(tr("Hisaab barabar hai — kuch dene/lene nahi.")); return; }
    var name = "", phone = "";
    myContacts.forEach(function (c) { if (c.id === detailPersonId || c.linked_profile_id === detailPersonId) { name = c.name || ""; phone = c.phone || ""; } }); // v154: linked row bhi
    profiles.forEach(function (p) { if (p.id === detailPersonId) { if (!name) name = p.name || ""; if (!phone) phone = p.phone || ""; } }); // v154: profile se khaali naam/phone bharo (linked row ka phone null hota hai)
    if (!phone) { setDetailPayMsg(tr("Is dost ka number nahi hai — pehle number add karein.")); return; }
    var fullAmount = roundRs(Math.abs(s.net)); // v209: poora rupee
    var iOwe = s.net < 0; // main dene wala hoon — payment ki direction (confirm par record ke liye)
    var dirWord = iOwe ? tr("diye") : tr("liye");
    var appName = app === "jazzcash" ? "JazzCash" : "Easypaisa";
    // v131 H3: partial payment — pehle pooch lo kitni raqam bheji. Poori raqam par
    // "Settled up" note (lock lagta hai); juzvi par saada note (baaki balance rehta hai).
    appPrompt(tr("Kitni raqam bheji? (Rs)"), String(fullAmount), { title: appName + " payment", inputType: "number" }).then(function (paid) {
      if (paid === null || paid === undefined || paid === "") return;
      var amount = roundRs(Number(paid)); // v209: decimal ho to poora rupee
      if (!(amount > 0) || amount > fullAmount) {
        setDetailPayMsg(tr("Raqam ghalat hai — 0 se zyada aur balance se zyada nahi honi chahiye."));
        return;
      }
      var isFull = amount === fullAmount;
      var text = fmtRs(amount) + " — " + (name || "") + " (" + phone + ") — Easy Khata settle (" + (iOwe ? tr("dene hain") : tr("lene hain")) + ")";
      var done = function (copied) {
        if (copied) setDetailPayMsg(appName + " " + tr("khul raha hai — amount aur number copy ho gaye. App mein paste kar dein (agar app na khule to khud khol kar paste karein)."));
        else setDetailPayMsg(appName + " " + tr("khul raha hai — copy nahi ho saka, amount aur number khud likh dein:") + " " + text);
        openAppLink((app === "jazzcash" ? "jazzcash://" : "easypaisa://"));
        // v130: payment confirm — record SIRF tab bane jab payment kamyab hua ho.
        // JazzCash/Easypaisa wapas koi jawab nahi dete, is liye user khud confirm
        // karta hai; Cancel/fail par kuch save nahi hota (koi fake record nahi).
        var body = appName + ": " + fmtRs(amount) + " — " + name + " (" + dirWord + "). " +
          (isFull ? tr("Ye poora balance settle karega. Sirf tab Confirm karein jab payment kamyab hua ho — warna record nahi banega.")
                  : tr("Ye juzvi payment hai.") + " " + tr("Baaki") + ": " + fmtRs(fullAmount - amount) + ". " + tr("Sirf tab Confirm karein jab payment kamyab hua ho — warna record nahi banega."));
        askConfirm(tr("Payment ho gaya?"), body, tr("✅ Ho gaya — record save karein"),
          function () { saveSettleRecord(detailPersonId, amount, (isFull ? "Settled up — " : "") + appName + " payment", iOwe); },
          tr("Cancel karein"));
      };
      // v131 M2: copyText() use karo (execCommand fallback hai) — raw clipboard nahi.
      // Copy fail ho to bhi aage barho, lekin jhootha "copy ho gaye" na kaho.
      try {
        var p = copyText(text);
        if (p && p.then) p.then(function () { done(true); }, function () { done(false); });
        else done(false);
      } catch (e) { done(false); }
    });
  }

  /* ---------- v116: Due-soon list + reminders + Budget ---------- */
  function getMonthlyBudget() {
    if (guestMode) return monthlyBudget;
    var p = myProfile();
    return (p && p.monthly_budget != null) ? Number(p.monthly_budget) : null;
  }
  function setDueMsg(msg) { var el = $("dueMsg"); if (el) el.textContent = msg || ""; }
  function setBudgetMsg(msg) { var el = $("budgetMsg"); if (el) el.textContent = msg || ""; }
  function dueStatus(dueDate) {
    var today = todayLocal();
    var d1 = new Date(today + "T00:00:00"), d2 = new Date(dueDate + "T00:00:00");
    var diff = Math.round((d2 - d1) / 86400000);
    if (diff === 0) return { label: tr("Aaj due"), cls: "due-today" };
    if (diff > 0) return { label: diff + " " + tr("din baaki"), cls: "due-soon" };
    return { label: (-diff) + " " + tr("din overdue"), cls: "due-over" };
  }
  function renderDueSoon() {
    var el = $("dueBody"); if (!el) return;
    var me = myId();
    var horizon = dateToISO(new Date(Date.now() + 7 * 86400000));
    var rows = visibleTxns().filter(function (t) {
      var d = String(t.due_date || "");
      if (!d) return false;
      if (t.payer_id !== me && t.receiver_id !== me) return false;
      return d <= horizon; // overdue ya agle 7 din mein due
    }).sort(function (a, b) { return String(a.due_date).localeCompare(String(b.due_date)); });
    if (!rows.length) { el.innerHTML = '<div class="tool-empty"><div class="tool-empty-icon">\u23F0</div><p>' + tr("Koi due udhaar nahi — agle 7 din mein kuch due nahi hai.") + '</p></div>'; return; }
    el.innerHTML = rows.map(function (t) {
      var iGave = t.payer_id === me;
      var st = dueStatus(String(t.due_date));
      var otherId = iGave ? t.receiver_id : t.payer_id;
      var nm = profileName(otherId);
      var initial = (nm && nm !== "Naam nahi mila") ? nm.trim().charAt(0).toUpperCase() : "?";
      var nameHtml = (nm === "Naam nahi mila") ? partyNameMarkup(otherId) : esc(nm);
      var remindBtn = iGave ? '<button class="btn btn-ghost due-remind" type="button" data-remind="' + esc(t.id) + '">\uD83D\uDCAC Remind</button>' : "";
      var rowCls = st.cls === "due-over" ? " is-over" : (st.cls === "due-today" ? " is-today" : "");
      return '<div class="due-row' + rowCls + '"><div class="due-row-top"><span class="due-avatar">' + esc(initial) + '</span><span class="due-name">' + nameHtml + '</span><strong class="' + (iGave ? "pos" : "neg") + '">' + (iGave ? "+ " : "\u2212 ") + esc(fmtRs(t.amount)) + '</strong></div>' +
        '<div class="due-row-sub">' + esc(t.note || "Food") + " \u00B7 " + esc(fmtDate(t.due_date)) + " \u00B7 " + (iGave ? tr("Lene hain") : tr("Dene hain")) + txnExtraMarkup(t) + '</div>' +
        '<div class="due-row-foot"><span class="due-status ' + st.cls + '">' + esc(st.label) + "</span>" + remindBtn + "</div></div>";
    }).join("");
  }
  function remindDue(txnId) {
    var t = null;
    visibleTxns().forEach(function (x) { if (x.id === txnId) t = x; });
    if (!t) return;
    var me = myId();
    var otherId = t.payer_id === me ? t.receiver_id : t.payer_id;
    var name = "", phone = "";
    myContacts.forEach(function (c) { if (c.id === otherId || c.linked_profile_id === otherId) { name = c.name || ""; phone = c.phone || ""; } }); // v154: linked row bhi
    profiles.forEach(function (p) { if (p.id === otherId) { if (!name) name = p.name || ""; if (!phone) phone = p.phone || ""; } }); // v154: profile se khaali naam/phone bharo
    var text = "Assalam o Alaikum " + (name || "") + tr("! Easy Khata par aap ka Rs ") + (Number(t.amount) || 0) + tr(" ka udhaar ") + fmtDate(t.due_date) + tr(" ko due hai. Barah-e-karam jald ada kar dein. Shukriya!");
    if (phone) { openWaLink(waLink(phone, text)); return; }
    // v131 M2: copyText() use karo (execCommand fallback hai) — copy fail ho to
    // imaandari se batao, jhootha "copy ho gaya" na kaho.
    try {
      var cp = copyText(text);
      if (cp && cp.then) cp.then(function () { setDueMsg(tr("Is dost ka WhatsApp number nahi hai — reminder text copy ho gaya, khud bhej dein.")); },
        function () { setDueMsg(tr("Is dost ka WhatsApp number nahi hai — copy nahi ho saka, text khud likh kar bhej dein: ") + text); });
      else setDueMsg(tr("Is dost ka WhatsApp number nahi hai."));
    } catch (e) { setDueMsg(tr("Is dost ka WhatsApp number nahi hai.")); }
  }
  function renderBudget() {
    var body = $("budgetBody"); if (!body) return;
    var budget = getMonthlyBudget();
    var input = $("budgetInput");
    if (input && document.activeElement !== input) input.value = budget == null ? "" : String(budget);
    if (budget == null) { body.innerHTML = tr('<p class="empty">Monthly budget set nahi hai — upar amount likh kar Save karein.</p>'); return; }
    var key = todayLocal().slice(0, 7), me = myId(), spentMinor = 0;
    balanceTxns().forEach(function (t) {
      if (String(t.txn_date || "").slice(0, 7) !== key) return;
      if (t.payer_id !== me) return;
      spentMinor += moneyToMinor(t.amount);
    });
    var spent = moneyFromMinor(spentMinor);
    var pct = budget > 0 ? Math.round((spent / budget) * 100) : (spent > 0 ? 100 : 0);
    var remaining = budget - spent;
    var alertHtml = "";
    if (spent >= budget) alertHtml = '<p class="budget-alert over">' + tr("\u26A0\uFE0F Budget se zyada kharch ho gaya!") + '</p>';
    else if (spent >= 0.8 * budget) alertHtml = tr('<p class="budget-alert warn">\u26A0\uFE0F Budget ka 80% kharch ho gaya — hoshiyar rahein.</p>');
    else alertHtml = tr('<p class="budget-alert ok">Budget ke andar hain.</p>');
    body.innerHTML =
      '<div class="budget-bar"><i style="width:' + Math.min(pct, 100) + '%" class="' + (spent >= budget ? "over" : pct >= 80 ? "warn" : "") + '"></i></div>' +
      '<div class="budget-nums"><span>Kharch: <strong>' + esc(fmtRs(spent)) + '</strong></span><span>Budget: <strong>' + esc(fmtRs(budget)) + '</strong></span><span>Baqi: <strong>' + esc(fmtRs(remaining)) + '</strong></span></div>' +
      '<p class="muted">' + pct + '% budget use hua (' + esc(monthName(key + "-01")) + ')</p>' + alertHtml;
  }
  function saveBudget() {
    var raw = ($("budgetInput").value || "").trim();
    var budget = raw === "" ? null : Number(raw);
    if (budget != null && (!isFinite(budget) || budget < 0)) { setBudgetMsg(tr("Sahi budget likhein (0 ya zyada).")); return; }
    if (budget != null) budget = Math.round(budget);
    if (guestMode) {
      monthlyBudget = budget;
      saveGuestStore();
      renderBudget();
      setBudgetMsg(budget == null ? "Budget hata diya." : tr("Budget save ho gaya: ") + fmtRs(budget) + tr(" / mahina"));
      return;
    }
    var me = myProfile(); if (!me) { setBudgetMsg(tr("Budget save nahi ho saka — pehle login karein.")); return; }
    var prev = (me.monthly_budget == null ? null : me.monthly_budget);
    me.monthly_budget = budget;
    sb("khata_profiles?id=eq." + encodeURIComponent(me.id), { method: "PATCH", prefer: "return=minimal", body: { monthly_budget: budget } })
      .then(function (res) {
        if (!res.ok) { me.monthly_budget = prev; setBudgetMsg(tr("Budget save nahi ho saka. Dobara try karein.")); return; }
        renderBudget();
        setBudgetMsg(budget == null ? "Budget hata diya." : tr("Budget save ho gaya: ") + fmtRs(budget) + tr(" / mahina"));
      })
      .catch(function () { me.monthly_budget = prev; setBudgetMsg(tr("Budget save nahi ho saka. Dobara try karein.")); });
  }


  /* ---------- v226: Mera Personal Hisaab (Boss order 21 Dec 2026) ----------
     Doston wale ledger se ALAG apna personal hisaab: aaj ka kharcha,
     mahine ki aamdani/kharcha, shuru mein kitne thay, budget kitna tha,
     kahan kahan laga, kitna safe bacha. v227 (Boss: "Database ma save
     kro sb ok"): login user ka hisaab Supabase table
     khata_personal_hisaab mein sync hota hai (RLS: sirf apni row);
     phone par local copy bhi rehti hai (offline + SQL se pehle).
     Guest ka hisaab sirf phone par. */
  var PERSONAL_EXP_CATS = ["Khana", "Dost / Udhaar", "Petrol", "Kiraya", "Bijli", "Shopping", "Transport", "Health", "Education", "Mobile", "Ghar", "Other"];
  var PERSONAL_INC_CATS = ["Salary", "Business", "Udhaar wapas", "Other"];
  var PERSONAL_CAT_ICONS = { "Khana": "🍽️", "Petrol": "⛽", "Kiraya": "🏠", "Bijli": "💡", "Shopping": "🛍️", "Transport": "🚌", "Health": "❤️", "Education": "📚", "Mobile": "📱", "Ghar": "🏡", "Salary": "💼", "Business": "🏪", "Udhaar wapas": "↩️", "Dost / Udhaar": "🤝", "Other": "•" };
  function personalCatIcon(c) { return PERSONAL_CAT_ICONS[c] || "•"; }
  // v228: Kharcha|Aamdani segmented toggle (dropdown ki jagah).
  function setPersonalType(type) {
    var t = type === "income" ? "income" : "expense";
    var inp = $("personalType"); if (inp) inp.value = t;
    [["personalTypeExpense", "expense"], ["personalTypeIncome", "income"]].forEach(function (p) {
      var b = $(p[0]); if (!b) return;
      var on = p[1] === t;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    fillPersonalCategories();
  }
  var personalMonth = null;
  function personalKey() { return "easykhata_personal_v1_" + (guestMode ? "guest" : (myId() || "guest")); }
  function loadPersonal() {
    try {
      var raw = window.localStorage.getItem(personalKey());
      var d = raw ? JSON.parse(raw) : null;
      if (d && Array.isArray(d.entries) && d.months && typeof d.months === "object") {
        if (!Array.isArray(d.deletedIds)) d.deletedIds = [];
        if (!d.deletedAt || typeof d.deletedAt !== "object") d.deletedAt = {}; // v241
        if (!d.restoredAt || typeof d.restoredAt !== "object") d.restoredAt = {}; // v241
        if (!d.settings || typeof d.settings !== "object") d.settings = {}; // v232 auto-link toggle
        return d;
      }
    } catch (e) {}
    return { entries: [], months: {}, deletedIds: [], deletedAt: {}, restoredAt: {}, settings: {} };
  }
  function savePersonalStore(d) {
    try { window.localStorage.setItem(personalKey(), JSON.stringify(d)); return true; } catch (e) { return false; }
  }
  // v227: phone + database merge (pure, extraction-safe). Entries id se
  // union — same id par naya updated_at/created_at jeet-ta hai; deletedIds
  // (tombstone) wali entry kabhi wapas nahi aati; months mein har mahine
  // ka naya updated_at jeet-ta hai (purani bina-stamp setting haar jati hai).
  function personalMerge(local, cloud) {
    function norm(d) {
      d = d && typeof d === "object" ? d : {};
      return {
        entries: Array.isArray(d.entries) ? d.entries : [],
        months: d.months && typeof d.months === "object" ? d.months : {},
        deletedIds: Array.isArray(d.deletedIds) ? d.deletedIds : [],
        deletedAt: d.deletedAt && typeof d.deletedAt === "object" ? d.deletedAt : {},
        restoredAt: d.restoredAt && typeof d.restoredAt === "object" ? d.restoredAt : {},
        settings: d.settings && typeof d.settings === "object" ? d.settings : {}
      };
    }
    var a = norm(local), b = norm(cloud);
    // v241: delete/restore dono timestamped events hain — jo event naya,
    // wahi jeete. Sirf tombstone union se restore/undo cloud merge mein
    // phir delete ho jata tha (Food 310 restore fail ki asal wajah:
    // local restore ne tombstone hataya, cloud copy se union ne wapas
    // laga diya, entry gayab, aur v240 mark lag chuka tha).
    var deletedAt = {}, restoredAt = {};
    [a, b].forEach(function (d) {
      Object.keys(d.deletedAt).forEach(function (id) {
        if (String(d.deletedAt[id] || "") > String(deletedAt[id] || "")) deletedAt[id] = d.deletedAt[id];
      });
      Object.keys(d.restoredAt).forEach(function (id) {
        if (String(d.restoredAt[id] || "") > String(restoredAt[id] || "")) restoredAt[id] = d.restoredAt[id];
      });
    });
    var deleted = {}, deletedIds = [];
    a.deletedIds.concat(b.deletedIds).concat(Object.keys(deletedAt)).forEach(function (id) {
      if (!id || deleted[id]) return;
      var del = String(deletedAt[id] || ""), res = String(restoredAt[id] || "");
      if (res && res > del) return; // restore delete se naya hai: entry zinda
      deleted[id] = true; deletedIds.push(id);
    });
    if (deletedIds.length > 500) deletedIds = deletedIds.slice(deletedIds.length - 500);
    var byId = {}, noId = {}, entries = [];
    function stamp(e) { return String(e.updated_at || e.created_at || ""); }
    a.entries.concat(b.entries).forEach(function (e) {
      if (!e || typeof e !== "object") return;
      if (!e.id) {
        var k = JSON.stringify(e);
        if (!noId[k]) { noId[k] = true; entries.push(e); }
        return;
      }
      if (deleted[e.id]) return;
      if (!byId[e.id] || stamp(e) > stamp(byId[e.id])) byId[e.id] = e;
    });
    Object.keys(byId).forEach(function (id) { entries.push(byId[id]); });
    // v238: aik ledger record ki personal entry sirf aik — agar do devices
    // ne alag id se wahi record link kar diya ho (creation link vs
    // backfill), linkedTxnIds overlap wali purani entry hata do, naya rakho.
    entries.sort(function (x, y) { return stamp(y).localeCompare(stamp(x)); });
    var seenLinked = {}, deduped = [];
    entries.forEach(function (e) {
      var ids = [];
      if (e.linkedTxnId) ids.push(e.linkedTxnId);
      if (Array.isArray(e.linkedTxnIds)) ids = ids.concat(e.linkedTxnIds);
      var dup = ids.some(function (id) { return seenLinked[id]; });
      if (dup) return;
      ids.forEach(function (id) { seenLinked[id] = true; });
      deduped.push(e);
    });
    entries = deduped;
    entries.sort(function (x, y) {
      return String(x.date || "").localeCompare(String(y.date || "")) ||
        String(x.created_at || "").localeCompare(String(y.created_at || ""));
    });
    var months = {};
    Object.keys(a.months).concat(Object.keys(b.months)).forEach(function (k) {
      if (months[k]) return;
      var la = a.months[k], cb = b.months[k];
      if (!la) months[k] = cb;
      else if (!cb) months[k] = la;
      else months[k] = String(cb.updated_at || "") >= String(la.updated_at || "") ? cb : la;
    });
    var settings = String(b.settings.updated_at || "") >= String(a.settings.updated_at || "") ? b.settings : a.settings; // v232: auto-link toggle naya wala jeete
    // v241: restore marks settings ke sath union — cloud ki purani
    // settings jeetne par mark na ude, aur mark wala cloud purani
    // settings se mark wapas bhi na laye to masla nahi (mark sirf
    // entry maujood/banne par lagta hai).
    settings = Object.assign({}, settings);
    ["splitRestoreV240", "splitRestoreV241"].forEach(function (k) {
      var seen = {}, arr = [];
      [a.settings[k], b.settings[k]].forEach(function (v) {
        (Array.isArray(v) ? v : []).forEach(function (id) { if (id && !seen[id]) { seen[id] = true; arr.push(id); } });
      });
      if (arr.length) settings[k] = arr;
    });
    // v246: duplicate-cleanup one-time flag bhi union — jis device par
    // migration chal gayi, dusre device ki purani settings jeetne par
    // flag na ude (warna migration dobara chal kar legitimate record
    // uda sakti hai). Dono par ho to pehla (purana) timestamp rakho.
    var dupFlags = [a.settings.dupCleanupV246, b.settings.dupCleanupV246].filter(function (v) { return !!v; }).sort();
    if (dupFlags.length) settings.dupCleanupV246 = dupFlags[0];
    return { entries: entries, months: months, deletedIds: deletedIds, deletedAt: deletedAt, restoredAt: restoredAt, settings: settings };
  }
  var personalSyncState = ""; // "" | syncing | ok | pending | guest
  var personalSyncBusy = false, personalSyncAgain = false;
  function renderPersonalSyncStatus() {
    var el = $("personalSync"); if (!el) return;
    if (guestMode || !session) { el.textContent = tr("Login karein to ye hisaab database mein save hoga."); return; }
    if (personalSyncState === "ok") el.textContent = tr("Database mein save ho gaya ✓");
    else if (personalSyncState === "syncing") el.textContent = tr("Database se sync ho raha hai…");
    else if (personalSyncState === "pending") el.textContent = tr("Phone par save hai — database sync baaki hai");
    else el.textContent = "";
  }
  // Database se apni row lao, phone wale se merge karo, merged wapas
  // database mein upsert karo. Table na ho / offline ho to chup-chaap
  // phone wala hisaab chalta rehta hai, status mein sach dikhta hai.
  function syncPersonalFromCloud() {
    if (guestMode || !session || !myId()) { personalSyncState = "guest"; renderPersonalSyncStatus(); return Promise.resolve(false); }
    if (personalSyncBusy) { personalSyncAgain = true; return Promise.resolve(false); }
    personalSyncBusy = true;
    personalSyncState = "syncing"; renderPersonalSyncStatus();
    var me = myId();
    function done(ok) {
      personalSyncBusy = false;
      personalSyncState = ok ? "ok" : "pending";
      renderPersonalSyncStatus();
      if (personalSyncAgain) { personalSyncAgain = false; return syncPersonalFromCloud(); }
      return ok;
    }
    return sb("khata_personal_hisaab?owner_id=eq." + encodeURIComponent(me) + "&select=data")
      .then(function (res) {
        if (!res.ok) return done(false);
        var cloud = res.body && res.body[0] ? res.body[0].data : {};
        var merged = personalMerge(loadPersonal(), cloud);
        // v246 (Boss order 24 Dec 17:16 PKT "Still same"): one-time
        // duplicate cleanup SIRF cloud merge ke BAAD — taake local khaali
        // honay par flag lag kar cloud wale duplicate bach na jayein.
        // Tombstone + flag merged data ke saath hi upsert hote hain.
        var dupRemoved246 = personalDupCleanupV246(merged, new Date().toISOString());
        savePersonalStore(merged);
        renderPersonal();
        if (dupRemoved246.length) { try { personalDupCleanupPopup(dupRemoved246); } catch (e) {} }
        return sb("khata_personal_hisaab?on_conflict=owner_id", {
          method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
          body: { owner_id: me, data: merged, updated_at: new Date().toISOString() }
        }).then(function (r2) { return done(!!r2.ok); });
      })
      .catch(function () { return done(false); });
  }
  // Pure hisaab (extraction-safe): entries + mahina + aaj + opening/budget.
  function personalMonthSummary(entries, monthKey, todayStr, opening, budget) {
    var income = 0, expense = 0, todayExpense = 0, byCat = {}, cats = [];
    (entries || []).forEach(function (e) {
      if (!e) return;
      var amt = Math.round(Number(e.amount) || 0);
      if (amt <= 0) return;
      var date = String(e.date || "");
      if (e.type === "expense" && date === todayStr) todayExpense += amt;
      if (date.slice(0, 7) !== monthKey) return;
      if (e.type === "income") income += amt;
      else if (e.type === "expense") {
        expense += amt;
        var c = String(e.category || "Other");
        byCat[c] = (byCat[c] || 0) + amt;
      }
    });
    Object.keys(byCat).forEach(function (c) {
      cats.push({ category: c, amount: byCat[c], sharePct: expense > 0 ? Math.round((byCat[c] / expense) * 100) : 0 });
    });
    cats.sort(function (a, b) { return b.amount - a.amount; });
    var open = Math.round(Number(opening) || 0);
    var bud = Math.round(Number(budget) || 0);
    return {
      todayExpense: todayExpense, income: income, expense: expense,
      opening: open, budget: bud, budgetLeft: bud - expense,
      budgetPct: bud > 0 ? Math.round((expense / bud) * 100) : 0,
      safe: open + income - expense, byCategory: cats
    };
  }
  function personalShiftMonth(key, delta) {
    var p = String(key || todayLocal().slice(0, 7)).split("-");
    var d = new Date(Number(p[0]), Number(p[1]) - 1 + delta, 1);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1);
  }
  function setPersonalMsg(m) { var el = $("personalMsg"); if (el) el.textContent = m || ""; }
  function fillPersonalCategories() {
    var type = $("personalType") ? $("personalType").value : "expense";
    var cats = type === "income" ? PERSONAL_INC_CATS : PERSONAL_EXP_CATS;
    var sel = $("personalCategory");
    if (!sel) return;
    var cur = sel.value;
    sel.innerHTML = cats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(tr(c)) + '</option>'; }).join("");
    if (cats.indexOf(cur) !== -1) sel.value = cur;
  }
  var personalTab = "dash"; // v229: module tabs
  function showPersonalTab(name) {
    personalTab = ["dash", "add", "history", "budget"].indexOf(name) !== -1 ? name : "dash";
    [["dash", "personalTabDash"], ["add", "personalTabAdd"], ["history", "personalTabHistory"], ["budget", "personalTabBudget"]].forEach(function (p) {
      var pane = $(p[1]); if (pane) pane.hidden = p[0] !== personalTab;
    });
    document.querySelectorAll("[data-personal-tab]").forEach(function (b) {
      var on = b.getAttribute("data-personal-tab") === personalTab;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
  }
  function renderPersonal() {
    var body = $("personalBody"); if (!body) return;
    if (!personalMonth) personalMonth = todayLocal().slice(0, 7);
    var data = loadPersonal();
    var set = data.months[personalMonth] || {};
    var sum = personalMonthSummary(data.entries, personalMonth, todayLocal(), set.opening, set.budget);
    var lbl = $("personalMonthLabel"); if (lbl) lbl.textContent = monthName(personalMonth + "-01");
    var oi = $("personalOpening"), bi = $("personalBudget");
    if (oi && document.activeElement !== oi) oi.value = set.opening ? String(set.opening) : "";
    if (bi && document.activeElement !== bi) bi.value = set.budget ? String(set.budget) : "";
    var dt = $("personalDate"); if (dt && !dt.value) dt.value = todayLocal();
    var al = $("personalAutoLink"); if (al) al.checked = personalAutoLinkOn(data); // v232
    fillPersonalCategories();
    function stat(icon, label, val, cls) {
      return '<div class="personal-stat"><span class="personal-stat-top"><span class="personal-stat-ico" aria-hidden="true">' + icon + '</span><span>' + esc(tr(label)) + '</span></span><strong class="' + (cls || "") + '">' + esc(fmtRs(val)) + '</strong></div>';
    }
    var budgetHtml = sum.budget > 0
      ? '<div class="personal-hero-bar"><i style="width:' + Math.min(sum.budgetPct, 100) + '%" class="' + (sum.expense >= sum.budget ? "over" : sum.budgetPct >= 80 ? "warn" : "") + '"></i></div>' +
        '<div class="personal-hero-sub"><span>' + esc(tr("Budget baqi")) + ': <strong>' + esc(fmtRs(sum.budgetLeft)) + '</strong></span><span>' + sum.budgetPct + '%</span></div>' +
        (sum.expense >= sum.budget ? '<p class="personal-hero-alert">' + tr("⚠️ Budget se zyada kharch ho gaya!") + '</p>'
          : sum.budgetPct >= 80 ? '<p class="personal-hero-alert">' + tr("⚠️ Budget ka 80% kharch ho gaya — hoshiyar rahein.") + '</p>' : '')
      : '<div class="personal-hero-sub"><span>' + esc(tr("Budget set nahi hai")) + '</span></div>';
    var html = '<div class="personal-hero' + (sum.safe < 0 ? " is-neg" : "") + '">' +
      '<span class="personal-hero-label">🛡️ ' + esc(tr("Safe / bacha hua")) + '</span>' +
      '<strong class="personal-hero-amt">' + esc(fmtRs(sum.safe)) + '</strong>' +
      '<div class="personal-hero-eq">' + esc(tr("Shuru mein thay")) + ' ' + esc(fmtRs(sum.opening)) + ' + ' + esc(tr("Is mahine aamdani")) + ' ' + esc(fmtRs(sum.income)) + ' − ' + esc(tr("Is mahine kharcha")) + ' ' + esc(fmtRs(sum.expense)) + '</div>' +
      budgetHtml + '</div>' +
      '<div class="personal-grid">' +
      stat("🗓️", tr("Aaj ka kharcha"), sum.todayExpense, sum.todayExpense > 0 ? "neg" : "accent") +
      stat("↓", tr("Is mahine aamdani"), sum.income, "pos") +
      stat("↑", tr("Is mahine kharcha"), sum.expense, sum.expense > 0 ? "neg" : "") +
      stat("👛", tr("Shuru mein thay"), sum.opening, "") +
      '</div>';
    var summaryEl = $("personalSummary");
    if (summaryEl) summaryEl.innerHTML = html;
    // v229 Dashboard: kahan kahan laga
    var catsEl = $("personalCats");
    if (catsEl) {
      catsEl.innerHTML = sum.byCategory.length
        ? '<p class="section-label personal-sec">' + esc(tr("Kahan kahan laga")) + '</p>' + sum.byCategory.map(function (c) {
            return '<div class="personal-cat-row"><span class="personal-cat-ico" aria-hidden="true">' + personalCatIcon(c.category) + '</span><span class="personal-cat-name">' + esc(tr(c.category)) + '</span><span class="personal-cat-bar"><i style="width:' + c.sharePct + '%"></i></span><strong>' + esc(fmtRs(c.amount)) + ' · ' + c.sharePct + '%</strong></div>';
          }).join("")
        : "";
    }
    // v229 Budget tab: budget vs kharcha + safe equation
    var budgetEl = $("personalBudgetBody");
    if (budgetEl) {
      budgetEl.innerHTML = '<div class="personal-hero' + (sum.safe < 0 ? " is-neg" : "") + '">' +
        '<span class="personal-hero-label">🛡️ ' + esc(tr("Safe / bacha hua")) + '</span>' +
        '<strong class="personal-hero-amt">' + esc(fmtRs(sum.safe)) + '</strong>' +
        '<div class="personal-hero-eq">' + esc(tr("Shuru mein thay")) + ' ' + esc(fmtRs(sum.opening)) + ' + ' + esc(tr("Is mahine aamdani")) + ' ' + esc(fmtRs(sum.income)) + ' − ' + esc(tr("Is mahine kharcha")) + ' ' + esc(fmtRs(sum.expense)) + '</div>' +
        budgetHtml + '</div>';
    }
    // v229 History: search + type/category filter
    var fc = $("personalFilterCat");
    if (fc) {
      var curCat = fc.value;
      var allCats = PERSONAL_EXP_CATS.concat(PERSONAL_INC_CATS.filter(function (c) { return PERSONAL_EXP_CATS.indexOf(c) === -1; }));
      fc.innerHTML = '<option value="">' + esc(tr("Sab")) + '</option>' + allCats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(tr(c)) + '</option>'; }).join("");
      fc.value = curCat;
    }
    var q = (($("personalSearch") && $("personalSearch").value) || "").trim().toLowerCase();
    var fType = ($("personalFilterType") && $("personalFilterType").value) || "";
    var fCat = fc ? fc.value : "";
    var monthList = data.entries.filter(function (e) { return String(e.date || "").slice(0, 7) === personalMonth; });
    var list = monthList.filter(function (e) {
      if (fType && e.type !== fType) return false;
      if (fCat && e.category !== fCat) return false;
      if (q && (String(e.note || "") + " " + String(e.category || "")).toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || String(b.created_at || "").localeCompare(String(a.created_at || "")); });
    html = '<p class="section-label personal-sec">' + esc(monthName(personalMonth + "-01")) + '</p>';
    if (!monthList.length) html += '<p class="empty">' + esc(tr("Is mahine koi personal entry nahi hai.")) + '</p>';
    else if (!list.length) html += '<p class="empty">' + esc(tr("Is filter se koi entry nahi mili.")) + '</p>';
    else html += list.map(function (e) {
      var inc = e.type === "income";
      return '<div class="personal-row"><span class="personal-row-ico ' + (inc ? "is-inc" : "is-exp") + '" aria-hidden="true">' + personalCatIcon(e.category || "Other") + '</span><div class="personal-row-main"><div class="personal-row-title">' + esc(tr(e.category || "Other")) + (e.note ? ' <span class="personal-row-note">— ' + esc(e.note) + '</span>' : '') + '</div><div class="personal-row-sub">' + esc(fmtDate(e.date)) + (e.linkedTxnId ? ' <span class="personal-badge">🔗 ' + esc(tr(e.manualEdited ? "Auto · edit kiya gaya" : "Doston ke hisaab se auto")) + '</span>' : (e.manualEdited ? ' <span class="personal-badge">✏️ ' + esc(tr("Edit kiya gaya")) + '</span>' : '')) + '</div></div>' +
        '<strong class="personal-row-amt ' + (inc ? "pos" : "neg") + '">' + (inc ? "+ " : "− ") + esc(fmtRs(e.amount)) + '</strong>' +
        '<button class="personal-edit" type="button" data-personal-edit="' + esc(e.id) + '" aria-label="' + esc(tr("Edit")) + '">✏️</button>' +
        '<button class="personal-del" type="button" data-personal-del="' + esc(e.id) + '" aria-label="' + esc(tr("Delete")) + '">🗑</button></div>';
    }).join("");
    body.innerHTML = html;
    renderPersonalSyncStatus();
    updatePersonalEditUI(); // v243: edit mode ka button/hint zaban ke sath taaza
  }
  // v243 (Boss order 22 Dec: "Edit b kya ja sky"): History se entry
  // edit — Entry form prefilled khulta hai, save par WAHI entry update
  // hoti hai (nayi nahi banti), updated_at bump se cloud merge mein
  // edited version jeet-ti hai (personalMerge per-entry newer-wins).
  // Linked (auto) entry edit ho to manualEdited mark lag jata hai:
  // ledger sync/backfill/cleanup usay phir overwrite ya delete nahi
  // karte, aur doston ka hisaab edit se bilkul nahi badalta.
  var personalEditId = null;
  function personalEditEntry(data, entryId, fields, nowIso) {
    if (!data || !entryId || !Array.isArray(data.entries) || !fields) return null;
    var entry = null;
    data.entries.forEach(function (e) { if (e && e.id === entryId) entry = e; });
    if (!entry) return null;
    entry.type = fields.type === "income" ? "income" : "expense";
    entry.amount = Math.round(Number(fields.amount) || 0);
    entry.category = String(fields.category || "Other");
    entry.note = String(fields.note || "").trim().slice(0, 120);
    entry.date = String(fields.date || entry.date || "");
    entry.updated_at = nowIso;
    entry.manualEdited = true; // v243: haath se edit — auto sync/cleanup isay na chhere
    entry.edited_at = nowIso;
    return entry;
  }
  function updatePersonalEditUI() {
    var btn = $("personalAddBtn"), cancel = $("personalEditCancelBtn"), hint = $("personalEditHint");
    var editing = !!personalEditId;
    if (btn) btn.textContent = editing ? "✏️ " + tr("Tabdeeli save karein") : "＋ " + tr("Entry add karein");
    if (cancel) { cancel.hidden = !editing; cancel.textContent = tr("Cancel"); }
    if (hint) {
      var entry = null;
      if (editing) loadPersonal().entries.forEach(function (e) { if (e && e.id === personalEditId) entry = e; });
      var linked = !!(entry && entry.linkedTxnId);
      hint.hidden = !linked;
      if (linked) hint.textContent = tr("Ye entry doston ke hisaab se auto aayi thi — edit sirf personal hisaab mein hoga, doston ka hisaab nahi badlega.");
    }
  }
  function startPersonalEdit(entryId) {
    var entry = null;
    loadPersonal().entries.forEach(function (e) { if (e && e.id === entryId) entry = e; });
    if (!entry) { setPersonalMsg(tr("Ye entry mil nahi rahi — shayad delete ho gayi hai.")); return; }
    personalEditId = entry.id;
    setPersonalType(entry.type === "income" ? "income" : "expense");
    if ($("personalAmount")) $("personalAmount").value = String(Math.round(Number(entry.amount) || 0));
    var sel = $("personalCategory");
    if (sel) {
      // Category is type ki list mein na ho (purani/linked entry) to
      // wahi category option bana kar select karo — edit mein ghum na ho.
      var has = false;
      for (var i = 0; i < sel.options.length; i++) if (sel.options[i].value === entry.category) has = true;
      if (!has && entry.category) { var o = document.createElement("option"); o.value = entry.category; o.textContent = tr(entry.category); sel.appendChild(o); }
      sel.value = entry.category || "Other";
    }
    if ($("personalDate")) $("personalDate").value = String(entry.date || todayLocal()).slice(0, 10);
    if ($("personalNote")) $("personalNote").value = entry.note || "";
    setPersonalMsg("");
    showPersonalTab("add");
    updatePersonalEditUI();
    var amt = $("personalAmount"); if (amt) { try { amt.focus(); amt.select(); } catch (e) {} }
  }
  function cancelPersonalEdit(goHistory) {
    personalEditId = null;
    if ($("personalAmount")) $("personalAmount").value = "";
    if ($("personalNote")) $("personalNote").value = "";
    if ($("personalDate")) $("personalDate").value = todayLocal();
    setPersonalType("expense");
    updatePersonalEditUI();
    if (goHistory) { showPersonalTab("history"); setPersonalMsg(tr("Edit cancel ho gaya.")); }
  }
  // v245 (Boss order 24 Dec 17:05 PKT): duplicate guard — "Chany lye
  // buny" aur "Buny chany lye" jaisay ultay word-order walay note bhi
  // aik hi record samjhe jayein. Pure helpers (extraction-safe).
  function personalNoteWords(note) {
    return String(note || "").toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, " ").split(" ").filter(function (w) { return !!w; }).sort().join(" ");
  }
  function personalFindDuplicate(entries, fields, excludeId) {
    var found = null;
    (entries || []).forEach(function (e) {
      if (found || !e || (excludeId && e.id === excludeId)) return;
      if (e.type !== fields.type) return;
      if (Math.round(Number(e.amount) || 0) !== Math.round(Number(fields.amount) || 0)) return;
      if (String(e.category || "Other") !== String(fields.category || "Other")) return;
      if (String(e.date || "").slice(0, 10) !== String(fields.date || "").slice(0, 10)) return;
      if (personalNoteWords(e.note) !== personalNoteWords(fields.note)) return;
      found = e;
    });
    return found;
  }
  /* v246 (Boss order 24 Dec 2026 17:05 + 17:16 PKT "Still same"):
     one-time duplicate cleanup migration. Boss ke History mein "Chany
     lye buny" aur "Buny chany lye" (dono Food −Rs 100, 23-12-2026)
     duplicate manual records thay; Boss ne aik delete karne ka order
     diya tha. Manual delete par bharosa karne ke bajaye app khud aik
     dafa saaf karegi.
     SAFETY (aam users ke legitimate records bachane ke liye):
     - Sirf MANUAL entries (auto-linked/source wali kabhi nahi).
     - Same type+amount+category+date AUR normalized note word-set
       identical (word order ulta bhi).
     - Note 2+ words ka ho to extra copy tabhi delete jab word order
       ulta ho (re-entry ki nishani — wahi shakhs dobara likhe to order
       badal jata hai), ya dono entries 1 ghante ke andar bani hon, ya
       timestamps hi na hon. Exact same note ghanton baad dobara =
       legitimate dusri khareed ho sakti hai, nahi chhedo.
     - Note 0-1 word ka ho to sirf 10 minute ke andar wali copy
       (double-tap) delete hoti hai.
     - Sirf 24 Dec 2026 tak bani entries (cutoff) — is ke baad ke
       records v245 duplicate-guard warning se handle honge, auto
       delete kabhi nahi.
     - One-time flag settings.dupCleanupV246 (merge mein union, upar
       personalMerge dekho); har group mein aik asal entry hamesha
       rehti hai, sirf extra copies tombstone ke saath jati hain taake
       cloud sync se wapis na ayen.
     Pure function (extraction-safe): data mutate karta hai, removed
     entries wapis deta hai; popup caller dikhata hai. */
  var PERSONAL_DUP_CLEANUP_CUTOFF = "2026-12-24T18:59:59.999Z"; // 24 Dec 2026 23:59 PKT
  function personalDupCleanupV246(data, nowIso) {
    var removed = [];
    if (!data || !Array.isArray(data.entries)) return removed;
    if (!data.settings || typeof data.settings !== "object") data.settings = {};
    if (data.settings.dupCleanupV246) return removed; // one-time: dobara kabhi nahi
    data.settings.dupCleanupV246 = nowIso || new Date().toISOString();
    var cutoffMs = Date.parse(PERSONAL_DUP_CLEANUP_CUTOFF);
    function isManual(e) {
      return !!(e && e.id && !e.linkedTxnId && !e.source &&
        !(Array.isArray(e.linkedTxnIds) && e.linkedTxnIds.length));
    }
    function createdMs(e) {
      var ms = Date.parse(String(e.created_at || ""));
      return isFinite(ms) ? ms : null;
    }
    function beforeCutoff(e) {
      var ms = createdMs(e);
      if (ms != null) return ms <= cutoffMs;
      return String(e.date || "").slice(0, 10) <= "2026-12-24";
    }
    var groups = {};
    data.entries.forEach(function (e) {
      if (!isManual(e) || !beforeCutoff(e)) return;
      var amt = Math.round(Number(e.amount) || 0);
      if (amt <= 0) return;
      var key = [e.type === "income" ? "income" : "expense", amt,
        String(e.category || "Other"), String(e.date || "").slice(0, 10),
        personalNoteWords(e.note)].join("|");
      if (!groups[key]) groups[key] = [];
      groups[key].push(e);
    });
    Object.keys(groups).forEach(function (key) {
      var list = groups[key];
      if (list.length < 2) return;
      // Asal entry = sab se pehle bani hui; baaki extra copies.
      list = list.slice().sort(function (x, y) {
        return String(x.created_at || "").localeCompare(String(y.created_at || ""));
      });
      var kept = list[0];
      var keptWords = personalNoteWords(kept.note);
      var wordCount = keptWords ? keptWords.split(" ").length : 0;
      var keptRaw = String(kept.note || "").trim().toLowerCase().replace(/\s+/g, " ");
      var keptMs = createdMs(kept);
      list.slice(1).forEach(function (extra) {
        var extraMs = createdMs(extra);
        var gapMs = (keptMs != null && extraMs != null) ? Math.abs(extraMs - keptMs) : null;
        var extraRaw = String(extra.note || "").trim().toLowerCase().replace(/\s+/g, " ");
        var orderDiffers = extraRaw !== keptRaw; // word-set same, order ulta
        var isDup = false;
        if (wordCount >= 2) isDup = orderDiffers || gapMs == null || gapMs <= 3600000;
        else isDup = gapMs != null && gapMs <= 600000; // 0-1 word: sirf double-tap
        if (!isDup) return;
        var gone = personalDeleteEntry(data, extra.id, nowIso || new Date().toISOString());
        if (gone) removed.push(gone);
      });
    });
    return removed;
  }
  // v246: cleanup ke baad popup + awaz lazmi (Boss order: har record
  // save/update/delete par popup). Detail pehli removed entry ki;
  // zyada hon to count bhi.
  function personalDupCleanupPopup(removed) {
    if (!removed || !removed.length) return;
    var e = removed[0];
    var detail = tr(e.type === "income" ? "Aamdani" : "Kharcha") + " " +
      (e.type === "income" ? "+ " : "− ") + fmtRs(e.amount) +
      " (" + tr(e.category || "Other") + ")" + (e.note ? " — " + e.note : "");
    if (removed.length > 1) detail += " · " + saveSuccessDetailText(tr("%1 duplicate record delete ho gaye."), removed.length);
    confirmRecordSaved(tr("Duplicate record delete ho gaya!"), detail);
  }
  // v246: guest / bina-login mode mein cloud merge nahi hota, local hi
  // asal data hai — module khulne par wahi one-time cleanup local par.
  // Logged-in user ke liye cleanup sirf syncPersonalFromCloud ke andar
  // post-merge chalti hai (flag waqt se pehle na lage).
  function runPersonalDupCleanupLocal() {
    if (!guestMode && session) return;
    var data = loadPersonal();
    var removed = personalDupCleanupV246(data, new Date().toISOString());
    if (removed.length && savePersonalStore(data)) {
      renderPersonal();
      try { personalDupCleanupPopup(removed); } catch (e) {}
    } else if (data.settings && data.settings.dupCleanupV246) {
      savePersonalStore(data); // flag mehfooz karo, dobara scan na ho
    }
  }
  function addPersonalEntry(forceSave) {
    var type = $("personalType").value === "income" ? "income" : "expense";
    var amount = roundRs(parseFloat($("personalAmount").value));
    var category = $("personalCategory").value || "Other";
    var note = ($("personalNote").value || "").trim().slice(0, 120);
    var date = $("personalDate").value || todayLocal();
    if (!amount || amount <= 0) { setPersonalMsg(tr("Raqam 0 se zyada likhein.")); return; }
    if (amount > 10000000) { setPersonalMsg(tr("Raqam zyada se zyada Rs 10,000,000 ho sakti hai.")); return; }
    if (!parseISODate(date)) { setPersonalMsg(tr("Sahi tareekh likhein.")); return; }
    var data = loadPersonal();
    // v245: duplicate guard — sirf manual save/edit par (auto-linked
    // entries system banata hai, wo is function se nahi guzarte).
    // Edit mein khud ko exclude karo; warning par Cancel = kuch save nahi.
    if (forceSave !== true) {
      var dup = personalFindDuplicate(data.entries, { type: type, amount: amount, category: category, note: note, date: date }, personalEditId);
      if (dup) {
        var dupDetail = tr(type === "income" ? "Aamdani" : "Kharcha") + " " + (type === "income" ? "+ " : "− ") + fmtRs(amount) + " (" + tr(category) + ")" + (note ? " — " + note : "") + " · " + fmtDate(date);
        appDialog(tr("Ye record pehle se maujood hai") + ": " + dupDetail + ". " + tr("Kya aap phir bhi save karna chahte hain?"), { mode: "confirm", title: tr("Ye record pehle se maujood hai"), okText: tr("Phir bhi save karein"), cancelText: tr("Cancel") }).then(function (v) { if (v) addPersonalEntry(true); });
        return;
      }
    }
    var nowIso = new Date().toISOString();
    var wasEdit = !!personalEditId;
    if (wasEdit) {
      // v243: wahi entry update — id/created_at/linked ids mehfooz,
      // doston ka ledger bilkul nahi badalta.
      if (!personalEditEntry(data, personalEditId, { type: type, amount: amount, category: category, note: note, date: date }, nowIso)) {
        personalEditId = null; updatePersonalEditUI();
        setPersonalMsg(tr("Ye entry mil nahi rahi — shayad delete ho gayi hai."));
        return;
      }
    } else {
      data.entries.push({ id: newUuid(), type: type, amount: amount, category: category, note: note, date: date, created_at: nowIso, updated_at: nowIso });
    }
    if (!savePersonalStore(data)) { setPersonalMsg(tr("Save nahi ho saka — phone storage full ho sakti hai.")); return; }
    personalEditId = null;
    personalMonth = date.slice(0, 7);
    $("personalAmount").value = ""; $("personalNote").value = "";
    renderPersonal();
    setPersonalMsg(tr(wasEdit ? "Entry update ho gayi: " : "Entry save ho gayi: ") + (type === "income" ? "+ " : "− ") + fmtRs(amount) + " (" + tr(category) + ")");
    // v244: personal entry save/update par bhi popup + awaz (Boss order
    // 24 Dec 17:00 PKT) — friends ledger wala confirmRecordSaved reuse,
    // sound toggle (saveSoundEnabled) ka ehtaram, fail ho to save nahi rukta.
    try {
      confirmRecordSaved(
        tr(wasEdit ? "Entry update ho gayi!" : "Record save ho gaya!"),
        tr(type === "income" ? "Aamdani" : "Kharcha") + " " + (type === "income" ? "+ " : "− ") + fmtRs(amount) + " (" + tr(category) + ")" + (note ? " — " + note : "")
      );
    } catch (e) {}
    if (wasEdit) showPersonalTab("history"); // v243: edit ke baad History mein wapis, tabdeeli nazar aye
    syncPersonalFromCloud(); // v227: database mein bhi save
  }
  function savePersonalSettings() {
    var opening = roundRs(parseFloat($("personalOpening").value) || 0);
    var budget = roundRs(parseFloat($("personalBudget").value) || 0);
    if (opening < 0 || budget < 0) { setPersonalMsg(tr("Opening / budget 0 ya zyada likhein.")); return; }
    var data = loadPersonal();
    data.months[personalMonth] = { opening: opening, budget: budget, updated_at: new Date().toISOString() };
    if (!savePersonalStore(data)) { setPersonalMsg(tr("Save nahi ho saka — phone storage full ho sakti hai.")); return; }
    renderPersonal();
    setPersonalMsg(tr("Mahine ka opening aur budget save ho gaya."));
    syncPersonalFromCloud(); // v227
  }


  /* ---------- v233: Personal hisaab download (Boss: "Ye download b ho sky") ----------
     History tab se PDF + Excel. Jo history mein dikh raha hai wahi
     entries download hoti hain (search/type/category filter ke sath),
     summary + category breakdown poore mahine ka. Empty month par bhi
     report banti hai (zeros + no entries). Existing lazy jsPDF/xlsx
     pattern reuse. */
  // Pure report data (extraction-safe; personalMonthSummary par depend).
  function personalReportData(entries, monthKey, todayStr, opening, budget, filters) {
    var f = filters || {};
    var q = String(f.q || "").trim().toLowerCase();
    var sum = personalMonthSummary(entries, monthKey, todayStr, opening, budget);
    var list = (entries || []).filter(function (e) {
      if (!e || String(e.date || "").slice(0, 7) !== monthKey) return false;
      if (f.type && e.type !== f.type) return false;
      if (f.cat && e.category !== f.cat) return false;
      if (q && (String(e.note || "") + " " + String(e.category || "")).toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).slice().sort(function (a, b) {
      return String(b.date).localeCompare(String(a.date)) || String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
    var fIncome = 0, fExpense = 0;
    list.forEach(function (e) {
      var amt = Math.round(Number(e.amount) || 0);
      if (e.type === "income") fIncome += amt; else if (e.type === "expense") fExpense += amt;
    });
    return {
      monthKey: monthKey, isCurrentMonth: String(todayStr || "").slice(0, 7) === monthKey,
      summary: sum, entries: list, count: list.length,
      filteredIncome: fIncome, filteredExpense: fExpense, filteredNet: fIncome - fExpense,
      filtered: !!(q || f.type || f.cat)
    };
  }
  function personalReportFileBase(monthKey) {
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    var p = String(monthKey || "").split("-");
    return "Mera_Personal_Hisaab_" + (months[Number(p[1]) - 1] || "Month") + "_" + (p[0] || "");
  }
  function currentPersonalReport() {
    if (!personalMonth) personalMonth = todayLocal().slice(0, 7);
    var data = loadPersonal();
    var set = data.months[personalMonth] || {};
    return personalReportData(data.entries, personalMonth, todayLocal(), set.opening, set.budget, {
      q: ($("personalSearch") && $("personalSearch").value) || "",
      type: ($("personalFilterType") && $("personalFilterType").value) || "",
      cat: ($("personalFilterCat") && $("personalFilterCat").value) || ""
    });
  }
  function personalReportSummaryRows(r) {
    var s = r.summary, rows = [
      [tr("Shuru mein thay"), s.opening],
      [tr("Is mahine aamdani"), s.income],
      [tr("Is mahine kharcha"), s.expense]
    ];
    if (r.isCurrentMonth) rows.push([tr("Aaj ka kharcha"), s.todayExpense]);
    rows.push([tr("Mahine ka budget"), s.budget]);
    rows.push([tr("Budget baqi"), s.budgetLeft]);
    rows.push([tr("Safe / bacha hua"), s.safe]);
    return rows;
  }
  // v236: professional report design (Boss: "Make more better improve
  // enhance professional modern stylish structure format design") —
  // Excel mein teal title banner, styled summary/category/entries tables,
  // zebra rows, rang wali raqam, total band, autofilter; PDF mein bhi
  // wahi standard (summary table, category bars, entries header repeat,
  // footer page number). Vendor xlsx pehle se xlsx-js-style hai (styles
  // likhti hai) — naya bundle nahi chahiye. Freeze panes / fit-to-page
  // is writer mein supported nahi (v24.10 probe) — fake nahi kiye.
  async function downloadPersonalPdf() {
    var PdfCtor = await ensureReportLib("jspdf");
    if (!PdfCtor) { setPersonalMsg(tr("PDF tayyar nahi ho saki. Internet check karke dobara try karein.")); return; }
    try {
      var r = currentPersonalReport(), s = r.summary;
      var doc = new PdfCtor({ unit: "pt", format: "a4" });
      var M = 40, R = 555, W = R - M;
      var TEAL = [0, 105, 92], TEAL2 = [38, 166, 154], LIGHT = [224, 242, 241],
        ZEBRA = [241, 245, 249], INK = [15, 23, 42], GREY = [100, 116, 139],
        RED = [220, 38, 38], GREEN = [22, 163, 74], LINE = [220, 227, 234];
      function header() {
        doc.setFillColor(TEAL[0], TEAL[1], TEAL[2]); doc.rect(0, 0, 595, 64, "F");
        doc.setFillColor(TEAL2[0], TEAL2[1], TEAL2[2]); doc.rect(0, 64, 595, 3, "F");
        doc.setTextColor(255, 255, 255);
        doc.setFont("helvetica", "bold"); doc.setFontSize(18);
        doc.text("EASY KHATA", M, 30);
        doc.setFont("helvetica", "normal"); doc.setFontSize(11);
        doc.text(tr("Mera Personal Hisaab") + " — " + monthName(r.monthKey + "-01"), M, 50);
        doc.setFontSize(10);
        doc.text(fmtDateLong(todayLocal()), R, 30, { align: "right" });
        doc.setTextColor(INK[0], INK[1], INK[2]);
      }
      header();
      var y = 92;
      function need(h) { if (y + h > 775) { doc.addPage(); header(); y = 92; } }
      function section(title) {
        need(36); y += 8;
        doc.setFillColor(LIGHT[0], LIGHT[1], LIGHT[2]); doc.rect(M, y - 14, W, 22, "F");
        doc.setFont("helvetica", "bold"); doc.setFontSize(12.5);
        doc.setTextColor(TEAL[0], TEAL[1], TEAL[2]);
        doc.text(title, M + 8, y + 1); y += 20;
        doc.setTextColor(INK[0], INK[1], INK[2]);
      }
      function tableHead(cols) {
        need(24);
        doc.setFillColor(TEAL[0], TEAL[1], TEAL[2]); doc.rect(M, y - 13, W, 20, "F");
        doc.setFont("helvetica", "bold"); doc.setFontSize(10);
        doc.setTextColor(255, 255, 255);
        cols.forEach(function (c) { doc.text(c[0], c[1], y + 1, c[2] ? { align: "right" } : undefined); });
        doc.setTextColor(INK[0], INK[1], INK[2]); y += 17;
      }
      // Summary styled table — Safe wali row teal band mein.
      section(tr("Dashboard") + " — " + monthName(r.monthKey + "-01"));
      var sumRows = personalReportSummaryRows(r);
      sumRows.forEach(function (row, i) {
        need(22);
        var last = i === sumRows.length - 1;
        var label = row[0];
        if (label === tr("Budget baqi") && s.budget > 0) label += "  (" + s.budgetPct + "%)";
        if (last) { doc.setFillColor(s.safe < 0 ? RED[0] : TEAL[0], s.safe < 0 ? RED[1] : TEAL[1], s.safe < 0 ? RED[2] : TEAL[2]); doc.rect(M, y - 14, W, 23, "F"); }
        else if (i % 2 === 1) { doc.setFillColor(ZEBRA[0], ZEBRA[1], ZEBRA[2]); doc.rect(M, y - 14, W, 21, "F"); }
        doc.setDrawColor(LINE[0], LINE[1], LINE[2]); doc.line(M, y + 7, R, y + 7);
        doc.setFont("helvetica", last ? "bold" : "normal"); doc.setFontSize(last ? 12 : 11);
        if (last) doc.setTextColor(255, 255, 255); else doc.setTextColor(INK[0], INK[1], INK[2]);
        doc.text(label, M + 8, y + 1);
        doc.text(fmtRs(row[1]), R - 8, y + 1, { align: "right" });
        y += last ? 26 : 21;
      });
      doc.setTextColor(INK[0], INK[1], INK[2]);
      if (s.byCategory.length) {
        section(tr("Kahan kahan laga"));
        tableHead([[tr("Category"), M + 8], [tr("Kharcha"), R - 70, 1], ["%", R - 8, 1]]);
        s.byCategory.forEach(function (c, i) {
          need(21);
          if (i % 2 === 1) { doc.setFillColor(ZEBRA[0], ZEBRA[1], ZEBRA[2]); doc.rect(M, y - 13, W, 20, "F"); }
          doc.setFont("helvetica", "normal"); doc.setFontSize(10.5);
          doc.setTextColor(INK[0], INK[1], INK[2]); doc.text(tr(c.category), M + 8, y + 1);
          // Share bar category naam ke neeche nahi, darmiyan mein chhoti si.
          doc.setFillColor(LINE[0], LINE[1], LINE[2]); doc.rect(M + 170, y - 5, 150, 6, "F");
          doc.setFillColor(TEAL2[0], TEAL2[1], TEAL2[2]); doc.rect(M + 170, y - 5, Math.max(2, 150 * Math.min(c.sharePct, 100) / 100), 6, "F");
          doc.setTextColor(RED[0], RED[1], RED[2]); doc.text(fmtRs(c.amount), R - 70, y + 1, { align: "right" });
          doc.setTextColor(GREY[0], GREY[1], GREY[2]); doc.text(c.sharePct + "%", R - 8, y + 1, { align: "right" });
          y += 20;
        });
      }
      section(tr("Entries (filter ke sath)") + " — " + r.count);
      if (!r.entries.length) {
        doc.setFont("helvetica", "italic"); doc.setFontSize(11); doc.setTextColor(GREY[0], GREY[1], GREY[2]);
        doc.text(tr("Koi entry nahi hai."), M + 8, y + 4); y += 22; doc.setTextColor(INK[0], INK[1], INK[2]);
      } else {
        var eHead = [[tr("Tareekh"), M + 8], [tr("Kharcha") + " / " + tr("Aamdani"), M + 82], [tr("Category"), M + 188], [tr("Kahan laga (note)"), M + 268], ["Rs", R - 8, 1]];
        tableHead(eHead);
        r.entries.forEach(function (e, i) {
          if (y + 21 > 775) { doc.addPage(); header(); y = 92; tableHead(eHead); }
          var inc = e.type === "income";
          if (i % 2 === 1) { doc.setFillColor(ZEBRA[0], ZEBRA[1], ZEBRA[2]); doc.rect(M, y - 13, W, 20, "F"); }
          doc.setFont("helvetica", "normal"); doc.setFontSize(10);
          doc.setTextColor(GREY[0], GREY[1], GREY[2]); doc.text(fmtDate(e.date), M + 8, y + 1);
          doc.setFont("helvetica", "bold");
          doc.setTextColor(inc ? GREEN[0] : RED[0], inc ? GREEN[1] : RED[1], inc ? GREEN[2] : RED[2]);
          doc.text(tr(inc ? "Aamdani" : tr("Kharcha")), M + 82, y + 1);
          doc.setFont("helvetica", "normal"); doc.setTextColor(INK[0], INK[1], INK[2]);
          var cat = tr(e.category || "Other");
          while (cat.length > 4 && doc.getTextWidth(cat) > 84) cat = cat.slice(0, -1);
          doc.text(cat, M + 188, y + 1);
          var note = String(e.note || "");
          while (note.length > 4 && doc.getTextWidth(note) > 175) note = note.slice(0, -1);
          doc.text(note, M + 268, y + 1);
          doc.setFont("helvetica", "bold");
          doc.setTextColor(inc ? GREEN[0] : RED[0], inc ? GREEN[1] : RED[1], inc ? GREEN[2] : RED[2]);
          doc.text((inc ? "+ " : "- ") + fmtRs(e.amount), R - 8, y + 1, { align: "right" });
          y += 20;
        });
        // Total band
        need(48);
        doc.setDrawColor(INK[0], INK[1], INK[2]); doc.setLineWidth(1.2); doc.line(M, y - 8, R, y - 8); doc.setLineWidth(0.2);
        function totRow(label, val, color, bold) {
          doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(11);
          doc.setTextColor(INK[0], INK[1], INK[2]); doc.text(label, M + 8, y + 6);
          doc.setTextColor(color[0], color[1], color[2]);
          doc.text(fmtRs(val), R - 8, y + 6, { align: "right" }); y += 19;
        }
        totRow(tr("Is mahine aamdani"), r.filteredIncome, GREEN, false);
        totRow(tr("Is mahine kharcha"), r.filteredExpense, RED, false);
        doc.setFillColor(LIGHT[0], LIGHT[1], LIGHT[2]); doc.rect(M, y - 10, W, 23, "F");
        totRow("Total", r.filteredNet, r.filteredNet < 0 ? RED : TEAL, true);
      }
      // Footer har page par: Easy Khata + page number.
      var pages = doc.getNumberOfPages();
      for (var pg = 1; pg <= pages; pg++) {
        doc.setPage(pg);
        doc.setFont("helvetica", "normal"); doc.setFontSize(9);
        doc.setTextColor(GREY[0], GREY[1], GREY[2]);
        doc.text("Easy Khata · " + tr("Mera Personal Hisaab"), M, 818);
        doc.text(pg + " / " + pages, R, 818, { align: "right" });
      }
      downloadBlob(doc.output("blob"), personalReportFileBase(r.monthKey) + ".pdf");
      setPersonalMsg(tr("Personal report download ho gaya."));
    } catch (e) {
      setPersonalMsg(tr("PDF nahi ban saka — dobara try karein."));
    }
  }
  async function downloadPersonalXlsx() {
    var r = currentPersonalReport(), s = r.summary;
    // Columns: A Tareekh | B Kisam | C Category | D Note (wide) | E Rs.
    // Summary label A:D merged, raqam E mein — saari raqmein aik column mein.
    var aoa = [], merges = [], rowH = [];
    function push(row, h) { aoa.push(row); rowH.push(h ? { hpt: h } : null); return aoa.length - 1; }
    function mergeRow(i) { merges.push({ s: { r: i, c: 0 }, e: { r: i, c: 4 } }); }
    var titleRow = push([tr("Mera Personal Hisaab") + " — " + monthName(r.monthKey + "-01")], 32); mergeRow(titleRow);
    var subRow = push(["Easy Khata · " + fmtDateLong(todayLocal()) + " · " + r.count + " " + tr("Entries (filter ke sath)")], 20); mergeRow(subRow);
    push([], 8);
    var secSum = push([tr("Dashboard") + " — " + monthName(r.monthKey + "-01")], 24); mergeRow(secSum);
    var sumHead = push([tr("Dashboard"), "", "", "", "Rs"], 22);
    merges.push({ s: { r: sumHead, c: 0 }, e: { r: sumHead, c: 3 } });
    var sumFirst = aoa.length;
    var sumRows = personalReportSummaryRows(r);
    sumRows.forEach(function (row) {
      var label = row[0];
      if (label === tr("Budget baqi") && s.budget > 0) label += "  (" + s.budgetPct + "%)";
      var i = push([label, "", "", "", row[1]], 20);
      merges.push({ s: { r: i, c: 0 }, e: { r: i, c: 3 } });
    });
    var sumLast = aoa.length - 1;
    push([], 8);
    var secCat = -1, catHead = -1, catFirst = -1, catLast = -1;
    if (s.byCategory.length) {
      secCat = push([tr("Kahan kahan laga")], 24); mergeRow(secCat);
      catHead = push([tr("Category"), "", "", tr("Kharcha"), "%"], 22);
      merges.push({ s: { r: catHead, c: 0 }, e: { r: catHead, c: 2 } });
      catFirst = aoa.length;
      s.byCategory.forEach(function (c) {
        var i = push([tr(c.category), "", "", c.amount, c.sharePct], 20);
        merges.push({ s: { r: i, c: 0 }, e: { r: i, c: 2 } });
      });
      catLast = aoa.length - 1;
      push([], 8);
    }
    var secEnt = push([tr("Entries (filter ke sath)") + " — " + r.count], 24); mergeRow(secEnt);
    var entHead = push([tr("Tareekh"), tr("Kharcha") + " / " + tr("Aamdani"), tr("Category"), tr("Kahan laga (note)"), "Rs"], 22);
    var entFirst = aoa.length;
    r.entries.forEach(function (e) {
      var inc = e.type === "income";
      push([fmtDate(e.date), tr(inc ? "Aamdani" : tr("Kharcha")), tr(e.category || "Other"), e.note || "", (inc ? 1 : -1) * Math.round(Number(e.amount) || 0)], String(e.note || "").length > 42 ? 32 : 20);
    });
    var entLast = aoa.length - 1;
    var emptyRow = -1;
    if (!r.entries.length) { emptyRow = push([tr("Koi entry nahi hai.")], 20); mergeRow(emptyRow); }
    var totalRow = push(["Total", "", "", "", r.filteredNet], 24);
    merges.push({ s: { r: totalRow, c: 0 }, e: { r: totalRow, c: 3 } });
    // v235: koi bhi xlsx error aye to foran CSV fallback (BOM ke sath,
    // Excel mein khul jata hai) — user ko error toast nahi milta.
    function personalCsvFallback() {
      var csv = aoa.map(function (row) { return row.map(csvCell).join(","); }).join("\r\n");
      downloadBlob(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }), personalReportFileBase(r.monthKey) + ".csv");
      setPersonalMsg(tr("Personal report download ho gaya.") + " (CSV)");
    }
    var X = await ensureReportLib("xlsx");
    if (!X) { personalCsvFallback(); return; }
    try {
      var wb = X.utils.book_new();
      var ws = X.utils.aoa_to_sheet(aoa);
      ws["!cols"] = [{ wch: 14 }, { wch: 17 }, { wch: 19 }, { wch: 36 }, { wch: 16 }];
      ws["!merges"] = merges;
      ws["!rows"] = rowH;
      ws["!margins"] = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 };
      if (r.entries.length) ws["!autofilter"] = { ref: "A" + (entHead + 1) + ":E" + (entLast + 1) };
      // Teal palette — app theme (XS navy wale purane exports se alag,
      // personal module ka apna teal).
      var TEAL = "FF00695C", TEAL2 = "FF26A69A", LIGHT = "FFE0F2F1", ZEBRA = "FFF1F5F9",
        WHITE = "FFFFFFFF", INK = "FF0F172A", GREY = "FF64748B", RED = "FFDC2626",
        GREEN = "FF16A34A", LINEC = "FFDCE3EA";
      function fill(rgb) { return { patternType: "solid", fgColor: { rgb: rgb } }; }
      function bord(top) {
        var thin = { style: "thin", color: { rgb: LINEC } };
        return { left: thin, right: thin, bottom: thin, top: top || thin };
      }
      function styleRange(row, c0, c1, style, numFmt) {
        for (var c = c0; c <= c1; c++) xCell(ws, "ABCDE"[c] + (row + 1), style, c === c1 ? numFmt : undefined);
      }
      function headStyle(center) {
        return { font: { bold: true, sz: 11, color: { rgb: WHITE } }, fill: fill(TEAL),
          alignment: { horizontal: center ? "center" : "left", vertical: "center" }, border: bord() };
      }
      function sectionStyle() {
        return { font: { bold: true, sz: 12.5, color: { rgb: TEAL } }, fill: fill(LIGHT),
          alignment: { horizontal: "left", vertical: "center" } };
      }
      // Title banner + subtitle (merged, poori width rang).
      styleRange(titleRow, 0, 4, { font: { bold: true, sz: 16, color: { rgb: WHITE } }, fill: fill(TEAL), alignment: { horizontal: "left", vertical: "center" } });
      styleRange(subRow, 0, 4, { font: { sz: 10, color: { rgb: TEAL } }, fill: fill(LIGHT), alignment: { horizontal: "left", vertical: "center" } });
      // Summary section + header + rows (Safe band teal / negative red).
      styleRange(secSum, 0, 4, sectionStyle());
      styleRange(sumHead, 0, 3, headStyle(false));
      xCell(ws, "E" + (sumHead + 1), headStyle(true));
      for (var i = sumFirst; i <= sumLast; i++) {
        var last = i === sumLast, zebra = (i - sumFirst) % 2 === 1;
        var lab = last
          ? { font: { bold: true, sz: 12, color: { rgb: WHITE } }, fill: fill(s.safe < 0 ? RED : TEAL), alignment: { horizontal: "left", vertical: "center" }, border: bord() }
          : { font: { sz: 11, color: { rgb: INK } }, fill: zebra ? fill(ZEBRA) : undefined, alignment: { horizontal: "left", vertical: "center" }, border: bord() };
        var val = last
          ? { font: { bold: true, sz: 12, color: { rgb: WHITE } }, fill: fill(s.safe < 0 ? RED : TEAL), alignment: { horizontal: "right", vertical: "center" }, border: bord() }
          : { font: { bold: true, sz: 11, color: { rgb: INK } }, fill: zebra ? fill(ZEBRA) : undefined, alignment: { horizontal: "right", vertical: "center" }, border: bord() };
        styleRange(i, 0, 3, lab);
        xCell(ws, "E" + (i + 1), val, "#,##0");
      }
      // Category table.
      if (secCat >= 0) {
        styleRange(secCat, 0, 4, sectionStyle());
        styleRange(catHead, 0, 2, headStyle(false));
        xCell(ws, "D" + (catHead + 1), headStyle(true));
        xCell(ws, "E" + (catHead + 1), headStyle(true));
        for (var j = catFirst; j <= catLast; j++) {
          var zb = (j - catFirst) % 2 === 1;
          var base = { font: { sz: 11, color: { rgb: INK } }, fill: zb ? fill(ZEBRA) : undefined, alignment: { horizontal: "left", vertical: "center" }, border: bord() };
          styleRange(j, 0, 2, base);
          xCell(ws, "D" + (j + 1), { font: { bold: true, sz: 11, color: { rgb: RED } }, fill: zb ? fill(ZEBRA) : undefined, alignment: { horizontal: "right", vertical: "center" }, border: bord() }, "#,##0");
          xCell(ws, "E" + (j + 1), { font: { sz: 11, color: { rgb: GREY } }, fill: zb ? fill(ZEBRA) : undefined, alignment: { horizontal: "center", vertical: "center" }, border: bord() }, '0"%"');
        }
      }
      // Entries table — kisam + raqam rang mein, zebra, note wrap.
      styleRange(secEnt, 0, 4, sectionStyle());
      for (var c = 0; c < 5; c++) xCell(ws, "ABCDE"[c] + (entHead + 1), headStyle(c === 4));
      r.entries.forEach(function (e, k) {
        var row = entFirst + k, inc = e.type === "income", zb2 = k % 2 === 1;
        var colr = inc ? GREEN : RED;
        function ds(font, align) {
          return { font: font, fill: zb2 ? fill(ZEBRA) : undefined, alignment: align, border: bord() };
        }
        xCell(ws, "A" + (row + 1), ds({ sz: 11, color: { rgb: GREY } }, { horizontal: "left", vertical: "center" }));
        xCell(ws, "B" + (row + 1), ds({ bold: true, sz: 11, color: { rgb: colr } }, { horizontal: "left", vertical: "center" }));
        xCell(ws, "C" + (row + 1), ds({ sz: 11, color: { rgb: INK } }, { horizontal: "left", vertical: "center", wrapText: true }));
        xCell(ws, "D" + (row + 1), ds({ sz: 11, color: { rgb: INK } }, { horizontal: "left", vertical: "center", wrapText: true }));
        xCell(ws, "E" + (row + 1), ds({ bold: true, sz: 11, color: { rgb: colr } }, { horizontal: "right", vertical: "center" }), "#,##0");
      });
      if (emptyRow >= 0) {
        styleRange(emptyRow, 0, 4, { font: { italic: true, sz: 11, color: { rgb: GREY } }, alignment: { horizontal: "left", vertical: "center" } });
      }
      // Total band — upar medium border, light fill.
      var totBord = bord({ style: "medium", color: { rgb: TEAL } });
      styleRange(totalRow, 0, 3, { font: { bold: true, sz: 11.5, color: { rgb: INK } }, fill: fill(LIGHT), alignment: { horizontal: "left", vertical: "center" }, border: totBord });
      xCell(ws, "E" + (totalRow + 1), { font: { bold: true, sz: 11.5, color: { rgb: r.filteredNet < 0 ? RED : TEAL } }, fill: fill(LIGHT), alignment: { horizontal: "right", vertical: "center" }, border: totBord }, "#,##0");
      X.utils.book_append_sheet(wb, ws, tr("Personal Hisaab"));
      var bytes = X.write(wb, { bookType: "xlsx", type: "array", cellStyles: true });
      downloadBlob(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), personalReportFileBase(r.monthKey) + ".xlsx");
      setPersonalMsg(tr("Personal report download ho gaya."));
    } catch (e) {
      personalCsvFallback();
    }
  }

  /* ---------- v232: Personal auto-link doston ke ledger se (Boss order) ----------
     Cash asal mein jo jaib se gaya/aaya wahi personal mein: maine diye =
     kharcha, mujhe mile = aamdani. Split mein sirf tr("Aap ne diye") wali
     raqam (doston ke diye nahi). Sirf NAYE records (purane retro nahi —
     edit sirf maujooda linked entry update karta hai). Entry id
     deterministic "lnk-<txnId>" hai taake dobara save/sync par duplicate
     kabhi na bane; delete par tombstone. Business workspace / Dukaan
     mode ke records personal mein nahi jate. Admin-set, backup restore
     aur guest-migration purane records hain — link nahi hote. */
  function personalAutoLinkOn(data) { return !(data && data.settings && data.settings.autoLink === false); }
  function personalLinkCategory(type, txnCategory) {
    if (type === "income") return "Udhaar wapas";
    var map = { "Khana": "Khana", "Kiraya": "Kiraya", "Bijli": "Bijli", "Petrol": "Petrol", "Shopping": "Shopping", "Transport": "Transport", "Health": "Health", "Education": "Education", "Other": "Other" };
    return map[txnCategory] || "Dost / Udhaar";
  }
  function personalLinkForTxn(txn, meId, otherName) {
    if (!txn || !txn.id || !meId) return null;
    var amount = Math.round(Number(txn.amount) || 0);
    if (amount <= 0) return null;
    var type = null;
    if (txn.payer_id === meId && txn.receiver_id !== meId) type = "expense";
    else if (txn.receiver_id === meId && txn.payer_id !== meId) type = "income";
    if (!type) return null;
    var note = String(otherName || "").trim();
    if (txn.note) note = (note ? note + " — " : "") + String(txn.note).trim();
    return { linkedTxnId: txn.id, linkedTxnIds: [txn.id], type: type, amount: amount,
      category: personalLinkCategory(type, txn.category), note: note.slice(0, 120),
      date: String(txn.txn_date || "").slice(0, 10), source: "ledger" };
  }
  function personalApplyLinked(data, link, nowIso) {
    if (!data || !link || !link.linkedTxnId || !(Number(link.amount) > 0)) return data;
    if (!Array.isArray(data.entries)) data.entries = [];
    if (!Array.isArray(data.deletedIds)) data.deletedIds = [];
    var entryId = "lnk-" + link.linkedTxnId;
    if (data.deletedIds.indexOf(entryId) !== -1) return data; // tombstone: wapas na aye
    var existing = null;
    data.entries.forEach(function (e) { if (e && (e.id === entryId || e.linkedTxnId === link.linkedTxnId)) existing = e; });
    if (existing && existing.manualEdited) return data; // v243: haath se edit ki gayi entry auto sync overwrite na kare
    var fields = { type: link.type, amount: Math.round(Number(link.amount)), category: link.category || "Other",
      note: String(link.note || "").slice(0, 120), date: link.date, linkedTxnId: link.linkedTxnId,
      linkedTxnIds: Array.isArray(link.linkedTxnIds) ? link.linkedTxnIds.slice() : [link.linkedTxnId],
      source: link.source || "ledger", updated_at: nowIso };
    if (existing) { Object.assign(existing, fields); }
    else data.entries.push(Object.assign({ id: entryId, created_at: nowIso }, fields));
    return data;
  }
  function personalUpdateLinked(data, link, nowIso) {
    // Sirf maujooda linked entry update — purane (pre-v232) record ke edit
    // par nayi entry retroactively nahi banti.
    if (!data || !link || !Array.isArray(data.entries)) return data;
    var existing = null;
    data.entries.forEach(function (e) {
      if (e && (e.linkedTxnId === link.linkedTxnId || (Array.isArray(e.linkedTxnIds) && e.linkedTxnIds.indexOf(link.linkedTxnId) !== -1))) existing = e;
    });
    if (!existing) return data;
    if (existing.manualEdited) return data; // v243: edited entry ledger edit se na badle
    if (existing.linkedTxnId !== link.linkedTxnId) {
      // Split group ki entry: raqam "Aap ne diye" hai, aik net record ke
      // edit se nahi badalti — sirf tareekh taaza karo.
      if (link.date) existing.date = link.date;
      existing.updated_at = nowIso;
      return data;
    }
    return personalApplyLinked(data, link, nowIso);
  }
  function personalRemoveLinked(data, txnId, nowIso) {
    if (!data || !txnId || !Array.isArray(data.entries)) return data;
    if (!Array.isArray(data.deletedIds)) data.deletedIds = [];
    var keep = [];
    data.entries.forEach(function (e) {
      if (e && e.manualEdited) { keep.push(e); return; } // v243: edited entry ledger delete par bhi mehfooz
      var ids = e && Array.isArray(e.linkedTxnIds) ? e.linkedTxnIds : [];
      var hit = e && (e.linkedTxnId === txnId || ids.indexOf(txnId) !== -1);
      if (!hit) { keep.push(e); return; }
      if (e.linkedTxnId !== txnId && ids.length > 1) {
        // Split ke baaki doston ke records abhi hain — entry rehne do.
        e.linkedTxnIds = ids.filter(function (x) { return x !== txnId; });
        e.updated_at = nowIso;
        keep.push(e);
        return;
      }
      if (e.id) { if (data.deletedIds.indexOf(e.id) === -1) data.deletedIds.push(e.id); if (!data.deletedAt || typeof data.deletedAt !== "object") data.deletedAt = {}; data.deletedAt[e.id] = nowIso; } // tombstone v241
    });
    if (data.deletedIds.length > 500) data.deletedIds = data.deletedIds.slice(data.deletedIds.length - 500);
    data.entries = keep;
    return data;
  }
  function personalLinkAllowed() {
    // v237: Business workspace (Boss ka Power House dost-ledger) bhi
    // personal autolink hoga — asal use-case yahi hai. Sirf Dukaan/shop
    // mode exclude hai: wahan customers ki sales/udhaar personal
    // income/expense nahi banni chahiye.
    if (typeof dukaanMode !== "undefined" && dukaanMode) return false; // shop mode: customers ka hisaab personal nahi
    return true; // guest, personal aur business workspace sab allowed
  }
  function personalSaveAndSync(data) {
    if (!savePersonalStore(data)) return false;
    renderPersonal();
    syncPersonalFromCloud();
    return true;
  }
  function linkPersonalEntry(link) {
    if (!link || !personalLinkAllowed()) return;
    var data = loadPersonal();
    if (!personalAutoLinkOn(data)) return; // toggle off: naye records link nahi
    personalApplyLinked(data, link, new Date().toISOString());
    personalSaveAndSync(data);
  }
  function linkPersonalFromTxn(txn) {
    if (!txn) return;
    var other = txn.payer_id === myId() ? txn.receiver_id : txn.payer_id;
    linkPersonalEntry(personalLinkForTxn(txn, myId(), profileName(other)));
  }
  function updatePersonalFromTxn(txn) {
    if (!txn) return;
    var other = txn.payer_id === myId() ? txn.receiver_id : txn.payer_id;
    var link = personalLinkForTxn(txn, myId(), profileName(other));
    if (!link) return;
    var data = loadPersonal();
    var has = data.entries.some(function (e) { return e && (e.linkedTxnId === link.linkedTxnId || (Array.isArray(e.linkedTxnIds) && e.linkedTxnIds.indexOf(link.linkedTxnId) !== -1)); });
    if (!has) return; // purana record: retro entry nahi, sync bhi nahi
    personalUpdateLinked(data, link, new Date().toISOString());
    personalSaveAndSync(data);
  }
  function unlinkPersonalFromTxn(txnId) {
    if (!txnId) return;
    var data = loadPersonal();
    var has = data.entries.some(function (e) { return e && (e.linkedTxnId === txnId || (Array.isArray(e.linkedTxnIds) && e.linkedTxnIds.indexOf(txnId) !== -1)); });
    if (!has) return;
    personalRemoveLinked(data, txnId, new Date().toISOString());
    personalSaveAndSync(data);
  }
  function linkPersonalSplit(myPaid, note, date, category, names, txnIds) {
    var amount = Math.round(Number(myPaid) || 0);
    if (amount <= 0) return null; // dost ne poora diya: jaib se kuch nahi gaya
    var groupId = "split-" + newUuid();
    var label = (names || []).filter(Boolean).join(", ");
    if (note) label = (label ? label + " — " : "") + note;
    linkPersonalEntry({ linkedTxnId: groupId, linkedTxnIds: (txnIds || []).slice(), type: "expense",
      amount: amount, category: personalLinkCategory("expense", category),
      note: label.slice(0, 120), date: date, source: "split" });
    return groupId;
  }

  /* ---------- v238/v239: purane unlinked SPLIT records ka AUTO backfill ----------
     Boss order: "Auto kro manual ku" — v232 autolink launch (21 Dec 2026
     ~12:18 PKT) ke baad bane split records jo business-workspace
     exclusion ki wajah se link nahi hue thay (misal 310 khana, 3 dost),
     app khulne / personal module khulne par khud personal mein aa
     jayein. Cutoff se pehle ke records kabhi nahi (balance na bigde).
     Deterministic id + linkedTxnIds check + tombstone = duplicate /
     resurrect kabhi nahi.
     v239 SAKHT RULE (Boss 21 Dec 19:34: Petrol 300 galat kat gaya):
     NORMAL ledger records ka backfill BAND hai. v238 har normal record
     (created_at cutoff ke baad + payer=me) ko asal cash-out samajh kar
     personal expense bana deta tha — lekin ledger record sirf hisaab
     bhi ho sakta hai (purani entry aaj likhi, dost ne entry ki, cash
     asal mein Boss ne diya hi nahi), is liye Petrol 300 galat kata.
     Ab backfill sirf pakke split pattern par hota hai jahan Boss payer
     hai aur tr("Aap ne diye") raqam nets se pakki reconstruct hoti hai.
     Galat entry se behtar hai entry miss ho jaye. Naye records ka LIVE
     autolink (v237) waisa hi hai — wo record banate waqt hota hai,
     wahan cash ka matlab saaf hai.
     v239 CLEANUP: v238 ne jo normal-record backfill entries bana di
     theen, wo auto delete + tombstone hoti hain. Pehchan: source
     "ledger", id "lnk-<txnId>" (splitbf nahi), linked txn maujood,
     txn cutoff ke baad bana, aur entry txn se 2 minute se zyada baad
     bani (live autolink record ke sath hi, seconds mein banta hai —
     itni dair baad bani entry sirf backfill ho sakti hai). Manual
     entries (linkedTxnId nahi) aur split entries kabhi nahi hatein.
     Split records mein myPaid metadata stored nahi hota, is liye split
     group nets se reconstruct hota hai — sirf pakka pattern par:
     aik hi note/category/date, 30 second ke andar bane, sab payer=me,
     sab created_by=me, amounts barabar hisse wale (pehle sab barabar
     s, aakhri s..s+n — remainder aakhri dost ke hisse mein jata hai,
     splitMealNets rule). Tab kull = s*(n+1) + (aakhri - s) =
     tr("Aap ne diye") (doston ne kuch nahi diya tha). Pattern pakka na ho
     to group chhor do — galat raqam kabhi na daalo. */
  var PERSONAL_AUTOLINK_CUTOFF = "2026-12-21T07:18:00.000Z"; // 21 Dec 2026 12:18 PKT, v232 launch
  // v240: personal entry delete + undo (pure, extraction-safe). Delete
  // tombstone lagata hai; undo tombstone hata kar wahi entry wapis lata
  // hai — duplicate kabhi nahi (id pehle se ho to kuch nahi hota).
  function personalDeleteEntry(data, entryId, nowIso) {
    if (!data || !entryId || !Array.isArray(data.entries)) return null;
    if (!Array.isArray(data.deletedIds)) data.deletedIds = [];
    if (!data.deletedAt || typeof data.deletedAt !== "object") data.deletedAt = {};
    var removed = null;
    data.entries = data.entries.filter(function (e) {
      if (e && e.id === entryId) { removed = e; return false; }
      return true;
    });
    if (removed) { if (data.deletedIds.indexOf(entryId) === -1) data.deletedIds.push(entryId); data.deletedAt[entryId] = nowIso || new Date().toISOString(); } // v241: delete event timestamp
    if (data.deletedIds.length > 500) data.deletedIds = data.deletedIds.slice(data.deletedIds.length - 500);
    return removed;
  }
  function personalUndoDelete(data, entry, nowIso) {
    if (!data || !entry || !entry.id) return false;
    if (!Array.isArray(data.entries)) data.entries = [];
    if (!Array.isArray(data.deletedIds)) data.deletedIds = [];
    if (!data.restoredAt || typeof data.restoredAt !== "object") data.restoredAt = {};
    data.deletedIds = data.deletedIds.filter(function (id) { return id !== entry.id; });
    data.restoredAt[entry.id] = nowIso; // v241: restore event cloud tombstone se naya — merge entry nahi marega
    if (data.entries.some(function (e) { return e && e.id === entry.id; })) return false;
    var restored = Object.assign({}, entry, { updated_at: nowIso });
    data.entries.push(restored);
    return true;
  }
  function personalBackfill(data, list, meId, nameOf, hiddenIds, nowIso, opts) {
    var result = { added: 0, cleaned: 0, restored: 0, changed: false };
    if (!data || !meId) return result;
    if (!Array.isArray(data.entries)) data.entries = [];
    if (!Array.isArray(data.deletedIds)) data.deletedIds = [];
    if (!data.deletedAt || typeof data.deletedAt !== "object") data.deletedAt = {}; // v241
    if (!data.restoredAt || typeof data.restoredAt !== "object") data.restoredAt = {}; // v241
    var cutoffMs = Date.parse(PERSONAL_AUTOLINK_CUTOFF);
    var txnById = {};
    (list || []).forEach(function (t) { if (t && t.id) txnById[t.id] = t; });
    // Pakka split pattern: sab payer+created_by=me, aik note/category/
    // date, 30s span, barabar hisse (aakhri par remainder). Kull raqam
    // wapas karo, pattern pakka na ho to 0.
    function splitPatternTotal(cluster) {
      if (!cluster || cluster.length < 2) return 0;
      var first = cluster[0], receivers = {};
      for (var k = 0; k < cluster.length; k++) {
        var t = cluster[k];
        if (!t || t.payer_id !== meId || t.receiver_id === meId || t.created_by !== meId) return 0;
        if (receivers[t.receiver_id]) return 0;
        receivers[t.receiver_id] = true;
        if (String(t.txn_date || "") !== String(first.txn_date || "") ||
            String(t.category || "") !== String(first.category || "") ||
            String(t.note || "") !== String(first.note || "")) return 0;
        var span = Date.parse(String(t.created_at || "")) - Date.parse(String(first.created_at || ""));
        if (!isFinite(span) || Math.abs(span) > 30000) return 0;
        if (Date.parse(String(t.created_at || "")) < cutoffMs) return 0;
      }
      var amounts = cluster.map(function (t) { return Math.round(Number(t.amount) || 0); })
        .sort(function (a, b) { return a - b; });
      var n = cluster.length, s0 = amounts[0], last = amounts[n - 1];
      if (!(s0 > 0) || !amounts.slice(0, n - 1).every(function (a) { return a === s0; }) ||
          last < s0 || last > s0 + n) return 0;
      return s0 * (n + 1) + (last - s0); // 310 = 103*3 + 1
    }
    // v239 cleanup: v238 ki galat normal-record backfill entries hatao.
    // Toggle off / shop mode mein bhi cleanup chale — galat kata paisa
    // har haal mein wapas hona chahiye.
    data.entries = data.entries.filter(function (e) {
      if (e && e.manualEdited) return true; // v243: haath se edit ki gayi entry cleanup kabhi na uraye (raqam/date badli ho sakti hai)
      // v239: split-backfill entry bhi dobara validate karo — sakht rule
      // (sirf Khana split, pakka pattern, raqam match) par poora na
      // utre to delete + tombstone. Food 310 wali rehti hai.
      if (e && String(e.id || "").indexOf("lnk-splitbf-") === 0) {
        var ids = Array.isArray(e.linkedTxnIds) ? e.linkedTxnIds : [];
        var cluster = ids.map(function (id) { return txnById[id]; });
        if (cluster.some(function (t) { return !t; })) return true; // txn is workspace mein nahi
        var total = splitPatternTotal(cluster);
        if (total > 0 && total === Math.round(Number(e.amount) || 0) &&
            String(cluster[0].category || "") === "Khana" &&
            String(e.date || "") === String(cluster[0].txn_date || "").slice(0, 10)) return true;
        if (data.deletedIds.indexOf(e.id) === -1) data.deletedIds.push(e.id);
        data.deletedAt[e.id] = nowIso; // v241
        result.cleaned++;
        return false;
      }
      if (!e || e.source !== "ledger" || !e.linkedTxnId) return true;
      if (String(e.id || "") !== "lnk-" + e.linkedTxnId) return true; // splitbf/manual mehfooz
      var t = txnById[e.linkedTxnId];
      if (!t) return true; // txn is workspace mein nahi: faisla nahi kar sakte
      var txnMs = Date.parse(String(t.created_at || ""));
      var entryMs = Date.parse(String(e.created_at || ""));
      if (!isFinite(txnMs) || !isFinite(entryMs) || txnMs < cutoffMs) return true;
      if (entryMs - txnMs <= 120000) return true; // live autolink: record ke sath bani thi
      if (data.deletedIds.indexOf(e.id) === -1) data.deletedIds.push(e.id); // tombstone: sync se wapas na aye
      data.deletedAt[e.id] = nowIso; // v241
      result.cleaned++;
      return false;
    });
    if (data.deletedIds.length > 500) data.deletedIds = data.deletedIds.slice(data.deletedIds.length - 500);
    // v240 RESTORE migration (Boss 21 Dec 19:39: Food 310 entry galti se
    // delete ho gayi, "wapis Lao"): jo pakki Khana split-backfill entry
    // maujood hai, usay "dekhi hui" mark kar do — taake aenda jaan-boojh
    // kar delete ki gayi entry kabhi khud wapis na aye. Jo splitbf entry
    // delete ho chuki hai aur mark nahi hai (yani v240 se pehle galti se
    // delete hui), sirf wahi aik dafa restore hoti hai (neeche cluster
    // par tombstone hata kar). Petrol (normal-record backfill, lnk-<txn>)
    // aur manual entries ke tombstone kabhi nahi hatte.
    if (!data.settings || typeof data.settings !== "object") data.settings = {};
    if (!Array.isArray(data.settings.splitRestoreV240)) data.settings.splitRestoreV240 = [];
    // v241: naya mark — v240 wala mark Boss ke phone par lag chuka hai
    // lekin entry cloud-merge tombstone union se phir delete ho gayi
    // thi, is liye v240 mark ko ignore kar ke aik dafa phir restore
    // karna hai. Mark SIRF tab lagta hai jab entry asal mein maujood
    // ho ya ban jaye — khaali/adhura scan mark kabhi nahi lagata.
    if (!Array.isArray(data.settings.splitRestoreV241)) data.settings.splitRestoreV241 = [];
    function markSplitSeen(entryId) {
      if (data.settings.splitRestoreV241.indexOf(entryId) !== -1) return;
      data.settings.splitRestoreV241.push(entryId);
      data.settings.updated_at = nowIso;
      result.changed = true;
    }
    data.entries.forEach(function (e) {
      if (e && String(e.id || "").indexOf("lnk-splitbf-") === 0) markSplitSeen(e.id);
    });
    // Backfill sirf toggle ON + allowed mode mein; cleanup upar ho chuka.
    if (!personalAutoLinkOn(data) || (opts && opts.backfill === false)) return result;
    var linked = {}, tomb = {};
    data.entries.forEach(function (e) {
      if (!e) return;
      if (e.linkedTxnId) linked[e.linkedTxnId] = true;
      if (Array.isArray(e.linkedTxnIds)) e.linkedTxnIds.forEach(function (id) { linked[id] = true; });
    });
    data.deletedIds.forEach(function (id) { tomb[id] = true; });
    var cands = (list || []).filter(function (t) {
      if (!t || !t.id || linked[t.id]) return false; // v241: lnk-<txn> tombstone (normal backfill cleanup) split cluster ko na roke
      if (hiddenIds && hiddenIds[t.id]) return false;
      var created = Date.parse(String(t.created_at || ""));
      if (!isFinite(created) || created < cutoffMs) return false; // cutoff se pehle: kabhi nahi
      if (!(Math.round(Number(t.amount) || 0) > 0)) return false;
      if (t.payer_id !== meId || t.receiver_id === meId) return false; // sirf Boss payer wale split nets
      if (t.created_by !== meId) return false; // Boss ne khud banaya ho — pakka saboot
      if (String(t.category || "") !== "Khana") return false; // v239: backfill sirf khana split (split feature hi meal hai)
      if (String(t.note || "").indexOf("Admin ne raqam set ki") === 0) return false; // admin-set cash nahi
      return true;
    }).sort(function (a, b) {
      return String(a.created_at || "").localeCompare(String(b.created_at || "")) ||
        (Math.round(Number(a.amount) || 0) - Math.round(Number(b.amount) || 0));
    });
    // Split-like clusters: same date+category+note, 30s span, alag dost.
    function applyLink(link) {
      var before = data.entries.length;
      personalApplyLinked(data, link, nowIso);
      if (data.entries.length > before) { result.added++; return true; }
      return false;
    }
    var i = 0;
    while (i < cands.length) {
      var first = cands[i];
      var cluster = [first];
      var others = {};
      others[first.receiver_id] = true;
      var j = i + 1;
      while (j < cands.length) {
        var t = cands[j];
        var span = Date.parse(String(t.created_at || "")) - Date.parse(String(first.created_at || ""));
        if (String(t.txn_date || "") !== String(first.txn_date || "") ||
            String(t.category || "") !== String(first.category || "") ||
            String(t.note || "") !== String(first.note || "") ||
            span > 30000 || others[t.receiver_id]) break;
        cluster.push(t); others[t.receiver_id] = true; j++;
      }
      if (cluster.length >= 2) {
        var total = splitPatternTotal(cluster);
        if (total > 0) {
          var ids = cluster.map(function (t) { return t.id; }).sort();
          var entryId = "lnk-splitbf-" + ids[0];
          var wasDeleted = data.deletedIds.indexOf(entryId) !== -1;
          if (wasDeleted && data.settings.splitRestoreV241.indexOf(entryId) !== -1) {
            // v241 ke baad jaan-boojh kar delete ki gayi thi — wapis nahi.
            i = j;
            continue;
          }
          if (wasDeleted) {
            // v241 aik-dafa restore (v240 mark ignore — wo fail hue
            // restore par lag gaya tha): tombstone hatao AUR restoredAt
            // event lagao taake cloud merge tombstone union se entry
            // phir na mare. lnk-<txn> tombstones nahi hatte (Petrol/
            // normal entries wapis na ayen) — wo cluster ko rokte bhi
            // nahi. Mark entry banne ke baad hi lagta hai (neeche).
            data.deletedIds = data.deletedIds.filter(function (x) { return x !== entryId; });
            delete tomb[entryId];
            data.restoredAt[entryId] = nowIso;
            result.restored++;
            result.changed = true;
          }
          var names = cluster.map(function (t) { return nameOf ? nameOf(t.receiver_id) : ""; }).filter(Boolean);
          var label = names.join(", ");
          if (first.note) label = (label ? label + " — " : "") + String(first.note).trim();
          applyLink({ linkedTxnId: "splitbf-" + ids[0], linkedTxnIds: ids, type: "expense",
            amount: total, category: personalLinkCategory("expense", first.category),
            note: label.slice(0, 120), date: String(first.txn_date || "").slice(0, 10), source: "split" });
          // v241: mark sirf entry asal mein maujood honay par.
          if (data.entries.some(function (e) { return e && e.id === entryId; })) markSplitSeen(entryId);
          else if (wasDeleted) { result.restored--; } // entry bani hi nahi: restore count/mark nahi, agli scan phir koshish karegi
        }
        // pattern pakka nahi: group chhor do, galat raqam nahi daalni.
        i = j;
        continue;
      }
      // v239: akela normal record backfill NAHI hota (Petrol 300 wali
      // galti dobara na ho) — sirf upar wala pakka split pattern.
      i++;
    }
    return result;
  }
  var personalBackfillScanKey = ""; // v241: sirf toggle handler compat ke liye
  function runPersonalBackfill() {
    var me = myId();
    if (!me) return Promise.resolve(0);
    if (!txns.length) {
      // v246: ledger khaali ho tab bhi cloud sync chalao — post-merge
      // one-time duplicate cleanup isi sync ke andar hoti hai.
      if (!guestMode && session) return syncPersonalFromCloud().then(function () { return 0; }).catch(function () { return 0; });
      return Promise.resolve(0); // ledger load honay ke baad hi scan
    }
    // v241: session-once scan hata diya — loadAll complete honay par aur
    // personal module khulne par har dafa scan chalta hai (idempotent:
    // linked/tombstone/mark check duplicate kabhi nahi banata). Pehle
    // adhura scan session flag ki wajah se asal scan ko rok sakta tha.
    function scan() {
      var data = loadPersonal();
      // v239: dukaan/shop mode mein naya backfill nahi, lekin galat
      // backfill entry ki cleanup har haal mein chalti hai.
      var res = personalBackfill(data, txns, me, profileName, hiddenTxnIds, new Date().toISOString(),
        { backfill: personalLinkAllowed() });
      if ((res.added > 0 || res.cleaned > 0 || res.changed) && savePersonalStore(data)) {
        renderPersonal();
        if (res.restored > 0) setPersonalMsg(saveSuccessDetailText(tr("%1 delete hua record personal mein wapis aa gaya."), res.restored));
        else if (res.cleaned > 0) setPersonalMsg(saveSuccessDetailText(tr("%1 galat auto entry personal se hata di gayi."), res.cleaned));
        else if (res.added > 0) setPersonalMsg(saveSuccessDetailText(tr("%1 purana record personal mein auto add ho gaya."), res.added));
        syncPersonalFromCloud();
      }
      return res.added;
    }
    // Login ho to pehle database se merge — dusre device ki linked entry /
    // tombstone aa jaye, phir scan duplicate na banaye.
    if (!guestMode && session) return syncPersonalFromCloud().then(scan).catch(scan);
    return Promise.resolve(scan());
  }

  /* ---------- add / edit / delete ---------- */
  // v113: record categories (Kharcha diary + Dukaan mode use these).
  var TXN_CATEGORIES = ["Khana", "Udhaar", "Kiraya", "Bijli", "Petrol", "Shopping", "Transport", "Health", "Education", "Other"];
  function cleanCategory(v) { return TXN_CATEGORIES.indexOf(v) !== -1 ? v : "Khana"; }
  // v113: bill photo (downscaled JPEG data URL) — selected file ka state.
  var txnPhotoDataUrl = null;
  // v156: bill photo — (1) canvas pehle SAFED bharo: transparent PNG/WebP
  // ki khaali jagah JPEG mein KAALI banti thi (live reproduce 23 Nov:
  // transparent photo ke corners preview + full view dono mein kaale thay).
  // (2) Agar result taqreeban poora kaala/khaali hai to black box kabhi na
  // dikhayein — reject kar ke saaf message dikhayein. (3) HEIC/HEIF
  // browser decode nahi kar sakta — alag message. Photo data URL hi rehti
  // hai (record ki row ke andar, RLS ke saath — koi public link/bucket
  // nahi, is liye safe; full view ephemeral same-origin blob URL hai).
  var lastPhotoError = null; // v156: downscalePhoto ki aakhri wajah ('heic' | 'empty' | 'unreadable' | null)
  function downscalePhoto(file) {
    return new Promise(function (resolve) {
      lastPhotoError = null;
      var nm = String((file && file.name) || "").toLowerCase();
      var tp = String((file && file.type) || "").toLowerCase();
      if (tp.indexOf("heic") !== -1 || tp.indexOf("heif") !== -1 || /\.hei[cf]$/.test(nm)) { lastPhotoError = "heic"; resolve(null); return; }
      if (!file || !file.type || file.type.indexOf("image/") !== 0) { lastPhotoError = "unreadable"; resolve(null); return; }
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          try {
            var max = 800, w = img.width, h = img.height;
            if (!w || !h) { lastPhotoError = "unreadable"; resolve(null); return; }
            var scale = Math.min(1, max / Math.max(w, h));
            var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
            var canvas = document.createElement("canvas");
            canvas.width = cw; canvas.height = ch;
            var g = canvas.getContext("2d");
            if (!g) { lastPhotoError = "unreadable"; resolve(null); return; }
            g.fillStyle = "#ffffff"; g.fillRect(0, 0, cw, ch); // v156: transparency safed, kaali nahi
            g.drawImage(img, 0, 0, cw, ch);
            if (photoCanvasLooksEmpty(g, cw, ch)) { lastPhotoError = "empty"; resolve(null); return; }
            var url = canvas.toDataURL("image/jpeg", 0.7);
            if (url.length > 270000) url = canvas.toDataURL("image/jpeg", 0.5);
            if (url.length > 270000) { lastPhotoError = "unreadable"; resolve(null); return; }
            resolve(url);
          } catch (e) { lastPhotoError = "unreadable"; resolve(null); }
        };
        img.onerror = function () { lastPhotoError = "unreadable"; resolve(null); };
        img.src = reader.result;
      };
      reader.onerror = function () { lastPhotoError = "unreadable"; resolve(null); };
      reader.readAsDataURL(file);
    });
  }
  // v157: canvas ke pixels 20x20 GRID par sample karo — poori tasveer
  // mein phela hua. (v156 ka linear stride ghalat tha: step image ki
  // width ka multiple ban jata tha, to saare samples aik hi column mein
  // parte thay — transparent photo ka markazi content nazar hi nahi aata
  // tha aur sahi photo bhi "khaali" reject ho jati thi. Live 23 Nov:
  // laal dairay wali transparent PNG ghalat reject hui thi.)
  // (a) taqreeban sab pixels kaale (<12) hon ya (b) taqreeban sab safed
  // (>243) hon to photo khaali/kaali hai (poori transparent tasveer
  // white-fill ke baad poori safed banti hai; kaali tasveer poori kaali).
  // Dono sooraton mein black/blank box dikhane se behtar hai saaf message.
  // Threshold 98% — asli raat ki photo mein bhi noise/detail hota hai,
  // is liye ghalat reject nahi hoti.
  function photoCanvasLooksEmpty(g, w, h) {
    try {
      var d = g.getImageData(0, 0, w, h).data;
      var cols = 20, rows = 20;
      var n = 0, black = 0, white = 0;
      for (var y = 0; y < rows; y++) {
        for (var x = 0; x < cols; x++) {
          var px = Math.floor((x + 0.5) * w / cols);
          var py = Math.floor((y + 0.5) * h / rows);
          var o = (py * w + px) * 4;
          n++;
          var r = d[o], gg = d[o + 1], b = d[o + 2];
          if (r < 12 && gg < 12 && b < 12) black++;
          if (r > 243 && gg > 243 && b > 243) white++;
        }
      }
      return n > 0 && (black / n > 0.98 || white / n > 0.98);
    } catch (e) { return false; }
  }
  // v156: downscalePhoto ki wajah ke mutabiq saaf message.
  function photoErrorMessage() {
    if (lastPhotoError === "heic") return tr("Ye HEIC photo hai — phone ki settings se JPG chunein ya photo dobara JPG mein save kar ke lagayein.");
    if (lastPhotoError === "empty") return tr("Ye photo khaali/kaali hai — is mein kuch nazar nahi aa raha. Koi doosri photo chunein.");
    return tr("Photo load nahi hui — dobara try karein.");
  }
  // v126: bill-photo preview — aik jagah se show/hide (preview + hint + remove + file name).
  // Preview compact thumbnail hai (140px, object-fit cover); tap par poori photo khulti hai.
  function setTxnPhotoPreview(url) {
    var pv = $("txnPhotoPreview"); var rm = $("txnPhotoRemoveBtn"); var hint = $("txnPhotoHint");
    if (url) { if (pv) { pv.src = url; pv.hidden = false; } if (rm) rm.hidden = false; if (hint) hint.hidden = false; }
    else { if (pv) { pv.hidden = true; pv.removeAttribute("src"); } if (rm) rm.hidden = true; if (hint) hint.hidden = true; }
  }
  function setTxnPhotoName(name) { var n = $("txnPhotoName"); if (n) n.textContent = name || ""; }
  // v113: category/due-date/photo fields reset (naya record).
  function clearTxnExtraFields() {
    var cat = $("txnCategory"); if (cat) { cat.value = "Khana"; cdSync(cat); }
    var dd = $("txnDueDate"); if (dd) dd.value = "";
    txnPhotoDataUrl = null;
    var ph = $("txnPhoto"); if (ph) ph.value = "";
    setTxnPhotoPreview(null); // v126
    setTxnPhotoName(""); // v126
  }
  // v113: category badge + due-date chip + bill-photo thumb for a record row.
  // v161: withPhoto=false par photo nahi — detail view mein photo right
  // cell mein alag render hoti hai (Boss order 23 Nov: note ke neeche
  // left mein nahi, right wali khaali jagah par).
  function txnExtraMarkup(t, withPhoto) {
    var out = "";
    if (t.category) out += ' <span class="txn-cat">' + esc(t.category) + '</span>';
    if (t.due_date) out += ' <span class="txn-due">' + tr("Due: ") + esc(fmtDate(t.due_date)) + '</span>';
    if (withPhoto !== false && t.photo) out += ' <img class="txn-photo-thumb" src="' + esc(t.photo) + '" alt="Bill ki photo" data-photo-txn="' + esc(t.id) + '">';
    return out;
  }
  // v161: detail row ki right cell ke liye sirf photo thumb.
  function txnPhotoMarkup(t) {
    if (!t.photo) return "";
    return '<img class="txn-photo-thumb" src="' + esc(t.photo) + '" alt="Bill ki photo" data-photo-txn="' + esc(t.id) + '">';
  }
  // v188: bill-photo viewer — pehle window.open(blob) se browser ka khaali
  // image view khulta tha (koi caption, zoom ya save nahi). Ab app ke andar
  // hi professional viewer: photo + zoom + record caption + Save/Share.
  // v131 L13 rule barkarar: stored MIME par bharosa na karo — sirf image
  // data URLs kholo.
  var PHOTO_ZOOMS = [1, 1.5, 2, 3];
  var PHOTO_ZOOM_MAX = 4;
  var photoViewerState = { url: null, fileName: "easy-khata-bill.jpg", zoomIdx: 0, scale: 1, tx: 0, ty: 0, pushed: false };
  // v189: pinch/drag gesture state — stage par pointer events se do ungli
  // pinch zoom + zoom par aik ungli se pan. transform-origin center hai, is
  // liye pinch ka focal point wahi rehta hai (neeche pvPinch math dekhein).
  function photoViewerOpen() { var ov = $("photoViewerOverlay"); return !!(ov && !ov.hidden); }
  function dataUrlToBlob(url) {
    var parts = String(url || "").split(",");
    var mime = "image/jpeg";
    var mm = /^data:image\/(jpeg|png|webp|gif);base64,/.exec((parts[0] || "") + ",");
    if (mm) mime = "image/" + mm[1];
    var bin = atob(parts[1] || "");
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }
  function photoViewerCaptionFor(t) {
    if (!t) return "";
    var me = myId();
    var other = t.payer_id === me ? t.receiver_id : t.payer_id;
    var bits = [profileName(other), fmtDateLong(t.txn_date)];
    var ts = fmtTime(t.created_at); if (ts) bits.push(ts);
    bits.push(fmtRs(t.amount));
    if (t.note) bits.push(t.note);
    if (t.category) bits.push("(" + t.category + ")");
    return bits.join(" · ");
  }
  function applyPhotoViewerTransform() {
    var img = $("photoViewerImg");
    if (img) img.style.transform = "translate(" + photoViewerState.tx + "px, " + photoViewerState.ty + "px) scale(" + photoViewerState.scale + ")";
    var zl = $("photoViewerZoomLabel");
    if (zl) zl.textContent = Math.round(photoViewerState.scale * 100) + "%";
  }
  function animatePhotoViewerTransform() {
    var img = $("photoViewerImg");
    if (!img) return;
    img.classList.add("anim");
    applyPhotoViewerTransform();
    setTimeout(function () { img.classList.remove("anim"); }, 200);
  }
  function clampPhotoViewerPan() {
    var stage = $("photoViewerStage"), img = $("photoViewerImg");
    if (!stage || !img) return;
    var s = photoViewerState.scale;
    var lx = Math.max(0, (img.offsetWidth * s - stage.clientWidth) / 2);
    var ly = Math.max(0, (img.offsetHeight * s - stage.clientHeight) / 2);
    photoViewerState.tx = Math.max(-lx, Math.min(lx, photoViewerState.tx));
    photoViewerState.ty = Math.max(-ly, Math.min(ly, photoViewerState.ty));
  }
  function syncPhotoViewerZoomIdx() {
    var s = photoViewerState.scale, best = 0, bd = 1e9;
    for (var i = 0; i < PHOTO_ZOOMS.length; i++) {
      var dd = Math.abs(PHOTO_ZOOMS[i] - s);
      if (dd < bd) { bd = dd; best = i; }
    }
    photoViewerState.zoomIdx = best;
  }
  function setPhotoViewerZoom(idx) {
    var i = Math.max(0, Math.min(PHOTO_ZOOMS.length - 1, idx));
    photoViewerState.zoomIdx = i;
    photoViewerState.scale = PHOTO_ZOOMS[i];
    photoViewerState.tx = 0;
    photoViewerState.ty = 0;
    animatePhotoViewerTransform();
  }
  // v189: pinch zoom + drag pan (Pointer Events — Android WebView/Chrome).
  // Stage par touch-action:none hai taake browser khud gesture na chheen le.
  var pvPointers = {};
  var pvPinch = null;
  var pvDrag = null;
  function pvStagePoint(clientX, clientY) {
    var r = $("photoViewerStage").getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  }
  function pvImgCenterStage() {
    var stage = $("photoViewerStage"), img = $("photoViewerImg");
    var r = img.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    return {
      x: (r.left + r.width / 2) - sr.left - photoViewerState.tx,
      y: (r.top + r.height / 2) - sr.top - photoViewerState.ty
    };
  }
  function pvPointerDown(e) {
    if (!photoViewerOpen()) return;
    pvPointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ids = Object.keys(pvPointers);
    var img = $("photoViewerImg");
    if (img) img.classList.remove("anim");
    if (ids.length === 2) {
      pvDrag = null;
      var p1 = pvPointers[ids[0]], p2 = pvPointers[ids[1]];
      pvPinch = {
        d0: Math.hypot(p2.x - p1.x, p2.y - p1.y),
        s0: photoViewerState.scale, tx0: photoViewerState.tx, ty0: photoViewerState.ty,
        c: pvImgCenterStage()
      };
    } else if (ids.length === 1 && photoViewerState.scale > 1) {
      pvDrag = { x0: e.clientX, y0: e.clientY, tx0: photoViewerState.tx, ty0: photoViewerState.ty };
    }
    try { $("photoViewerStage").setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }
  function pvPointerMove(e) {
    if (!pvPointers[e.pointerId]) return;
    pvPointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ids = Object.keys(pvPointers);
    if (ids.length === 2 && pvPinch) {
      var a = pvPointers[ids[0]], b = pvPointers[ids[1]];
      var d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d <= 0 || pvPinch.d0 <= 0) return;
      var s1 = Math.max(1, Math.min(PHOTO_ZOOM_MAX, pvPinch.s0 * d / pvPinch.d0));
      var k = s1 / pvPinch.s0;
      var f = pvStagePoint((a.x + b.x) / 2, (a.y + b.y) / 2);
      photoViewerState.scale = s1;
      photoViewerState.tx = f.x - pvPinch.c.x - (f.x - pvPinch.c.x - pvPinch.tx0) * k;
      photoViewerState.ty = f.y - pvPinch.c.y - (f.y - pvPinch.c.y - pvPinch.ty0) * k;
      clampPhotoViewerPan();
      applyPhotoViewerTransform();
    } else if (ids.length === 1 && pvDrag) {
      photoViewerState.tx = pvDrag.tx0 + (e.clientX - pvDrag.x0);
      photoViewerState.ty = pvDrag.ty0 + (e.clientY - pvDrag.y0);
      clampPhotoViewerPan();
      applyPhotoViewerTransform();
    }
  }
  function pvPointerEnd(e) {
    delete pvPointers[e.pointerId];
    var ids = Object.keys(pvPointers);
    if (ids.length < 2) pvPinch = null;
    if (ids.length === 0) {
      pvDrag = null;
      photoViewerState.scale = Math.max(1, Math.min(PHOTO_ZOOM_MAX, photoViewerState.scale));
      if (photoViewerState.scale === 1) { photoViewerState.tx = 0; photoViewerState.ty = 0; }
      clampPhotoViewerPan();
      syncPhotoViewerZoomIdx();
      animatePhotoViewerTransform();
    } else if (ids.length === 1) {
      var p = pvPointers[ids[0]];
      pvDrag = { x0: p.x, y0: p.y, tx0: photoViewerState.tx, ty0: photoViewerState.ty };
    }
  }
  function setPhotoViewerMsg(msg, ok) {
    var el = $("photoViewerMsg");
    if (!el) return;
    el.textContent = msg || "";
    el.className = "msg photo-viewer-msg" + (ok === true ? " ok" : ok === false ? " err" : "");
  }
  function openPhotoViewer(url, meta) {
    if (!/^data:image\/(jpeg|png|webp|gif);base64,/.test(String(url || ""))) return;
    meta = meta || {};
    var ov = $("photoViewerOverlay");
    if (!ov) return;
    var wasOpen = photoViewerOpen();
    photoViewerState.url = url;
    photoViewerState.fileName = meta.fileName || ("easy-khata-bill-" + (meta.date || todayLocal()) + ".jpg");
    var img = $("photoViewerImg");
    var err = $("photoViewerError");
    if (err) err.hidden = true;
    if (img) { img.style.transform = ""; img.hidden = false; img.src = url; }
    pvPointers = {}; pvPinch = null; pvDrag = null;
    var cap = $("photoViewerCaption");
    if (cap) cap.textContent = meta.caption || (meta.txn ? photoViewerCaptionFor(meta.txn) : "");
    var shareBtn = $("photoViewerShareBtn");
    if (shareBtn) shareBtn.hidden = !(navigator && typeof navigator.share === "function");
    setPhotoViewerMsg("");
    setPhotoViewerZoom(0);
    ov.hidden = false;
    document.body.classList.add("dialog-open");
    if (!wasOpen) {
      try { history.pushState({ ekPhoto: 1 }, ""); photoViewerState.pushed = true; }
      catch (e) { photoViewerState.pushed = false; }
    }
  }
  function closePhotoViewer(fromBack) {
    var ov = $("photoViewerOverlay");
    if (!ov || ov.hidden) return;
    ov.hidden = true;
    document.body.classList.remove("dialog-open");
    var img = $("photoViewerImg");
    if (img) img.removeAttribute("src");
    photoViewerState.url = null;
    photoViewerState.scale = 1; photoViewerState.tx = 0; photoViewerState.ty = 0;
    pvPointers = {}; pvPinch = null; pvDrag = null;
    if (!fromBack && photoViewerState.pushed) {
      photoViewerState.pushed = false;
      try { history.back(); } catch (e) { /* ignore */ }
    } else {
      photoViewerState.pushed = false;
    }
  }
  function photoViewerSave() {
    if (!photoViewerState.url) return;
    // v188 APK: WebView blob: downloads kaam nahi karte — native bridge
    // (APK v2.5 savePhoto) base64 le kar Downloads mein likhta hai aur
    // Toast se natija batata hai; is surat mein viewer khud kuch nahi kehta.
    try {
      var nb = window.EasyKhataNative;
      if (nb && typeof nb.savePhoto === "function") {
        var parts0 = String(photoViewerState.url || "").split(",");
        var mime0 = "image/jpeg";
        var mm0 = /^data:image\/(jpeg|png|webp|gif);base64,/.exec((parts0[0] || "") + ",");
        if (mm0) mime0 = "image/" + mm0[1];
        nb.savePhoto(parts0[1] || "", photoViewerState.fileName, mime0);
        return;
      }
    } catch (e) { /* neeche web fallback */ }
    try {
      var blob = dataUrlToBlob(photoViewerState.url);
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = photoViewerState.fileName;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      setPhotoViewerMsg(tr("Photo save ho gayi — Downloads mein dekhein."), true);
    } catch (e) {
      setPhotoViewerMsg(tr("Photo save nahi hui — dobara try karein."), false);
    }
  }
  function photoViewerShare() {
    if (!photoViewerState.url) return;
    if (!navigator || typeof navigator.share !== "function") {
      setPhotoViewerMsg(tr("Share nahi ho raha — Save se download karein."), false);
      return;
    }
    try {
      var blob = dataUrlToBlob(photoViewerState.url);
      var file = new File([blob], photoViewerState.fileName, { type: blob.type });
      if (navigator.canShare && !navigator.canShare({ files: [file] })) {
        setPhotoViewerMsg(tr("Share nahi ho raha — Save se download karein."), false);
        return;
      }
      navigator.share({ files: [file], title: tr("Bill ki photo") }).then(function () {
        setPhotoViewerMsg(tr("Photo share ho gayi."), true);
      }, function (err) {
        if (err && err.name === "AbortError") return; // user ne cancel kiya — khamoshi
        setPhotoViewerMsg(tr("Share nahi ho raha — Save se download karein."), false);
      });
    } catch (e) {
      setPhotoViewerMsg(tr("Share nahi ho raha — Save se download karein."), false);
    }
  }
  function resetTxnForm() {
    addForPersonId = null; // v218: purana detail-dost agle record mein na ghuse
    setSplitMode(false);
    editingId = null;
    $("txnFormTitle").textContent = tr("Naya record");
    $("txnForm").querySelector("[data-ek-save]").textContent = tr("Save karein");
    $("cancelEditBtn").hidden = true;
    $("txnAmount").value = "";
    $("txnNote").value = "";
    $("txnDate").value = todayLocal();
    clearTxnExtraFields(); // v113
    clearRepeatBox(); // v87: agle record par repeat dobara tick karna parega
    $("txnRepeatRow").hidden = false;
    setTxnMsg("");
  }
  function startEditTxn(id) {
    var t = null;
    txns.forEach(function (x) { if (x.id === id) t = x; });
    if (!t || t.created_by !== myId()) return;
    if (isTxnLocked(t)) { setTxnMsg(LOCK_MSG, false); return; } // settled history — handler-level guard
    showView("khata");
    setSplitMode(false);
    clearRepeatBox(); // v87: edit par repeat nahi — rule form se nahi badalta
    $("txnRepeatRow").hidden = true;
    var me = myId();
    var other = t.payer_id === me ? t.receiver_id : t.payer_id;
    var dir = t.payer_id === me ? "given" : "taken";
    editingId = id;
    $("txnPerson").value = other;
    cdSync($("txnPerson")); // v73: edit karte waqt dropdown label bhi us dost par le jao
    var radio = document.querySelector('input[name="txnDir"][value="' + dir + '"]');
    if (radio) radio.checked = true;
    $("txnAmount").value = roundRs(t.amount); // v209: purana decimal record bhi gol dikhe
    $("txnNote").value = t.note || "";
    $("txnDate").value = String(t.txn_date || "").slice(0, 10);
    $("txnCategory").value = cleanCategory(t.category); cdSync($("txnCategory")); // v113
    $("txnDueDate").value = String(t.due_date || "").slice(0, 10); // v113
    txnPhotoDataUrl = t.photo || null; // v113
    setTxnPhotoPreview(t.photo || null); // v126: preview + hint + remove button aik saath
    setTxnPhotoName(""); // v126: edit par file ka naam nahi pata (file input khaali hota hai)
    $("txnFormTitle").textContent = tr("Record badlein");
    $("txnForm").querySelector("[data-ek-save]").textContent = tr("Save karein");
    $("cancelEditBtn").hidden = false;
    $("txnForm").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  /* ---------- group split (split equally) ---------- */
  // v225: multi-payer split — pure hisaab (paisa/minor units, extraction-safe).
  // myPaidMinor: MAINE kitne diye (main "Aap ne diye" box). paidMinors: har
  // selected dost ne kitne diye (paisa, order = ids order).
  // KULL bill = mere diye + doston ke diye — pehle main box ko kull bill
  // samjha jata tha, is liye "maine 200, dost ne 30" par hissa 100 aur
  // udhaar 70 ban jata tha (sahi: kull 230, hissa 115, udhaar 85).
  // nets[i] = { paidMinor, shareMinor, netMinor } — net > 0: dost ko mujhe
  // dene hain, net < 0: mujhe dost ko dene hain, 0: barabar (koi record nahi).
  // Baaqi rupay (total % people) aakhri dost ke hisse mein — pehle wala rule.
  function splitMealNets(myPaidMinor, paidMinors) {
    // v209: hissa poore rupay mein — diye hue pehle rupay mein badlo,
    // phir baanto; wapas paisa (x100) mein do taake baaki code waisa hi chale.
    var myPaid = Math.round(myPaidMinor / 100);
    var paidRs = paidMinors.map(function (m) { return Math.round(m / 100); });
    var n = paidRs.length;
    var people = n + 1;
    var paidSum = 0;
    var i;
    for (i = 0; i < n; i++) paidSum += paidRs[i];
    var totalRs = myPaid + paidSum;
    if (myPaid < 0 || totalRs <= 0) return { nets: [], myPaidMinor: myPaid * 100, myShareMinor: 0, totalMinor: totalRs * 100, error: "badtotal" };
    var share = Math.floor(totalRs / people);
    var remainder = totalRs - share * people;
    var nets = [];
    for (i = 0; i < n; i++) {
      var sh = share + (i === n - 1 ? remainder : 0);
      nets.push({ paidMinor: paidRs[i] * 100, shareMinor: sh * 100, netMinor: (sh - paidRs[i]) * 100 });
    }
    return { nets: nets, myPaidMinor: myPaid * 100, myShareMinor: share * 100, totalMinor: totalRs * 100, error: "" };
  }
  function splitPaidMinors() {
    var ids = selectedSplitIds();
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      var inp = document.querySelector('#splitList input[data-split-paid="' + ids[i] + '"]');
      var v = inp ? parseFloat(inp.value) : 0;
      if (!v || v <= 0) { out.push(0); continue; }
      out.push(moneyToMinor(roundRs(v))); // v209: diye hue bhi poore rupay
    }
    return out;
  }
  // Paid boxes ki validation: "badpaid" | "". v225: "overpaid" khatam —
  // kull bill mere + doston ke diye se banta hai, dost ke diye kull se
  // zyada ho hi nahi sakte.
  function splitPaidError() {
    var ids = selectedSplitIds();
    for (var i = 0; i < ids.length; i++) {
      var inp = document.querySelector('#splitList input[data-split-paid="' + ids[i] + '"]');
      var v = inp ? parseFloat(inp.value) : 0;
      if (v && v < 0) return "badpaid";
    }
    return "";
  }
  function renderSplitList() {
    var me = myId();
    var html = "";
    profiles.forEach(function (p) {
      if (p.id === me) return;
      var pre = p.id === addForPersonId; // v218: detail wala dost pehle se tick
      html += '<label class="split-row"><span class="split-row-main"><input type="checkbox" data-split-person="' + esc(p.id) + '"' + (pre ? ' checked' : '') + '><span class="split-name">' + esc(p.name || p.email) + '</span></span><input class="split-paid-input" type="number" min="0" step="1" inputmode="numeric" placeholder="' + esc(tr("Diye")) + '" data-i18n-ph="Diye" data-split-paid="' + esc(p.id) + '"' + (pre ? '' : ' disabled') + '></label>';
    });
    myContacts.forEach(function (c) {
      // v154: profile se jura contact yahan dobara nahi (profile list mein
      // pehle se hai) — warna split ki value row-UUID hoti aur hissa ghalat
      // shakhs se jur jata.
      if (c.linked_profile_id) return;
      var isProfile = false;
      profiles.forEach(function (p) { if (p.id === c.id) isProfile = true; });
      if (isProfile) return;
      var preC = c.id === addForPersonId; // v218
      html += '<label class="split-row"><span class="split-row-main"><input type="checkbox" data-split-person="' + esc(c.id) + '"' + (preC ? ' checked' : '') + '><span class="split-name">' + esc(c.name || tr("Unknown")) + ' (manual)</span></span><input class="split-paid-input" type="number" min="0" step="1" inputmode="numeric" placeholder="' + esc(tr("Diye")) + '" data-i18n-ph="Diye" data-split-paid="' + esc(c.id) + '"' + (preC ? '' : ' disabled') + '></label>';
    });
    $("splitList").innerHTML = html || '<p class="empty">' + tr("Abhi koi dost nahi.") + '</p>';
    updateSplitHint();
  }
  function selectedSplitIds() {
    var ids = [];
    var boxes = document.querySelectorAll("#splitList input[data-split-person]:checked");
    for (var i = 0; i < boxes.length; i++) ids.push(boxes[i].getAttribute("data-split-person"));
    return ids;
  }
  function updateSplitHint() {
    var myPaid = roundRs(parseFloat($("txnAmount").value) || 0); // v225: main box = aap ne diye
    var ids = selectedSplitIds();
    if (!ids.length) { $("splitHint").textContent = tr("Pehle dost chunein, phir raqam likhein."); return; }
    var paidMinors = splitPaidMinors();
    var calc = splitMealNets(moneyToMinor(myPaid), paidMinors);
    if (calc.error) { $("splitHint").textContent = tr("Aap ne diye") + " + " + tr("Doston ne diye: ") + "— " + tr("Raqam 0 se zyada likhein."); return; }
    var total = moneyFromMinor(calc.totalMinor);
    var share = moneyFromMinor(calc.myShareMinor);
    var parts = [tr("Kull khana: ") + fmtRs(total) + " (" + tr("Aap ne diye: ") + fmtRs(myPaid) + ")"];
    parts.push(tr("Har aik ka hissa: ") + fmtRs(share));
    ids.forEach(function (id, idx) {
      var net = moneyFromMinor(calc.nets[idx].netMinor);
      var nm = profileName(id);
      if (net > 0) parts.push(nm + " " + tr("ko aap ko dene hain") + " " + fmtRs(net));
      else if (net < 0) parts.push(nm + " " + tr("ko aap ne dene hain") + " " + fmtRs(-net));
    });
    $("splitHint").textContent = parts.join(" · ");
  }
  function setSplitMode(on) {
    splitMode = on;
    $("txnSplit").checked = on;
    // v225: split mein main box "Aap ne diye" hai, kull bill nahi — label
    // saaf likho taake 200 (mere) + 30 (dost) = kull 230 khud ban jaye.
    var amtLabel = document.querySelector('label[for="txnAmount"]');
    if (amtLabel) amtLabel.textContent = on ? tr("Aap ne diye (Rs)") : tr("Raqam (Rs)");
    $("txnPersonRow").hidden = on;
    $("txnDirRow").hidden = on;
    $("splitBox").hidden = !on;
    // v87: split (kai dost) + repeat (aik dost) aik saath nahi — split on
    // ho to repeat hat jaye.
    if (on) { clearRepeatBox(); $("txnRepeatRow").hidden = true; }
    else { $("txnRepeatRow").hidden = false; }
    if (on) renderSplitList();
  }
  // v24: guest split — wahi barabar baant, sirf local store mein.
  function guestAddSplitTxns(amount, note, date, category, btn) { // v113: category flows in
    var ids = selectedSplitIds();
    if (!ids.length) { setTxnMsg(tr("Baantne ke liye kam se kam aik dost chunein."), false); return; }
    var perr = splitPaidError();
    if (perr === "badpaid") { setTxnMsg(tr("Diye hue paisay 0 se zyada likhein."), false); return; }
    var me = myId();
    var calc = splitMealNets(moneyToMinor(amount), splitPaidMinors()); // v225: amount = aap ne diye
    if (calc.error) { setTxnMsg(tr("Raqam 0 se zyada likhein."), false); return; }
    var totalMinor = calc.totalMinor;
    var splitDetail = buildSplitDetail(me, myName(), ids, ids.map(function (x) { return profileName(x); }), calc); // v247
    var saved = 0, splitTxnIds = []; // v232
    ids.forEach(function (id, idx) {
      var net = calc.nets[idx].netMinor;
      if (!net) return; // hissa barabar — koi record nahi
      var amt = moneyFromMinor(Math.abs(net));
      var splitRecId = newUuid(); splitTxnIds.push(splitRecId); // v232
      txns.unshift({
        id: splitRecId, payer_id: net > 0 ? me : id, receiver_id: net > 0 ? id : me, amount: amt,
        note: note, txn_date: date, category: category || null, // v113
        split_detail: splitDetail, // v247: poori split tafseel har user ke liye
        created_by: me, created_at: new Date().toISOString()
      });
      saved++;
    });
    saveGuestStore();
    linkPersonalSplit(amount, note, date, category, ids.map(function (x) { return profileName(x); }), splitTxnIds); // v232: sirf aap ne diye
    renderAll();
    resetTxnForm();
    if (!saved) {
      setTxnMsg(tr("Sab barabar — kisi par koi udhaar nahi bana."), true);
      confirmRecordSaved(tr("Record save ho gaya!"), tr("Sab ne apna hissa de diya — koi udhaar nahi bana."));
      return;
    }
    setTxnMsg(saved + tr(" records save ho gaye (barabar baant diye)!") + (saved < ids.length ? " " + (ids.length - saved) + tr(" dost ka hissa barabar tha.") : ""), true);
    confirmRecordSaved(tr("Record save ho gaya!"), saveSuccessDetailText(tr("%1 doston mein %2 baant diye"), ids.length, fmtRs(moneyFromMinor(totalMinor))));
  }
  function addSplitTxns(amount, note, date, category, btn) { // v113: category flows in
    var ids = selectedSplitIds();
    if (!ids.length) { setTxnMsg(tr("Baantne ke liye kam se kam aik dost chunein."), false); return; }
    var perr = splitPaidError();
    if (perr === "badpaid") { setTxnMsg(tr("Diye hue paisay 0 se zyada likhein."), false); return; }
    var me = myId();
    var calc = splitMealNets(moneyToMinor(amount), splitPaidMinors()); // v225: amount = aap ne diye
    if (calc.error) { setTxnMsg(tr("Raqam 0 se zyada likhein."), false); return; }
    var totalMinor = calc.totalMinor;
    var splitDetail = buildSplitDetail(me, myName(), ids, ids.map(function (x) { return profileName(x); }), calc); // v247
    var splitNote = splitNoteWithDetail(note, splitDetail); // v247: detail note marker mein — har participant ko milegi
    var jobs = [];
    ids.forEach(function (id, idx) {
      var net = calc.nets[idx];
      if (!net.netMinor) return; // hissa barabar — koi record nahi
      var amt = moneyFromMinor(Math.abs(net.netMinor));
      jobs.push({ id: id, netMinor: net.netMinor, paidMinor: net.paidMinor, shareMinor: net.shareMinor,
        recBody: { id: newUuid(), workspace_id: currentWorkspaceId,
          payer_id: net.netMinor > 0 ? me : id, receiver_id: net.netMinor > 0 ? id : me, amount: amt,
          note: splitNote, txn_date: date, category: category || null, created_by: me } }); // v113 + v247 split detail
    });
    if (btn) btn.disabled = true;
    if (!jobs.length) {
      if (btn) btn.disabled = false;
      linkPersonalSplit(amount, note, date, category, ids.map(function (x) { return profileName(x); }), []); // v232: hissa barabar par jaib se gaya
      resetTxnForm();
      setTxnMsg(tr("Sab barabar — kisi par koi udhaar nahi bana."), true);
      confirmRecordSaved(tr("Record save ho gaya!"), tr("Sab ne apna hissa de diya — koi udhaar nahi bana."));
      return;
    }
    // v212: OPTIMISTIC SPLIT — saare records foran dikhao (unshift + renderAll),
    // POSTs peeche se, aik aik karke. Pehle: har POST + aakhir mein loadAll —
    // doston ko apna hissa sab POSTs + reload ke baad hi nazar aata tha.
    jobs.forEach(function (job) { txns.unshift(Object.assign({ created_at: new Date().toISOString() }, job.recBody)); });
    saveCache();
    var splitLinkId = linkPersonalSplit(amount, note, date, category, ids.map(function (x) { return profileName(x); }), jobs.map(function (j) { return j.recBody.id; })); // v232
    renderAll();
    resetTxnForm();
    setTxnMsg(jobs.length + tr(" records save ho gaye (barabar baant diye)!"), true);
    confirmRecordSaved(tr("Record save ho gaya!"), saveSuccessDetailText(tr("%1 doston mein %2 baant diye"), ids.length, fmtRs(moneyFromMinor(totalMinor))));
    if (btn) btn.disabled = false;
    var done = 0, failed = 0, i = 0, offlineSaved = false;
    function next() {
      if (i >= jobs.length) {
        if (failed && failed >= jobs.length && splitLinkId) unlinkPersonalFromTxn(splitLinkId); // v232: saare fail = personal bhi wapas
        if (failed) { setTxnMsg(done + tr(" records save ho gaye, ") + failed + tr(" fail — dobara check karein."), false); crudFail(done + tr(" records save ho gaye, ") + failed + tr(" fail hue."), ""); }
        else if (offlineSaved) setTxnMsg(jobs.length + tr(" records phone mein save ho gaye. Internet aate hi update ho jayenge!"), true);
        return;
      }
      var job = jobs[i++];
      var recBody = job.recBody;
      sb("khata_transactions", { method: "POST", prefer: "return=representation", body: recBody }).then(function (res) {
        if (res.ok) {
          done++;
          var created = res.body && res.body[0];
          if (created) {
            for (var j = 0; j < txns.length; j++) { if (txns[j].id === recBody.id) { txns[j] = created; break; } }
            saveCache();
            var body = splitNotifBodyFor(created, job.id, job.paidMinor, job.shareMinor, totalMinor);
            triggerPush(job.id, myName() + " ne record add kiya", body, created.id, "record");
          }
        } else if (isTransientResponse(res)) {
          // v260: transient (408/429/5xx) par rollback+data-loss nahi — queue karo.
          queueOp({ key: newUuid(), op: "insert", table: "khata_transactions", id: recBody.id, body: recBody, ts: Date.now() });
          saveCache(); done++; offlineSaved = true;
        } else {
          failed++;
          // v212: rollback — is dost ka optimistic record wapas lo.
          txns = txns.filter(function (x) { return x.id !== recBody.id; });
          saveCache();
          renderAll();
        }
        next();
      })
      .catch(function () {
        // Network error: row pehle se local hai — sirf outbox mein queue karo.
        queueOp({ key: newUuid(), op: "insert", table: "khata_transactions", id: recBody.id, body: recBody, ts: Date.now() });
        saveCache();
        done++;
        offlineSaved = true;
        next();
      });
    }
    next();
  }

  // v87: repeat form — frequency badle to din ki options dobara banao.
  // Default din txn ki tareekh se (monthly: usi tareekh, weekly: usi din).
  function fillRepeatDayOptions() {
    var freq = $("txnRepeatFreq").value;
    var sel = $("txnRepeatDay");
    var prev = sel.value;
    sel.innerHTML = "";
    if (freq === "weekly") {
      for (var i = 1; i <= 7; i++) {
        var o = document.createElement("option");
        o.value = String(i);
        o.textContent = WEEKDAYS_UR[i - 1];
        sel.appendChild(o);
      }
    } else {
      for (var d = 1; d <= 28; d++) {
        var o2 = document.createElement("option");
        o2.value = String(d);
        o2.textContent = tr("Mahine ki ") + d + tr(" tareekh");
        sel.appendChild(o2);
      }
    }
    var dd = parseISODate($("txnDate").value || todayLocal());
    var defVal = freq === "weekly"
      ? String(dd ? (dd.getDay() === 0 ? 7 : dd.getDay()) : 1)
      : String(dd ? Math.min(28, dd.getDate()) : 1);
    // NOTE: options bharte hi select pehli option (1) auto-select kar leta
    // hai — is liye value hamesha set karo, sirf khaali hone par nahi.
    sel.value = prev || defVal;
    if (!sel.value) sel.value = defVal; // prev is frequency mein maujood nahi (misal: 28 weekly)
    cdSync(sel); // v73: options badle to button label/menu dobara banao
    updateRepeatHint();
  }
  function updateRepeatHint() {
    var el = $("repeatHint");
    if (!el) return;
    var date = $("txnDate").value || todayLocal();
    var freq = $("txnRepeatFreq").value;
    var day = parseInt($("txnRepeatDay").value || "1", 10);
    var next = nextRecurringDate(freq, day, date);
    el.textContent = tr("Pehla repeat: ") + next + tr(" — us ke baad ") + (freq === "weekly" ? tr("har hafta usi din") : tr("har mahine ki ") + day + tr(" tareekh")) + ".";
  }
  function clearRepeatBox() {
    var rep = $("txnRepeat");
    if (rep) rep.checked = false;
    var box = $("repeatBox");
    if (box) box.hidden = true;
  }
  // v87: form se rule banao — txn save hone ke BAAD hi (txn fail ho to rule nahi).
  function maybeCreateRecurringRule(body) {
    var rep = $("txnRepeat");
    if (!rep || !rep.checked || editingId) return;
    var freq = $("txnRepeatFreq").value || "monthly";
    var day = parseInt($("txnRepeatDay").value || "1", 10) || 1;
    var rule = {
      id: newUuid(), owner_id: myId(), workspace_id: currentWorkspaceId,
      payer_id: body.payer_id, receiver_id: body.receiver_id,
      amount: body.amount, note: body.note || "",
      frequency: freq, day_value: day,
      next_due: nextRecurringDate(freq, day, body.txn_date),
      is_active: true, created_at: new Date().toISOString()
    };
    recurringRules.push(rule);
    renderRecurringList();
    if (guestMode) { saveGuestStore(); return; }
    sb("khata_recurring", { method: "POST", prefer: "return=representation", body: rule })
      .then(function (res) {
        if (res.ok) { saveCache(); return; }
        if (isTransientResponse(res) || res.status === 409) {
          if (res.status !== 409) queueOp({ key: newUuid(), op: "insert", table: "khata_recurring", id: rule.id, body: rule, ts: Date.now() });
          saveCache();
          return;
        }
        setTxnMsg(tr("Record save ho gaya, lekin recurring rule save nahi hua — dobara try karein."), false);
      }).catch(function () {
        queueOp({ key: newUuid(), op: "insert", table: "khata_recurring", id: rule.id, body: rule, ts: Date.now() });
        saveCache();
      });
  }
  function addTxn(e) {
    e.preventDefault();
    if (!dbReady) { setTxnMsg(tr("App abhi tayyar nahi. Barah-e-karam support se rabta karein."), false); return; }
    var person = $("txnPerson").value;
    var dir = (document.querySelector('input[name="txnDir"]:checked') || {}).value || "given";
    var amount = parseFloat($("txnAmount").value);
    var note = $("txnNote").value.trim();
    var date = $("txnDate").value;
    var category = cleanCategory($("txnCategory").value); // v113
    var dueDate = $("txnDueDate").value || null; // v113
    var photo = txnPhotoDataUrl || null; // v113
    if (!splitMode && !person) { setTxnMsg(tr("Pehle dost chunein."), false); return; }
    // v225: split mein "Aap ne diye" khaali/0 ho sakta hai (dost ne sab
    // diya ho); kull 0 ho to split saver khud rok deta hai.
    if (splitMode && isNaN(amount)) amount = 0;
    if (isNaN(amount) || amount < 0 || (!splitMode && amount <= 0)) { setTxnMsg(tr("Raqam 0 se zyada likhein."), false); return; }
    if (amount > 10000000) { setTxnMsg(tr("Raqam zyada se zyada Rs 10,000,000 ho sakti hai."), false); return; }
    if (note.length > 500) { setTxnMsg(tr("Note zyada se zyada 500 harf ka ho sakta hai."), false); return; }
    amount = roundRs(amount); // v209: decimal ho to poora rupee bana do — paisa kabhi save nahi
    if (!date) { setTxnMsg(tr("Tareekh likhein."), false); return; }
    // v180: save popup ki detail — person/dir/amount yahan pakke hain.
    var saveDetail = saveSuccessDetailText(dir === "given" ? tr("%1 ko %2 diye") : tr("%1 se %2 liye"), profileName(person), fmtRs(amount));
    // v221: v217 mein form div ban gaya aur save button type=button
    // data-ek-save ho gaya — purana e.target.querySelector('button[type=
    // "submit"]') crash kar deta tha (fake event mein target hai hi nahi,
    // submit button bhi nahi raha), record chup-chaap save nahi hota tha.
    var btn = $("txnForm").querySelector("[data-ek-save]");
    if (splitMode && !editingId) {
      if (guestMode) { guestAddSplitTxns(amount, note, date, category, btn); return; }
      addSplitTxns(amount, note, date, category, btn);
      return;
    }
    var me = myId();
    // v247: split record edit ho to us ki split tafseel zaya na ho —
    // note dobara marker ke saath save ho (guest mein split_detail field).
    var editingSplitDetail = null;
    if (editingId) {
      txns.forEach(function (x) { if (x.id === editingId) { normalizeSplitTxn(x); editingSplitDetail = x.split_detail || null; } });
    }
    var body = {
      payer_id: dir === "given" ? me : person,
      receiver_id: dir === "given" ? person : me,
      amount: amount,
      note: editingSplitDetail && !guestMode ? splitNoteWithDetail(note, editingSplitDetail) : note,
      txn_date: date,
      category: category, due_date: dueDate, photo: photo, // v113
      created_by: me,
      workspace_id: currentWorkspaceId
    };
    if (btn) btn.disabled = true;
    var recId = newUuid(); // client UUID pehle se — lost response par retry duplicate nahi banayega
    if (guestMode) {
      // v24: guest record — sirf local store, koi server call, koi
      // notification, koi push nahi. Settled history yahan bhi locked hai.
      if (editingId) {
        var editId = editingId;
        var gt = null;
        txns.forEach(function (x) { if (x.id === editId) gt = x; });
        if (gt && isTxnLocked(gt)) { if (btn) btn.disabled = false; setTxnMsg(LOCK_MSG, false); return; }
        if (gt) {
          gt.payer_id = body.payer_id; gt.receiver_id = body.receiver_id;
          gt.amount = body.amount; gt.note = body.note; gt.txn_date = body.txn_date;
          gt.category = body.category || null; gt.due_date = body.due_date || null; gt.photo = body.photo || null; // v113
        }
        saveGuestStore();
        if (gt) updatePersonalFromTxn(gt); // v232
        renderAll();
        resetTxnForm();
        setTxnMsg(tr("Record update ho gaya!"), true);
        confirmRecordSaved(tr("Record update ho gaya!"), saveDetail);
        if (btn) btn.disabled = false;
        return;
      }
      txns.unshift(Object.assign({ id: recId, created_at: new Date().toISOString() }, body));
      saveGuestStore();
      linkPersonalFromTxn(Object.assign({ id: recId }, body)); // v232
      renderAll();
      maybeCreateRecurringRule(body); // v87: repeat tick ho to rule bane
      clearRepeatBox();
      $("txnAmount").value = "";
      $("txnNote").value = "";
      clearTxnExtraFields(); // v113
      setTxnMsg(tr("Record save ho gaya!"), true);
      confirmRecordSaved(tr("Record save ho gaya!"), saveDetail);
      if (btn) btn.disabled = false;
      return;
    }
    if (editingId) {
      var editId = editingId;
      // v212: optimistic edit — purani values snapshot lo, tabdeeli foran
      // dikhao (applyTxnUpdateLocal: saveCache + renderAll), PATCH peeche se.
      // Kamyabi par loadAll NAHI (pehle poora reload hota tha); sakht ghalti
      // par purani values wapas (rollback) + user ko batao.
      var gtEdit = null;
      txns.forEach(function (x) { if (x.id === editId) gtEdit = x; });
      var oldBody = gtEdit ? { payer_id: gtEdit.payer_id, receiver_id: gtEdit.receiver_id, amount: gtEdit.amount, note: gtEdit.note, txn_date: gtEdit.txn_date, category: gtEdit.category, due_date: gtEdit.due_date, photo: gtEdit.photo } : null;
      if (gtEdit) applyTxnUpdateLocal(editId, body);
      updatePersonalFromTxn(Object.assign({ id: editId }, body)); // v232
      resetTxnForm();
      setTxnMsg(tr("Record update ho gaya!"), true);
      confirmRecordSaved(tr("Record update ho gaya!"), saveDetail);
      if (btn) btn.disabled = false;
      sb("khata_transactions?id=eq." + encodeURIComponent(editId), { method: "PATCH", prefer: "return=minimal", body: body })
        .then(function (res) {
          if (!res.ok) {
            if(isTransientResponse(res)){markConnectionIssue();offlineTxnUpdate(editId,body);setTxnMsg(tr("Server se rabta nahi ho saka") + saveErrDetail(res) + tr(". Tabdeeli phone mein save ho gayi; thodi der mein khud update ho jayegi."),true);return;}
            if (gtEdit && oldBody) { applyTxnUpdateLocal(editId, oldBody); updatePersonalFromTxn(Object.assign({ id: editId }, oldBody)); } // v212 rollback + v232
            setTxnMsg(tr("Tabdeeli save nahi hui") + saveErrDetail(res) + tr(" — dobara try karein."), false); crudFail(tr("Tabdeeli save nahi hui."), serverReason(res)); return;
          }
          if (!gtEdit) loadAll(); // v212: record local state mein tha hi nahi (doosre device se) — taaza data lao
        }).catch(function () {
          offlineTxnUpdate(editId, body);
          setTxnMsg(tr("Tabdeeli save ho gayi. Internet aate hi update ho jayegi."), true);
        });
      return;
    }
    // v212: OPTIMISTIC SAVE — record tap karte hi foran dikhao (unshift +
    // saveCache + renderAll, bilkul guest path jaisa), POST peeche se sync ho.
    // Pehle: POST (600ms–2s) + loadAll (poora reload) ke baad hi record
    // nazar aata tha. Ab: ~30ms mein dikhta hai. Kamyabi par loadAll NAHI —
    // server row usi id se local row mein merge hoti hai. Aarzi ghalti
    // (offline/timeout) par record phone mein rehta hai + outbox mein queue
    // hota hai (flushOutbox baad mein bhejta hai). Sakht ghalti (400/403)
    // par record wapas liya jata hai (rollback) + user ko bataya jata hai.
    var optimistic = Object.assign({ id: recId, created_at: new Date().toISOString() }, body);
    txns.unshift(optimistic);
    saveCache();
    linkPersonalFromTxn(optimistic); // v232
    renderAll();
    maybeCreateRecurringRule(body); // v87: repeat tick ho to rule bane
    clearRepeatBox();
    $("txnAmount").value = "";
    $("txnNote").value = "";
    clearTxnExtraFields(); // v113
    setTxnMsg(tr("Record save ho gaya!"), true);
    confirmRecordSaved(tr("Record save ho gaya!"), saveDetail);
    if (btn) btn.disabled = false;
    sb("khata_transactions", { method: "POST", prefer: "return=representation", body: optimistic })
      .then(function (res) {
        if (!res.ok) {
          if(isTransientResponse(res)){
            markConnectionIssue();
            // v212: row pehle se local hai — sirf outbox mein queue karo (offlineTxnInsert dobara unshift kar deta, duplicate ban jata).
            queueOp({ key: newUuid(), op: "insert", table: "khata_transactions", id: recId, body: optimistic, ts: Date.now() });
            saveCache();
            setTxnMsg(tr("Server se rabta nahi ho saka") + saveErrDetail(res) + tr(". Record phone mein save ho gaya; thodi der mein khud update ho jayega."), true);
            return;
          }
          // v212: rollback — optimistic record wapas lo, user ko batao.
          txns = txns.filter(function (x) { return x.id !== recId; });
          unlinkPersonalFromTxn(recId); // v232
          saveCache();
          renderAll();
          setTxnMsg(tr("Record save nahi hua") + saveErrDetail(res) + tr(" — dobara try karein."), false); crudFail(tr("Record save nahi hua."), serverReason(res)); return;
        }
        var created = res.body && res.body[0];
        if (created) {
          for (var j = 0; j < txns.length; j++) { if (txns[j].id === recId) { txns[j] = created; break; } }
          saveCache();
          triggerPush(person, myName() + " ne record add kiya", notifBodyFor(created, person), created.id, "record");
        }
      }).catch(function () {
        // v212: network fail = aarzi — row local rehti hai, sirf queue karo.
        queueOp({ key: newUuid(), op: "insert", table: "khata_transactions", id: recId, body: optimistic, ts: Date.now() });
        saveCache();
        setTxnMsg(tr("Record save ho gaya. Internet aate hi update ho jayega."), true);
      });
  }

  // v24.11: Delete = SIRF apne liye hide (khata_txn_hidden). App kabhi real
  // DELETE nahi bhejta — na normal view se, na admin apne normal account
  // se (admin CRUD sirf Admin Panel ke andar hota hai). Doosre dost ki
  // history, totals aur balances bilkul nahi badalte.
  function hideTxnOnline(id, deleteDetail) {
    return sb("khata_txn_hidden", { method: "POST", prefer: "return=minimal", body: { txn_id: id, user_id: myId() } })
      .then(function (res) {
        if (!res.ok && res.status !== 409) {
          if(isTransientResponse(res)){markConnectionIssue();offlineTxnHide(id);setTxnMsg(tr("Server se rabta nahi ho saka") + saveErrDetail(res) + tr(". Record hide kar diya gaya; thodi der mein khud update ho jayega."),true);try{confirmRecordSaved(tr("Record delete ho gaya!"),deleteDetail||"");}catch(e){}return true;}
          setTxnMsg(tr("Record hataya nahi gaya") + saveErrDetail(res) + tr(" — dobara try karein."), false); crudFail(tr("Record hataya nahi gaya."), serverReason(res)); return false;
        }
        hiddenTxnIds[id] = true;
        saveCache();
        renderAll();
        setTxnMsg(tr("Record history se hide ho gaya — total aur friend balance same hain."), true);
        try { confirmRecordSaved(tr("Record delete ho gaya!"), deleteDetail || ""); } catch (e) {} // v245: delete popup + awaz
        return true;
      }).catch(function () {
        offlineTxnHide(id);
        setTxnMsg(tr("Record history se hide ho gaya. Balance par koi asar nahi padega."), true);
        try { confirmRecordSaved(tr("Record delete ho gaya!"), deleteDetail || ""); } catch (e) {} // v245
        return true;
      });
  }
  function deleteTxn(id) {
    var t = null;
    txns.forEach(function (x) { if (x.id === id) t = x; });
    if (!t) return;
    if (isTxnLocked(t)) { setTxnMsg(LOCK_MSG, false); return; } // settled history — handler-level guard
    if (t.payer_id !== myId() && t.receiver_id !== myId()) return; // sirf involved user apne liye hide kar sakta hai (admin bhi normal view mein aam user hai)
    var deleteDetail = saveSuccessDetailText(t.payer_id === myId() ? tr("%1 ko %2 diye") : tr("%1 se %2 liye"), profileName(t.payer_id === myId() ? t.receiver_id : t.payer_id), fmtRs(t.amount)) + (t.note ? " — " + t.note : "");
    askDoubleConfirm("Record history se hatayein?", tr("Ye record sirf history se hide hoga. Aapka total balance aur dost ki list ka balance bilkul change nahi hoga. Doosre dost ko bhi koi fark nahi parega."), "History se hatayein", function () {
    if (guestMode) {
      // Guest history hide only: preserve the underlying transaction for balances.
      hiddenTxnIds[id] = true;
      saveGuestStore();
      unlinkPersonalFromTxn(id); // v232
      renderAll();
      setTxnMsg(tr("Record delete ho gaya."), true);
      try { confirmRecordSaved(tr("Record delete ho gaya!"), deleteDetail); } catch (e) {} // v245: guest delete popup + awaz
      return;
    }
    hideTxnOnline(id, deleteDetail).then(function (ok) { if (ok) unlinkPersonalFromTxn(id); }); // v232
    });
  }

  /* ---------- wire up ---------- */
  $("tabLogin").addEventListener("click", function () { authMode = "login"; renderAuthMode(); });
  $("tabSignup").addEventListener("click", function () { authMode = "signup"; renderAuthMode(); });
  $("signupJoinCommunityBtn").addEventListener("click",function(){
    var opening=$("signupJoinCommunityPanel").hidden;
    $("signupJoinCommunityPanel").hidden=!opening;
    $("signupCommunityCreateHint").hidden=true;
    $("signupJoinCommunityBtn").setAttribute("aria-expanded",String(opening));
    $("signupCreateCommunityBtn").setAttribute("aria-expanded","false");
    if(opening){
      saveSignupCommunityIntent("join","");
      loadSignupCommunityDirectory($("signupCommunitySearch").value||"");
      $("signupCommunitySearch").focus();
    }else{saveSignupCommunityIntent("join","");}
  });
  $("signupCreateCommunityBtn").addEventListener("click",function(){
    var opening=$("signupCommunityCreateHint").hidden;
    $("signupJoinCommunityPanel").hidden=true;
    $("signupCommunityCreateHint").hidden=!opening;
    $("signupJoinCommunityBtn").setAttribute("aria-expanded","false");
    $("signupCreateCommunityBtn").setAttribute("aria-expanded",String(opening));
    saveSignupCommunityIntent("create","");
  });
  $("signupCommunitySearch").addEventListener("input",function(){
    var value=this.value;clearTimeout(window._signupCommunitySearchTimer);
    window._signupCommunitySearchTimer=setTimeout(function(){loadSignupCommunityDirectory(value);},250);
  });
  $("authSubmitBtn").addEventListener("click", doAuth);
  // v139: login screen internet check — sirf tap par chalta hai.
  var netCheckBtnEl = $("netCheckBtn");
  if (netCheckBtnEl) netCheckBtnEl.addEventListener("click", runNetCheck);
  // v24: guest mode — aik tap, koi email/password nahi.
  $("guestBtn").addEventListener("click", enterGuestMode);
  function setGuestNameMsg(text, ok) {
    var el = $("guestNameMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (ok ? " ok" : text ? " err" : "");
  }
  $("guestSaveNameBtn").addEventListener("click", function () {
    if (!guestMode) return;
    var nm = $("guestNameInput").value.trim();
    if (!nm) { setGuestNameMsg(tr("Apna naam likhein."), false); return; }
    if (nm.length > 80) { setGuestNameMsg(tr("Naam 80 harf se zyada nahi ho sakta."), false); return; }
    guestMeName = nm;
    if (profiles.length) profiles[0].name = nm;
    saveGuestStore();
    renderAll();
    setGuestNameMsg(tr("Naam save ho gaya! ✓"), true);
  });
  // v24: guest mode se account banayein — login screen signup mode mein
  // khulti hai; guest store mehfooz rehta hai, signup ke baad migration
  // ki offer aati hai.
  $("guestCreateAccountBtn").addEventListener("click", function () {
    authMode = "signup";
    showAuth();
  });
  // v24: guest mode se bahar — login screen; guest store mehfooz rehta hai.
  $("guestExitBtn").addEventListener("click", function () { showAuth(); });
  $("forgotLink").addEventListener("click", function () { showForgot(true); });
  wireEye("authEye", "authPassword");
  wireEye("resetEye1", "resetPassword");
  wireEye("resetEye2", "resetPassword2");
  wireEye("changeEye1", "newPass1");
  wireEye("changeEye2", "newPass2");
  wireEye("adminEye1", "adminNewPass1");
  wireEye("adminEye2", "adminNewPass2");
  $("forgotBackBtn").addEventListener("click", function () { showForgot(false); });
  $("forgotSendBtn").addEventListener("click", doForgot);
  $("resetBtn").addEventListener("click", doReset);
  $("authPassword").addEventListener("keydown", function (e) { if (e.key === "Enter") doAuth(); });
  $("logoutBtn").addEventListener("click", function () { if (guestMode) return; saveSession(null); showAuth(); }); // v120: guest mein Logout ka koi matlab nahi
  $("navKhata").addEventListener("click", function () { showView("khata"); });
  $("navMap").addEventListener("click", function () { showView("map"); }); // v140
  $("navAccount").addEventListener("click", function () { showView("account"); renderAccount(); });
  $("headerAvatarBtn").addEventListener("click", function () { showView("account"); renderAccount(); }); // v158: header pic → Account (navAccount jaisa)
  $("headerTitleBtn").addEventListener("click", function () { showView("khata"); window.scrollTo(0, 0); }); // v168: header title → Ledger home
  $("navAdminBtn").addEventListener("click", showAdminView);
  $("adminBackBtn").addEventListener("click", function () { appBack(); }); // v213: system back jaisa
  // v212: search type karte waqt har keystroke par poori list dobara render
  // hoti thi — tez type karne par bekaar renders. 120ms debounce: rukne par
  // aik dafa render ho (list wahi, bas kam kaam).
  var peopleSearchTimer = null;
  $("peopleSearch").addEventListener("input", function (e) { peopleSearchText = e.target.value; if (peopleSearchTimer) clearTimeout(peopleSearchTimer); peopleSearchTimer = setTimeout(function () { peopleSearchTimer = null; renderPeople(); renderSuggestions(); }, 120); }); // v147: search karte waqt suggestions chhup jati hain
  $("detailBackBtn").addEventListener("click", function () { appBack(); }); // v213: system back jaisa
  // v152: History — All Records kholo (taaza render) / wapas Khata par jao. (v150 correction: doston ki list main page par wapas, History mein sirf records.)
  $("historyJumpBtn").addEventListener("click", function () { showView("history"); renderTxnFilterOptions(); renderTxns(); });
  $("historyBackBtn").addEventListener("click", function () { appBack(); }); // v213: system back jaisa
  $("detailShareBtn").addEventListener("click", function () { if (detailPersonId) sharePerson(detailPersonId); });
  $("detailWaBtn").addEventListener("click", function () { if (detailPersonId) remindPerson(detailPersonId); });
  $("detailBellBtn").addEventListener("click", function () { if (detailPersonId) sendDetailBellNotif(); }); // v198: profile header bell — dost ko yaad-dihani
  $("detailSettleBtn").addEventListener("click", function () { if (detailPersonId) settlePerson(detailPersonId); });
  $("detailPdfBtn").addEventListener("click", function () { if (detailPersonId) exportPersonPdf(detailPersonId); }); // v24.7: per-person PDF Report
  $("detailXlsxBtn").addEventListener("click", function () { if (detailPersonId) exportPersonXlsx(detailPersonId); }); // v24.9: per-person Excel Report
  $("detailRemoveBtn").addEventListener("click", function () { if (detailPersonId) deleteContact(detailPersonId); });
  if ($("detailLinkBtn")) $("detailLinkBtn").addEventListener("click", function () { if (detailPersonId) manualMergeContact(detailPersonId); });
  $("detailDiyeBtn").addEventListener("click", function () { if (detailPersonId) openAddFor(detailPersonId, "given"); });
  $("detailLiyeBtn").addEventListener("click", function () { if (detailPersonId) openAddFor(detailPersonId, "taken"); });
  $("acctEditBtn").addEventListener("click", function () { var b = $("acctPhoneBox"); b.hidden = !b.hidden; if (!b.hidden) fillProfileForm(); });
  $("acctShareBtn").addEventListener("click", shareAll);
  $("acctShareMenuBtn").addEventListener("click", shareAll);
  $("acctLedgerBtn").addEventListener("click", function () {
    showView("khata");
    var card = $("ledgerCard");
    if (card) setTimeout(function () { card.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
  });
  $("acctBackupBtn").addEventListener("click", exportCsv);
  $("acctJsonBackupBtn").addEventListener("click", exportJsonBackup); // v77: JSON backup
  $("acctJsonRestoreBtn").addEventListener("click", function () { $("acctJsonRestoreInput").click(); });
  $("acctJsonRestoreInput").addEventListener("change", onJsonRestoreFile);
  $("acctPinLockBtn").addEventListener("click", managePinLock); // v78: PIN set/change/band
  $("acctLockNowBtn").addEventListener("click", showPinLock); // v78: abhi lock karein
  $("pinLockUnlockBtn").addEventListener("click", tryPinUnlock);
  $("pinLockForgotBtn").addEventListener("click", pinForgot);
  document.querySelectorAll("[data-pin-key]").forEach(function (b) { b.addEventListener("click", function () { pinKeyPress(b.getAttribute("data-pin-key")); }); });
  document.addEventListener("keydown", function (e) {
    var o = $("pinLockOverlay");
    if (!o || o.hidden) return;
    if (/^\d$/.test(e.key)) pinKeyPress(e.key);
    else if (e.key === "Backspace") pinKeyPress("del");
    else if (e.key === "Enter") tryPinUnlock();
  });
  $("acctPdfBtn").addEventListener("click", exportPdf); // v24.5: PDF Report
  $("acctXlsxBtn").addEventListener("click", exportXlsx); // v24.9: Excel Report
  $("acctPushBtn").addEventListener("click", enablePushFromButton);
  $("acctLocBtn").addEventListener("click", onLocToggle); // v140: location sharing toggle
  $("mapRefreshBtn").addEventListener("click", refreshMap); // v140: map refresh
  // v146: guest popup ka "Login karein" button — popup HTML Leaflet
  // banata hai (marker par alag listener nahi lag sakta), is liye
  // delegated listener: popup ke andar [data-map-login] par tap ho to
  // login screen kholo. Logged-in card mein ye attribute hota hi nahi.
  document.addEventListener("click", function (ev) {
    var t = ev && ev.target && ev.target.closest ? ev.target.closest("[data-map-login]") : null;
    if (!t) return;
    if (ev.preventDefault) ev.preventDefault();
    showAuth();
  });
  // v147: suggestion card ke buttons — card HTML render hota hai (kisi
  // marker par listener nahi lag sakta), is liye delegated listener.
  document.addEventListener("click", function (ev) {
    if (!ev || !ev.target || !ev.target.closest) return;
    var dis = ev.target.closest("[data-suggest-dismiss]");
    if (dis) { if (ev.preventDefault) ev.preventDefault(); dismissSuggestion(dis.getAttribute("data-suggest-dismiss")); return; }
    var add = ev.target.closest("[data-suggest-add]");
    if (add) {
      if (add.disabled) return; // double-tap guard
      add.disabled = true;
      if (ev.preventDefault) ev.preventDefault();
      addSuggestFriend(add.getAttribute("data-suggest-add"));
    }
  });
  $("mapShareBtn").addEventListener("click", function () { shareMyLocation(setMapMsg).then(function (ok) { if (ok) refreshMap(); }); }); // v141: zero-sharer CTA
  // v151: Khata Card (QR + copy link), Card view (back + add friend), Nearby refresh, Install.
  $("khataCardQrBtn").addEventListener("click", showKhataCardQr);
  $("khataCardCopyBtn").addEventListener("click", copyKhataCardLink);
  $("cardBackBtn").addEventListener("click", function () { appBack(); }); // v213: system back jaisa
  $("cardAddFriendBtn").addEventListener("click", function () {
    var b = $("cardAddFriendBtn");
    var id = b && b.getAttribute("data-card-add");
    if (!id || (b && b.disabled)) return;
    b.disabled = true;
    addCardFriend(id);
  });
  $("nearbyRefreshBtn").addEventListener("click", refreshNearbyShops);
  $("acctInstallBtn").addEventListener("click", onInstallBtn);
  // v151: Nearby filter chips + Map/Nearby tabs — static buttons, aik delegated listener.
  document.addEventListener("click", function (ev) {
    if (!ev || !ev.target || !ev.target.closest) return;
    var f = ev.target.closest("[data-nearby-filter]");
    if (f) {
      nearbyFilter = f.getAttribute("data-nearby-filter") || "All";
      document.querySelectorAll("[data-nearby-filter]").forEach(function (b) { b.classList.toggle("is-active", b === f); });
      renderNearbyShops();
      return;
    }
    var tab = ev.target.closest("[data-map-tab]");
    if (tab) showMapTab(tab.getAttribute("data-map-tab") || "map");
  });
  $("mapRetryBtn").addEventListener("click", retryMapTiles); // v141: tiles dobara mangwao
  $("mapLocateBtn").addEventListener("click", locateMe); // v142: tr("Meri location") — map apni location par centre karo (local only, koi upload nahi)
  $("acctPrivacyBtn").addEventListener("click", function () { var b = $("privacyBox"); b.hidden = !b.hidden; });
  $("acctRateBtn").addEventListener("click", openRateDialog);
  document.querySelectorAll("#rateStars .rate-star").forEach(function (b) {
    b.addEventListener("click", function () { ratePicked = Number(b.getAttribute("data-stars")); paintRateStars(); });
  });
  $("rateCancelBtn").addEventListener("click", closeRateDialog);
  $("rateSubmitBtn").addEventListener("click", submitRating);
  $("rateOverlay").addEventListener("click", function (e) { if (e.target === $("rateOverlay")) closeRateDialog(); });
  $("acctWaBtn").addEventListener("click", function () {
    // WhatsApp helpline — Asad ka apna number (03098851445). v24.5 mein
    // verify kiya: live code mein number pehle se yahi tha, is liye number
    // nahi badla — sirf prefilled message proper/professional/modern kiya.
    openWaLink("https://wa.me/923098851445?text=" + encodeURIComponent(tr("Assalam o Alaikum! Easy Khata app ke baare mein madad chahiye — barah-e-karam rehnumai farmayein. Shukriya!")));
  });
  $("changePassBtn").addEventListener("click", function () { var b = $("changePassBox"); b.hidden = !b.hidden; });
  $("savePassBtn").addEventListener("click", doChangePass);
  // v113: bill photo — chunein to downscale kar ke preview dikhayein.
  $("txnPhoto").addEventListener("change", function () {
    var f = ($("txnPhoto").files || [])[0];
    if (!f) { txnPhotoDataUrl = null; setTxnPhotoPreview(null); setTxnPhotoName(""); return; }
    downscalePhoto(f).then(function (url) {
      txnPhotoDataUrl = url;
      if (url) { setTxnPhotoPreview(url); setTxnPhotoName(f.name || ""); setTxnMsg(""); } // v157: kamyabi par purana photo-error saaf karo (warna warning atki rehti thi)
      else { setTxnPhotoPreview(null); setTxnPhotoName(""); setTxnMsg(photoErrorMessage(), false); } // v156: wajah ke mutabiq message
    });
  });
  $("txnPhotoRemoveBtn").addEventListener("click", function () {
    txnPhotoDataUrl = null; $("txnPhoto").value = ""; setTxnPhotoPreview(null); setTxnPhotoName(""); setTxnMsg(""); // v157: hatane par photo-error bhi saaf
  });
  // v126: form preview par tap — poori photo viewer mein kholein (thumbnail compact hai).
  $("txnPhotoPreview").addEventListener("click", function () {
    if (!txnPhotoDataUrl) return;
    var nm = $("txnPhotoName") ? $("txnPhotoName").textContent : "";
    openPhotoViewer(txnPhotoDataUrl, {
      caption: nm ? nm : tr("Nayi photo — abhi save nahi hui"),
      fileName: nm || undefined
    });
  });
  // v156: preview <img> agar data URL load na kar sake (toota/corrupt
  // stored photo) to black/broken box dikhane ke bajaye preview chhupayein
  // aur saaf message dikhayein. txnPhotoDataUrl ko haath nahi lagate —
  // stored photo chup-chaap delete nahi honi chahiye; user khud Remove
  // kare ya save par wahi rehne de.
  $("txnPhotoPreview").addEventListener("error", function () {
    setTxnPhotoPreview(null); setTxnPhotoName("");
    setTxnMsg(tr("Photo load nahi hui — dobara try karein."), false);
  });
  // v113: bill-photo thumbnail par click — viewer mein poori photo kholein.
  // v188: viewer (caption + zoom + Save/Share) — browser ka khaali image view nahi.
  document.addEventListener("click", function (e) {
    var img = e.target && e.target.closest ? e.target.closest(".txn-photo-thumb") : null;
    if (!img) return;
    var id = img.getAttribute("data-photo-txn");
    var rec = null; txns.forEach(function (x) { if (x.id === id) rec = x; });
    if (rec && rec.photo) openPhotoViewer(rec.photo, { txn: rec, date: String(rec.txn_date || "").slice(0, 10) });
  });
  // v188: photo viewer buttons + band karne ke tareeqe (X, ESC, Android back).
  $("photoViewerCloseBtn").addEventListener("click", function () { closePhotoViewer(false); });
  $("photoViewerZoomInBtn").addEventListener("click", function () { setPhotoViewerZoom(photoViewerState.zoomIdx + 1); });
  $("photoViewerZoomOutBtn").addEventListener("click", function () { setPhotoViewerZoom(photoViewerState.zoomIdx - 1); });
  $("photoViewerSaveBtn").addEventListener("click", photoViewerSave);
  $("photoViewerShareBtn").addEventListener("click", photoViewerShare);
  $("photoViewerImg").addEventListener("dblclick", function () { setPhotoViewerZoom(photoViewerState.zoomIdx === 0 ? 2 : 0); });
  // v189: pinch zoom + drag pan — stage par pointer events.
  var pvStage = $("photoViewerStage");
  pvStage.addEventListener("pointerdown", pvPointerDown);
  pvStage.addEventListener("pointermove", pvPointerMove);
  pvStage.addEventListener("pointerup", pvPointerEnd);
  pvStage.addEventListener("pointercancel", pvPointerEnd);
  $("photoViewerImg").addEventListener("error", function () {
    var im = $("photoViewerImg"); if (im) im.hidden = true;
    var er = $("photoViewerError"); if (er) er.hidden = false;
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && photoViewerOpen()) closePhotoViewer(false);
  });
  // v213: back guard install — boot par aik entry taake har back press
  // popstate ban kar JS tak pahunche (warna WebView history khaali hoti hai
  // aur app band ho jati hai). Wiring section script load par chalta hai,
  // showApp() us ke baad — is liye guard har navigation se pehle lag jata hai.
  backInstallGuard();
  window.addEventListener("popstate", function () {
    if (photoViewerOpen()) { closePhotoViewer(true); return; } // v188: viewer apni entry khud khata hai
    var stay = appBack();
    if (stay) { try { history.pushState({ ekGuard: 1 }, ""); } catch (e) {} } // trap dobara armed
  });
  $("txnForm").querySelector("[data-ek-save]").addEventListener("click", function () {
    // v221: save kabhi chup-chaap fail na ho — koi bhi ghalti ho to
    // user ko saaf Roman Urdu error dikhe.
    try { addTxn({ preventDefault: function () {} }); }
    catch (err) { setTxnMsg(tr("Record save nahi hua — app band karke dobara kholen, phir try karein."), false); }
  });
  // v87: repeat form — tick karte hi din ki options + hint banein.
  $("txnRepeat").addEventListener("change", function () {
    var on = $("txnRepeat").checked;
    $("repeatBox").hidden = !on;
    if (on) fillRepeatDayOptions();
  });
  $("txnRepeatFreq").addEventListener("change", fillRepeatDayOptions);
  $("txnRepeatDay").addEventListener("change", updateRepeatHint);
  $("txnDate").addEventListener("change", function () { if (!$("repeatBox").hidden) updateRepeatHint(); });
  $("cancelEditBtn").addEventListener("click", resetTxnForm);
  $("refreshBtn").addEventListener("click", loadAll);
  $("shareAllBtn").addEventListener("click", openShareSheet); // v69: sheet khole, seedha link na bheje
  document.querySelectorAll("#shareSheetOverlay .share-sheet-opt").forEach(function (btn) {
    btn.addEventListener("click", function () { shareSheetKind = btn.getAttribute("data-share-kind"); renderShareSheet(); });
  });
  $("shareSheetCancelBtn").addEventListener("click", closeShareSheet);
  $("shareSheetSendBtn").addEventListener("click", function () {
    var text = shareSheetText(shareSheetKind);
    closeShareSheet();
    // v111: "Sirf app link" shares the text + barcode PNG; balance/month stay text-only.
    if (shareSheetKind === "link") {
      shareAppLink(text, function () { setPeopleMsg(tr("Text copy ho gaya — WhatsApp ya kisi bhi app mein paste karein."), true); });
    } else {
      shareText(text);
    }
  });
  $("shareSheetOverlay").addEventListener("click", function (e) { if (e.target === $("shareSheetOverlay")) closeShareSheet(); });
  $("balanceEyeBtn").addEventListener("click", toggleBalanceEye); // v66: balance chhupayein/dikhayein
  $("savePhoneBtn").addEventListener("click", saveProfile);
  $("profilePicInput").addEventListener("change", function () {
    var f = $("profilePicInput").files && $("profilePicInput").files[0];
    if (!f) return;
    if (!/^image\//.test(f.type || "")) { setPhoneMsg("Sirf photo (image) chunein.", false); $("profilePicInput").value = ""; return; }
    // v159: HEIC yahan bhi reject (txn photos jaisa) — browser HEIC decode
    // nahi karta, editor mein load fail hota; saaf message behtar hai.
    var nm159 = String(f.name || "").toLowerCase(), tp159 = String(f.type || "").toLowerCase();
    if (tp159.indexOf("heic") !== -1 || tp159.indexOf("heif") !== -1 || /\.hei[cf]$/.test(nm159)) { setPhoneMsg(tr("Ye HEIC photo hai — phone ki settings se JPG chunein ya photo dobara JPG mein save kar ke lagayein."), false); $("profilePicInput").value = ""; return; }
    if (f.size > 8 * 1024 * 1024) { setPhoneMsg(tr("Photo 8MB se chhoti honi chahiye."), false); $("profilePicInput").value = ""; return; }
    // v159: seedha preview nahi — crop editor khulta hai (zoom/crop);
    // pendingAvatarFile + preview sirf editor ke Save par set hote hain.
    try {
      var rd = new FileReader();
      rd.onload = function () { openCropEditor(String(rd.result || ""), f.name || "avatar.jpg"); };
      rd.readAsDataURL(f);
    } catch (e) {}
    $("profilePicInput").value = "";
    setPhoneMsg("");
  });
  $("removePicBtn").addEventListener("click", function () {
    pendingAvatarFile = null; removeAvatar = true;
    $("profilePicInput").value = "";
    var name = $("myNameInput").value.trim() || myName() || "";
    var initial = (name || "?").trim().charAt(0).toUpperCase() || "?";
    setAvatarEl($("profilePicPreview"), null, initial);
    $("removePicBtn").hidden = true;
  });
  // v159: crop editor wiring — zoom slider/buttons, Save/Cancel, backdrop tap.
  $("cropZoomRange").addEventListener("input", function () { cropSetScale(Number($("cropZoomRange").value || 100) / 100); });
  $("cropZoomInBtn").addEventListener("click", function () { if (cropState) cropSetScale(cropState.scale + 0.25); });
  $("cropZoomOutBtn").addEventListener("click", function () { if (cropState) cropSetScale(cropState.scale - 0.25); });
  $("cropSaveBtn").addEventListener("click", cropSave);
  $("cropCancelBtn").addEventListener("click", closeCropEditor);
  $("cropOverlay").addEventListener("click", function (e) { if (e.target === $("cropOverlay")) closeCropEditor(); });
  cropWireDrag();
  window.addEventListener("resize", function () { if (cropState) cropApply(); });
  var txnSearchTimer = null; // v212: debounce (upar peopleSearch jaisa)
  $("txnSearch").addEventListener("input", function (e) { txnSearchText = e.target.value; if (txnSearchTimer) clearTimeout(txnSearchTimer); txnSearchTimer = setTimeout(function () { txnSearchTimer = null; renderTxns(); }, 120); });
  $("txnFilterPerson").addEventListener("change", function (e) { txnFilterPerson = e.target.value; renderTxns(); });
  // Live date filters (v21): date chunte hi list update ho — change ke saath
  // input bhi sunte hain, taaki date picker ke har badlav par filter chal jaye.
  $("txnFrom").addEventListener("change", function (e) { txnFromDate = e.target.value; renderTxns(); });
  $("txnFrom").addEventListener("input", function (e) { txnFromDate = e.target.value; renderTxns(); });
  $("txnTo").addEventListener("change", function (e) { txnToDate = e.target.value; renderTxns(); });
  $("txnTo").addEventListener("input", function (e) { txnToDate = e.target.value; renderTxns(); });
  $("clearFilterBtn").addEventListener("click", function () {
    txnSearchText = ""; txnFilterPerson = ""; txnFromDate = ""; txnToDate = "";
    $("txnSearch").value = ""; $("txnFilterPerson").value = ""; $("txnFrom").value = ""; $("txnTo").value = "";
    cdSync($("txnFilterPerson")); // v73: filter saaf karte waqt dropdown label bhi "All" par le jao
    renderTxns();
  });
  $("exportCsvBtn").addEventListener("click", exportFilteredLedgerPdf);
  $("txnSplit").addEventListener("change", function (e) { setSplitMode(e.target.checked); });
  $("txnAmount").addEventListener("input", function () { if (splitMode) updateSplitHint(); });
  $("splitList").addEventListener("change", function (e) { // v180: tick par paid box on/off
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute("data-split-person")) {
      var pid = t.getAttribute("data-split-person");
      var paid = document.querySelector('#splitList input[data-split-paid="' + pid + '"]');
      if (paid) { paid.disabled = !t.checked; if (!t.checked) paid.value = ""; }
    }
    updateSplitHint();
  });
  $("splitList").addEventListener("input", function () { updateSplitHint(); });
  $("txnAmount").addEventListener("input", function () { if (splitMode) updateSplitHint(); });
  $("saveSuccessOkBtn").addEventListener("click", hideSaveSuccessPopup); // v180
  $("saveSuccessOverlay").addEventListener("click", function (e) { if (e.target === $("saveSuccessOverlay")) hideSaveSuccessPopup(); });
  $("autoRemindOkBtn").addEventListener("click", autoRemindOkNext); // v194: "Agla" se agla shakhs, aakhri par band
  $("autoRemindCloseBtn").addEventListener("click", hideAutoRemindPopup); // v190: X se bhi band
  $("autoRemindOverlay").addEventListener("click", function (e) {
    if (e.target === $("autoRemindOverlay")) { hideAutoRemindPopup(); return; }
    var row = e.target && e.target.closest ? e.target.closest("[data-remind-person]") : null;
    if (row) { hideAutoRemindPopup(); openPersonDetail(row.getAttribute("data-remind-person")); }
  });
  $("peopleList").addEventListener("click", function (e) {
    var row = e.target.closest ? e.target.closest("[data-person]") : null;
    if (row) openPersonDetail(row.getAttribute("data-person"));
  });
  $("txnList").addEventListener("click", function (e) {
    var missing = e.target.closest ? e.target.closest("[data-missing-name]") : null;
    if (missing) { saveMissingPartyName(missing.getAttribute("data-missing-name")); return; }
    var ed = e.target.closest ? e.target.closest("[data-edit]") : null;
    if (ed) { startEditTxn(ed.getAttribute("data-edit")); return; }
    var b = e.target.closest ? e.target.closest("[data-del]") : null;
    if (b) { deleteTxn(b.getAttribute("data-del")); return; }
    splitRowClick(e); // v247: row tap = split/record tafseel popup
  });
  $("hiddenTxnList").addEventListener("click", function (e) { var b = e.target.closest ? e.target.closest("[data-restore-hidden]") : null; if (b) restoreHiddenTxn(b.getAttribute("data-restore-hidden")); });
  $("detailTxns").addEventListener("click", function (e) {
    var ed = e.target.closest ? e.target.closest("[data-edit]") : null;
    if (ed) { startEditTxn(ed.getAttribute("data-edit")); return; }
    var b = e.target.closest ? e.target.closest("[data-del]") : null;
    if (b) { deleteTxn(b.getAttribute("data-del")); return; }
    splitRowClick(e); // v247: row tap = split/record tafseel popup (har user)
  });
  // v247: diary rows bhi clickable + keyboard (Enter/Space) har jagah.
  document.addEventListener("click", function (e) {
    var row = e.target.closest ? e.target.closest(".diary-row[data-split-open]") : null;
    if (row) splitRowClick(e);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { var ov = $("splitDetailOverlay"); if (ov && !ov.hidden) closeSplitDetail(); return; }
    if (e.key !== "Enter" && e.key !== " ") return;
    var row = e.target && e.target.closest ? e.target.closest("[data-split-open]") : null;
    if (row && e.target === row) { e.preventDefault(); openSplitDetail(row.getAttribute("data-split-open")); }
  });
  $("adminUserTxns").addEventListener("click", function (e) {
    var edit = e.target.closest ? e.target.closest("[data-admin-txn-edit]") : null;
    if (edit) { adminEditTxn(edit.getAttribute("data-admin-txn-edit")); return; }
    var del = e.target.closest ? e.target.closest("[data-admin-txn-del]") : null;
    if (del) adminDeleteTxn(del.getAttribute("data-admin-txn-del"));
  });
  var adminUserSearchTimer = null; // v212: debounce (upar jaisa)
  $("adminUserSearch").addEventListener("input",function(e){adminUserSearchText=e.target.value||"";adminUserShown=20;if(adminUserSearchTimer)clearTimeout(adminUserSearchTimer);adminUserSearchTimer=setTimeout(function(){adminUserSearchTimer=null;renderAdminUserList();},120);});
  $("adminUserStatus").addEventListener("change",function(e){adminUserStatusFilter=e.target.value||"all";adminUserShown=20;renderAdminUserList();});
  $("adminUserSort").addEventListener("change",function(e){adminUserSortMode=e.target.value||"recent";adminUserShown=20;renderAdminUserList();});
  $("adminRefreshBtn").addEventListener("click",function(){loadAll();renderAdmin();});
  $("adminExportUsersBtn").addEventListener("click",exportAdminUsers);
  // v200: KPI cards clickable — delegation (cards har render par dobara
  // bante hain, is liye container par aik dafa). Enter/Space bhi.
  $("adminKpis").addEventListener("click", function (e) {
    var c = e.target && e.target.closest ? e.target.closest("[data-admin-kpi]") : null;
    if (c) adminKpiGo(c.getAttribute("data-admin-kpi"));
  });
  $("adminKpis").addEventListener("keydown", function (e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    var c = e.target && e.target.closest ? e.target.closest("[data-admin-kpi]") : null;
    if (c) { e.preventDefault(); adminKpiGo(c.getAttribute("data-admin-kpi")); }
  });
  var recentClearBtn = $("adminRecentClearBtn");
  if (recentClearBtn) recentClearBtn.addEventListener("click", function () { adminRecentMode = "latest"; adminRecentShown = 20; renderAdminDashboard(); });
  $("adminCreateCommunityBtn").addEventListener("click",function(){openCommunityModal("create");});
  $("adminCommunitySearch").addEventListener("input",function(){adminCommunityShown=20;renderAdminCommunities();});
  $("adminCommunityStatus").addEventListener("change",function(){adminCommunityShown=20;renderAdminCommunities();});
  $("adminMemberSearch").addEventListener("input",function(){adminCommunityMemberShown=20;renderAdminCommunityMembers();});
  $("adminMemberCommunityFilter").addEventListener("change",function(){adminCommunityMemberShown=20;renderAdminCommunityMembers();});
  $("workspaceMemberSearch").addEventListener("input",function(){memberSearchQ=this.value;renderWorkspaceMemberCards(lastMemberRows);});
  $("workspaceMemberRoleFilter").addEventListener("change",function(){memberRoleFilter=this.value;renderWorkspaceMemberCards(lastMemberRows);}); // v95
  $("adminCommunityList").addEventListener("click",function(e){
    var members=e.target.closest("[data-admin-community-members]");if(members){adminShowCommunityMembers(members.getAttribute("data-admin-community-members"));return;}
    var edit=e.target.closest("[data-admin-community-edit]");if(edit){editAdminCommunity(edit.getAttribute("data-admin-community-edit"));return;}
    var pw=e.target.closest("[data-admin-community-password]");if(pw){editAdminCommunity(pw.getAttribute("data-admin-community-password"));setTimeout(function(){var f=$("adminCommunityPassword");if(f){f.scrollIntoView({block:"center"});f.focus();}},60);return;}
    var status=e.target.closest("[data-admin-community-status]");if(status){setAdminCommunityStatus(status.getAttribute("data-admin-community-status"),status.getAttribute("data-next-status"));return;}
    var del=e.target.closest("[data-admin-community-delete]");if(del){deleteAdminCommunity(del.getAttribute("data-admin-community-delete"));return;}
    var add=e.target.closest("[data-admin-add-member]");if(add){adminAddCommunityMember(add.getAttribute("data-admin-add-member"));return;}
    var ml=e.target.closest("[data-admin-member-link]");if(ml){adminCopyMemberLink(ml.getAttribute("data-admin-member-link"));return;}
    var al=e.target.closest("[data-admin-invite-link]");if(al){adminCreateInviteLink(al.getAttribute("data-admin-invite-link"));}
  });
  $("adminCommunityMemberList").addEventListener("click",function(e){
    var save=e.target.closest("[data-admin-member-save]");if(save){adminSaveCommunityMember(save.getAttribute("data-admin-member-save"));return;}
    var owner=e.target.closest("[data-admin-member-owner]");if(owner){adminMakeCommunityOwner(owner.getAttribute("data-admin-member-owner"));}
  });
  $("adminCommunityEditClose").addEventListener("click",function(){backRemoveKind("adminEdit");$("adminCommunityEditOverlay").hidden=true;adminEditingWorkspace=null;});
  $("adminCommunityEditOverlay").addEventListener("click",function(e){if(e.target===$("adminCommunityEditOverlay")){backRemoveKind("adminEdit");$("adminCommunityEditOverlay").hidden=true;adminEditingWorkspace=null;}});
  $("adminCommunityEditSave").addEventListener("click",saveAdminCommunity);
  document.querySelectorAll("[data-admin-page-btn]").forEach(function(b){b.addEventListener("click",function(){showAdminPage(b.getAttribute("data-admin-page-btn"));});});
  $("adminPageBackBtn").addEventListener("click",function(){backRemoveKind("adminPage");showAdminPage("dashboard",true);});
  wireEye("adminCommunityPasswordEye","adminCommunityPassword");
  wireEye("adminCommunityPasswordConfirmEye","adminCommunityPasswordConfirm");

  $("adminUserList").addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("[data-admin-block]") : null;
    if (b) { blockUserById(b.getAttribute("data-admin-block")); return; } // v93: list se Block/Unblock
    var d = e.target.closest ? e.target.closest("[data-admin-del]") : null;
    if (d) { deleteUser(d.getAttribute("data-admin-del")); return; }
    var o = e.target.closest ? e.target.closest("[data-admin-open]") : null;
    if (o) openAdminUser(o.getAttribute("data-admin-open"));
  });
  $("adminUserBackBtn").addEventListener("click", function () { appBack(); }); // v213: system back jaisa (admin render restore mein hota hai)
  $("adminEditToggleBtn").addEventListener("click", function () { var b = $("adminEditBox"); b.hidden = !b.hidden; });
  $("adminPassToggleBtn").addEventListener("click", function () { var b = $("adminPassBox"); b.hidden = !b.hidden; });
  $("adminEditSaveBtn").addEventListener("click", saveAdminEdit);
  $("adminPassSaveBtn").addEventListener("click", saveAdminPass);
  $("adminBlockBtn").addEventListener("click", toggleAdminBlock);
  $("adminDeleteBtn").addEventListener("click", function () { if (adminCurrentUser) deleteUser(adminCurrentUser.id); });
  $("adminSetSaveBtn").addEventListener("click", saveAdminSet);
  $("adminAddUserBtn").addEventListener("click", function () { var b = $("adminAddUserBox"); b.hidden = !b.hidden; setAdminAddMsg(""); });
  $("adminAddSaveBtn").addEventListener("click", createAdminUser);
  // v22: Account mein "Notifications On karein" button (acctPushBtn) — user
  // gesture se enablePush chalti hai; auto-ask (maybeAskPushPermission) bhi
  // app open par chalta hai. Off karna browser ke site settings se hota hai.
  $("saveContactBtn").addEventListener("click", addContact);
  $("workspaceSelect").addEventListener("change", function(e){switchWorkspace(e.target.value);});
  $("workspaceMenuBtn").addEventListener("click", function(e){e.stopPropagation();cdCloseAll();toggleWorkspaceMenu();});
  $("workspaceMenu").addEventListener("click", function(){closeWorkspaceMenu();});
  // v117: bachat goal + settle.
  $("goalSaveBtn").addEventListener("click", saveSavingsGoal);
  $("goalAddBtn").addEventListener("click", addSavings);
  $("detailJazzBtn").addEventListener("click", function () { settleVia("jazzcash"); });
  $("detailEasyBtn").addEventListener("click", function () { settleVia("easypaisa"); });
  // v116: budget save + due remind (delegated).
  $("budgetSaveBtn").addEventListener("click", saveBudget);
  $("dueBody").addEventListener("click", function (e) {
    var b = e.target && e.target.closest ? e.target.closest("[data-remind]") : null;
    if (b) remindDue(b.getAttribute("data-remind"));
  });
  $("diaryJumpBtn").addEventListener("click", jumpToDiary); // v123: Diary button → calendar kholein
  $("diaryCloseBtn").addEventListener("click", closeDiaryModal); // v124: modal band karein
  $("diaryModal").addEventListener("click", function (e) { if (e.target === $("diaryModal")) closeDiaryModal(); }); // v124: backdrop tap = band
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") { closeDiaryModal(); closeDrawer(); hideAutoRemindPopup(); hideSaveSuccessPopup(); } }); // v124: Escape = band (v154: drawer bhi; v190: yaad-dihani + save popup bhi)
  // v125: tools toolbar + tool modals.
  $("householdJumpBtn").addEventListener("click", jumpToHousehold);
  $("dueJumpBtn").addEventListener("click", jumpToDue);
  $("budgetJumpBtn").addEventListener("click", jumpToBudget);
  $("goalJumpBtn").addEventListener("click", jumpToGoal);
  $("personalJumpBtn").addEventListener("click", jumpToPersonal); // v226
  ["household", "due", "budget", "goal"].forEach(function (k) { // v229: personal modal khatam, full module
    $(k + "CloseBtn").addEventListener("click", closeToolModals);
    $(k + "Modal").addEventListener("click", function (e) { if (e.target === $(k + "Modal")) closeToolModals(); });
  });
  // v118: language switch. v242: i18n rerender ki ghalti boot na roke.
  try { applyLanguage(); } catch (e) { try { console.error("[EasyKhata applyLanguage]", e); } catch (e2) {} }
  $("acctLangBtn").addEventListener("click", toggleLanguage); // v123: Language ab Account list mein hai
  // v154: hamburger drawer — kholo/band karo; Theme toggle; Budget/Goal
  // modals (drawer band kar ke kholo); Dukaan toggle (drawer khula rehta
  // hai, value renderDrawer se sync). Recurring/Backup ke handlers pehle
  // se showView karte hain — showView khud drawer band kar deta hai.
  $("menuDrawerBtn").addEventListener("click", openDrawer);
  $("menuDrawerCloseBtn").addEventListener("click", closeDrawer);
  $("menuDrawerBackdrop").addEventListener("click", closeDrawer);
  $("drawerThemeBtn").addEventListener("click", toggleTheme);
  $("drawerSoundBtn").addEventListener("click", function () { // v180: Save awaz on/off
    try { window.localStorage.setItem(SAVE_SOUND_KEY, saveSoundEnabled() ? "0" : "1"); } catch (e) {}
    renderSaveSoundRow();
  });
  $("drawerRemindBtn").addEventListener("click", function () { // v180: auto yaad-dihani on/off
    try { window.localStorage.setItem(AUTO_REMIND_KEY, autoRemindEnabled() ? "0" : "1"); } catch (e) {}
    renderSaveSoundRow();
    syncRemindPrefToServer(); // v193: server mirror bhi update karo
  });
  $("drawerBudgetBtn").addEventListener("click", function () { closeDrawer(); jumpToBudget(); });
  $("drawerGoalBtn").addEventListener("click", function () { closeDrawer(); jumpToGoal(); });
  $("drawerPersonalBtn").addEventListener("click", function () { closeDrawer(); jumpToPersonal(); }); // v226
  // v226: personal hisaab bindings.
  ["personalTypeExpense", "personalTypeIncome"].forEach(function (id) {
    $(id).addEventListener("click", function () { setPersonalType($(id).getAttribute("data-personal-type")); });
  }); // v228 segmented toggle
  $("personalDownloadPdfBtn").addEventListener("click", downloadPersonalPdf); // v233
  $("personalDownloadXlsxBtn").addEventListener("click", downloadPersonalXlsx); // v233
  $("personalAddBtn").addEventListener("click", addPersonalEntry);
  var personalEditCancelBtn = $("personalEditCancelBtn");
  if (personalEditCancelBtn) personalEditCancelBtn.addEventListener("click", function () { cancelPersonalEdit(true); }); // v243
  $("personalSettingsBtn").addEventListener("click", savePersonalSettings);
  $("personalAutoLink").addEventListener("change", function () { // v232 toggle
    var data = loadPersonal();
    data.settings = Object.assign({}, data.settings, { autoLink: !!$("personalAutoLink").checked, updated_at: new Date().toISOString() }); // v240: splitRestoreV240 mark mehfooz rahe
    savePersonalStore(data);
    setPersonalMsg($("personalAutoLink").checked ? tr("Doston ke hisaab se auto add/deduct ON ho gaya.") : tr("Doston ke hisaab se auto add/deduct OFF ho gaya — purani linked entries rehti hain."));
    if ($("personalAutoLink").checked) { personalBackfillScanKey = ""; runPersonalBackfill(); } // v238: ON karte hi purane bhi auto
    else syncPersonalFromCloud();
  });
  $("personalPrevBtn").addEventListener("click", function () { personalMonth = personalShiftMonth(personalMonth, -1); renderPersonal(); });
  $("personalNextBtn").addEventListener("click", function () { personalMonth = personalShiftMonth(personalMonth, 1); renderPersonal(); });
  document.querySelectorAll("[data-personal-tab]").forEach(function (b) {
    b.addEventListener("click", function () { showPersonalTab(b.getAttribute("data-personal-tab")); });
  }); // v229 module tabs
  ["personalSearch", "personalFilterType", "personalFilterCat"].forEach(function (id) {
    $(id).addEventListener("input", renderPersonal);
    $(id).addEventListener("change", renderPersonal);
  }); // v229 history filter
  $("personalBody").addEventListener("click", function (e) {
    var editBtn = e.target && e.target.closest ? e.target.closest("[data-personal-edit]") : null; // v243
    if (editBtn) { startPersonalEdit(editBtn.getAttribute("data-personal-edit")); return; }
    var b = e.target && e.target.closest ? e.target.closest("[data-personal-del]") : null;
    if (!b) return;
    var delId = b.getAttribute("data-personal-del");
    var entry = null;
    loadPersonal().entries.forEach(function (x) { if (x && x.id === delId) entry = x; });
    if (!entry) return;
    // v240 (Boss order): personal entry delete par DOHRI confirmation —
    // pehle "Entry delete karein?", phir "Pakka delete? Wapis nahi ayega".
    // Delete ke baad Undo toast bhi (galti ho to foran wapis).
    var label = tr(entry.category || "Other") + " — " + fmtRs(entry.amount) + (entry.note ? " (" + entry.note + ")" : "");
    askDoubleConfirm(tr("Entry delete karein?"), label, tr("Delete"), function () {
      var data = loadPersonal();
      var removed = personalDeleteEntry(data, delId, new Date().toISOString());
      if (!removed) return;
      if (personalEditId === delId) cancelPersonalEdit(false); // v243: edit hoti entry delete ho to form saaf
      if (!savePersonalStore(data)) { crudFail(tr("Entry delete nahi hui — phone storage full ho sakti hai."), ""); renderPersonal(); return; }
      renderPersonal(); setPersonalMsg(tr("Entry delete ho gayi."));
      syncPersonalFromCloud(); // v227 tombstone database par bhi sync
      // v245 (Boss order): delete par bhi popup + awaz lazmi. Undo toast
      // popup ke baad aata hai taake popup usay block na kare — undo
      // popup band honay ke baad bhi poore 8 second available rehta hai.
      try {
        confirmRecordSaved(tr("Entry delete ho gayi!"),
          tr(entry.type === "income" ? "Aamdani" : "Kharcha") + " " + (entry.type === "income" ? "+ " : "− ") + fmtRs(entry.amount) + " (" + tr(entry.category || "Other") + ")" + (entry.note ? " — " + entry.note : ""));
      } catch (e) {}
      setTimeout(function () {
        showUndoToast(tr("Entry delete ho gayi."), tr("Wapis lao"), function () {
          var d2 = loadPersonal();
          if (personalUndoDelete(d2, removed, new Date().toISOString())) {
            savePersonalStore(d2); renderPersonal(); setPersonalMsg(tr("Entry wapis aa gayi."));
            syncPersonalFromCloud();
          }
        });
      }, 3100);
    });
  });
  $("drawerDukaanBtn").addEventListener("click", function () { toggleDukaanMode(); renderDrawer(); });
  // v174: Business module — drawer entry + tabs + forms + quick actions.
  $("drawerBizBtn").addEventListener("click", function () { showView("business"); });
  // v208: onboarding wizard — Back / Next / Skip + drawer re-open entry.
  var wizBack = $("wizardBackBtn"); if (wizBack) wizBack.addEventListener("click", wizardBack);
  var wizNext = $("wizardNextBtn"); if (wizNext) wizNext.addEventListener("click", wizardNext);
  var wizSkip = $("wizardSkipBtn"); if (wizSkip) wizSkip.addEventListener("click", function () { closeWizard(true); });
  var wizDrawer = $("drawerWizardBtn"); if (wizDrawer) wizDrawer.addEventListener("click", function () { closeDrawer(); openWizard(); });
  document.querySelectorAll("[data-biz-tab]").forEach(function (b) { b.addEventListener("click", function () { bizShowTab(b.getAttribute("data-biz-tab")); }); });
  $("bizProductForm").querySelector("[data-ek-save]").addEventListener("click", function () { bizSaveProduct({ preventDefault: function () {} }); });
  $("bizProductForm").addEventListener("input", function () { bizSay("", "bizPMsg"); }); // v175: type karte hi purana error saaf
  $("bizPCancelBtn").addEventListener("click", function () { bizClearProductForm(); bizSay("", "bizPMsg"); });
  $("bizMoveForm").querySelector("[data-ek-save]").addEventListener("click", function () { bizSaveMove({ preventDefault: function () {} }); });
  $("bizMoveForm").addEventListener("input", function () { bizSay("", "bizMMsg"); }); // v175: type karte hi purana error saaf
  $("bizSetupForm").querySelector("[data-ek-save]").addEventListener("click", function () { bizSaveSetup({ preventDefault: function () {} }); });
  $("bizSetupForm").addEventListener("input", function () { bizSay("", "bizSMsg"); }); // v175: type karte hi purana error saaf
  $("bizPSearch").addEventListener("input", bizRenderProducts);
  $("bizPCatFilter").addEventListener("change", bizRenderProducts);
  $("bizQuickAddBtn").addEventListener("click", function () { bizShowTab("products"); var el = $("bizPName"); if (el) el.focus(); });
  $("bizQuickStockBtn").addEventListener("click", function () { bizShowTab("stock"); });
  $("bizQuickSaleBtn").addEventListener("click", function () { bizShowTab("sales"); });
  $("bizQuickPurchaseBtn").addEventListener("click", function () { bizShowTab("purchases"); });
  // v176: Sales / Purchases — form + price prefill + input par msg saaf (v175 pattern).
  $("bizSaleForm").querySelector("[data-ek-save]").addEventListener("click", function () { bizSaveSale({ preventDefault: function () {} }); });
  $("bizSaleForm").addEventListener("input", function () { bizSay("", "bizSaleMsg"); });
  $("bizSProduct").addEventListener("change", function () { bizPrefillSalePrice(true); });
  $("bizPurchaseForm").querySelector("[data-ek-save]").addEventListener("click", function () { bizSavePurchase({ preventDefault: function () {} }); });
  $("bizPurchaseForm").addEventListener("input", function () { bizSay("", "bizPuMsg"); });
  $("bizPuProduct").addEventListener("change", function () { bizPrefillPurchaseCost(true); });
  // v176: Admin Panel Business controls (admin-only section ke andar).
  // v177: upar wala "Business kholein" button — seedha Business view par.
  $("bizAdminOpenBizBtn").addEventListener("click", function () { showView("business"); });
  $("bizAdminCatAddBtn").addEventListener("click", bizAdminAddCategory);
  $("bizAdminSettingsSaveBtn").addEventListener("click", bizAdminSaveSettings);
  $("bizAdminExportBtn").addEventListener("click", bizAdminExport);
  $("bizAdminResetBtn").addEventListener("click", bizAdminReset);
  // v178: universal setup — template change, custom unit, setup categories/settings.
  $("bizSType").addEventListener("change", bizSetupTemplateChange);
  $("bizPUnit").addEventListener("change", function () { bizFillUnitSelect(); });
  $("bizSetupCatAddBtn").addEventListener("click", bizSetupAddCategory);
  $("bizSetupSettingsSaveBtn").addEventListener("click", bizSetupSaveSettings);
  $("bizQuickReportsBtn").addEventListener("click", function () { bizShowTab("reports"); });
  // v178: Reports tab — presets, kind, custom dates, downloads.
  document.querySelectorAll("[data-biz-range]").forEach(function (b) { b.addEventListener("click", function () {
    bizReportPreset = b.getAttribute("data-biz-range");
    document.querySelectorAll("[data-biz-range]").forEach(function (x) { x.classList.toggle("is-active", x === b); });
    bizRenderReports();
  }); });
  $("bizReportKind").addEventListener("change", bizRenderReports);
  $("bizReportFrom").addEventListener("change", function () { bizReportPreset = "custom"; document.querySelectorAll("[data-biz-range]").forEach(function (x) { x.classList.remove("is-active"); }); bizRenderReports(); });
  $("bizReportTo").addEventListener("change", function () { bizReportPreset = "custom"; document.querySelectorAll("[data-biz-range]").forEach(function (x) { x.classList.remove("is-active"); }); bizRenderReports(); });
  $("bizReportXlsxBtn").addEventListener("click", bizDownloadReportXlsx);
  $("bizReportPdfBtn").addEventListener("click", bizDownloadReportPdf);
  // v115: dukaan mode + credit limit save.
  loadDukaanMode(); applyDukaanMode();
  // v166: home pill hata di — iska listener bhi gaya (element na hota to
  // null.addEventListener par boot ruk jata). Toggle ab sirf drawer se.
  $("detailCreditSaveBtn").addEventListener("click", saveDetailCreditLimit);
  // v114: diary — month nav + category filter + din par tap.
  $("calPrevBtn").addEventListener("click", function () { diaryShiftMonth(-1); renderDiary(); });
  $("calNextBtn").addEventListener("click", function () { diaryShiftMonth(1); renderDiary(); });
  $("diaryCategory").addEventListener("change", function () { renderDiary(); });
  $("calGrid").addEventListener("click", function (e) {
    var b = e.target && e.target.closest ? e.target.closest(".cal-day") : null;
    if (!b || !b.getAttribute("data-day")) return;
    diaryDay = b.getAttribute("data-day");
    renderDiary();
  });
  // v73: sab static selects ko custom dropdown banao; bahar click / Escape se band karo.
  cdAttachStatic();
  document.addEventListener("click", function(e){ if(!e.target.closest || !e.target.closest(".cd-wrap")) cdCloseAll(); });
  document.addEventListener("scroll", function(e){ if(e.target && e.target.closest && e.target.closest(".cd-menu")) return; cdCloseAll(); }, true); // v86: fixed menu scroll par band (menu ke andar scroll nahi)
  window.addEventListener("resize", function(){ cdCloseAll(); }); // v86
  document.addEventListener("keydown", function(e){ if(e.key==="Escape"){ cdCloseAll(); closeWorkspaceMenu(); } });
  document.addEventListener("click", function(e){var bar=$("workspaceBar");if(bar&&!bar.contains(e.target))closeWorkspaceMenu();});
  document.addEventListener("keydown", function(e){if(e.key==="Escape")closeWorkspaceMenu();});
  $("workspaceCreateBtn").addEventListener("click", createBusinessWorkspace);
  $("workspaceExploreBtn").addEventListener("click", function(){openCommunityModal("join");});
  $("workspaceSetupBtn").addEventListener("click", function(){openCommunityModal("setup");});
  $("communityModalClose").addEventListener("click",closeCommunityModal);
  $("communityOverlay").addEventListener("click",function(e){if(e.target===$("communityOverlay"))closeCommunityModal();});
  $("communityTabCreate").addEventListener("click",function(){openCommunityModal("create");});
  $("communityTabJoin").addEventListener("click",function(){openCommunityModal("join");});
  $("communityCreateSubmit").addEventListener("click",submitCommunityCreate);
  $("communityJoinSubmit").addEventListener("click",submitCommunityJoin);
  $("communitySetupSubmit").addEventListener("click",submitCommunityPassword);
  $("communitySearch").addEventListener("input",function(){var value=this.value;clearTimeout(window._communitySearchTimer);window._communitySearchTimer=setTimeout(function(){loadCommunityDirectory(value);},250);});
  $("membersModalClose").addEventListener("click",function(){backRemoveKind("members");$("membersOverlay").hidden=true;});
  $("membersOverlay").addEventListener("click",function(e){if(e.target===$("membersOverlay")){backRemoveKind("members");$("membersOverlay").hidden=true;}});
  $("workspaceInviteBtn").addEventListener("click", inviteWorkspaceMember);
  $("workspaceInviteSubmit").addEventListener("click",submitWorkspaceInvite);
  $("workspaceCopyCommunityLinkBtn").addEventListener("click",copyCommunityJoinLink);
  $("workspaceShareCommunityLinkBtn").addEventListener("click",shareCommunityJoinLink);
  $("adminInviteCopyBtn").addEventListener("click",function(){if(lastAdminInviteLink)copyText(lastAdminInviteLink).then(function(){setTxnMsg(tr("Admin invite link copy ho gaya."),true);copiedPopup(lastAdminInviteEmail?lastAdminInviteEmail+tr(" · bina group password · 7 din valid"):tr("Admin invite link copy ho gaya."));}).catch(function(){setTxnMsg(tr("Admin invite link tayyar hai — neeche se copy karein."),true);});});
  // v250: email likhte hi draft save — popup band/kholna ya rerender ho,
  // email box mein likha rahe jab tak app on hai.
  $("workspaceInviteEmail").addEventListener("input",function(){saveInviteEmailDraft(this.value,$("workspaceInviteRole").value);});
  $("workspaceInviteRole").addEventListener("change",function(){saveInviteEmailDraft($("workspaceInviteEmail").value,this.value);});
  restoreInviteEmailDraft();
  $("adminCommunityList").addEventListener("input",function(e){var t=e.target;if(t&&t.getAttribute&&t.getAttribute("data-admin-add-email"))saveAdminInviteDraft(t.getAttribute("data-admin-add-email"),t.value);});
  $("adminInviteWhatsAppBtn").addEventListener("click",function(){if(lastAdminInviteLink)shareInviteText(tr("Assalam-o-Alaikum! Easy Khata par hamare group mein join karein. Ye admin invite hai — group password ki zaroorat nahi, bas isi email se login/signup karein:"),lastAdminInviteLink);});
  $("workspaceMembersBtn").addEventListener("click", manageWorkspaceMembers);
  $("pickContactBtn").addEventListener("click", pickContact);
  $("addContactToggleBtn").addEventListener("click", function () {
    var b = $("addContactBox");
    var trigger = $("addContactToggleBtn");
    b.hidden = !b.hidden;
    trigger.setAttribute("aria-expanded", String(!b.hidden));
    trigger.classList.toggle("is-open", !b.hidden);
    trigger.querySelector(".contact-add-copy strong").textContent = b.hidden ? tr("Dost add karein") : tr("Form band karein");
    trigger.querySelector(".contact-add-copy small").textContent = b.hidden ? tr("Jo abhi Easy Khata par nahi hain") : tr("Naya dost add karna cancel karein");
    trigger.querySelector(".contact-add-icon").textContent = b.hidden ? "＋" : "×";
    if (!b.hidden) {
      $("newContactName").focus();
      b.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });
  if (navigator.contacts && navigator.contacts.select) $("pickContactBtn").hidden = false;
  $("drawerNotifBtn").addEventListener("click", showNotifView); // v158: inbox drawer (☰ → Tools) se — header bell hata diya
  $("acctHiddenBtn").addEventListener("click", function () { showView("hidden"); renderHiddenTxns(); });
  // v74: Settings se guest hisaab transfer — wohi dohri confirmation.
  $("acctGuestTransferBtn").addEventListener("click", function () {
    if (!guestHasData()) { $("acctGuestTransferMsg").textContent = tr("Is device par koi guest hisaab nahi hai."); return; }
    $("acctGuestTransferMsg").textContent = "";
    offerGuestMigration();
  });
  $("hiddenBackBtn").addEventListener("click", function () { appBack(); }); // v213: system back jaisa
  $("acctBackupMenuBtn").addEventListener("click", function () { showView("backup"); });
  // v87: recurring page — list + wapas + pause/delete (delegation, aik listener).
  $("acctRecurringBtn").addEventListener("click", function () { showView("recurring"); renderRecurringList(); });
  $("recurringBackBtn").addEventListener("click", function () { appBack(); }); // v213: system back jaisa
  $("recurringList").addEventListener("click", function (e) {
    var nw = e.target.closest("[data-rec-new]");
    if (nw) { showView("khata"); return; } // v92: empty-state CTA — Khata form par le jao
    var t = e.target.closest("[data-rec-toggle]");
    if (t) { toggleRecurringRule(t.getAttribute("data-rec-toggle")); return; }
    var d = e.target.closest("[data-rec-del]");
    if (d) deleteRecurringRule(d.getAttribute("data-rec-del"));
  });
  // v88: monthly report — banner download/dismiss + Account page.
  $("monthlyBannerDownloadBtn").addEventListener("click", downloadMonthlyReport);
  $("monthlyBannerDismissBtn").addEventListener("click", function () { monthlyReport = null; renderMonthlyBanner(); });
  $("acctMonthlyReportBtn").addEventListener("click", function () { renderMonthlyView(); showView("monthly"); });
  $("monthlyBackBtn").addEventListener("click", function () { appBack(); }); // v213: system back jaisa
  $("monthlyDownloadBtn").addEventListener("click", downloadMonthlyReport);
  $("backupBackBtn").addEventListener("click", function () { appBack(); }); // v213: system back jaisa
  $("notifBackBtn").addEventListener("click", showAppView);
  $("markAllReadBtn").addEventListener("click", markAllNotifRead);
  $("notifList").addEventListener("click", function (e) {
    // Link par tap — link khule, profile na khule.
    if (e.target.closest && e.target.closest("a")) return;
    var row = e.target.closest ? e.target.closest("[data-notif]") : null;
    if (!row) return;
    var id = row.getAttribute("data-notif");
    var n = null;
    notifs.forEach(function (x) { if (String(x.id) === String(id)) n = x; });
    if (row.classList.contains("unread")) markNotifRead(id); // parha hua mark karo
    if (!n) return;
    // v132: notification par tap = us user ka profile kholo.
    var pid = notifPersonId(n);
    if (!pid || !findPerson(pid)) { appDialog(tr("Is notification se mutaliq user ka profile nahi mila."), { mode: "notice", title: tr("Profile nahi mila") }); return; }
    openPersonDetail(pid);
  });
  // v79: filter chips — Sab / Naye / Parhe hue.
  document.querySelectorAll("[data-notif-filter]").forEach(function (b) {
    b.addEventListener("click", function () {
      notifFilter = b.getAttribute("data-notif-filter");
      renderNotifList();
    });
  });
  $("fabAdd").addEventListener("click", function () {
    showView("khata");
    var card = $("txnFormCard");
    if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
    var amt = $("txnAmount");
    if (amt) setTimeout(function () { amt.focus({ preventScroll: true }); }, 400);
  });

  /* ---------- app auto-update (new version arrives by itself) ---------- */
  var hadControllerAtLoad = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
  var updateReloaded = false;
  function isFormDirty() {
    try {
      var pinO = $("pinLockOverlay"); if (pinO && !pinO.hidden) return true; // v257: PIN lock khula ho to auto-update/self-heal reload kabhi nahi
      if (($("txnAmount").value || "").trim() !== "") return true;
      if (($("txnNote").value || "").trim() !== "") return true;
      if (editingId) return true;
      if (!$("addContactBox").hidden && ($("newContactName").value || "").trim() !== "") return true;
    } catch (e) {}
    return false;
  }
  function activateWaitingWorker(reg) {
    if (reg && reg.waiting) {
      try { reg.waiting.postMessage({ type: "SKIP_WAITING" }); } catch (e) {}
    }
  }
  function checkForAppUpdate() {
    var pinO3 = document.getElementById("pinLockOverlay"); if (pinO3 && !pinO3.hidden) return Promise.resolve(false); // v257: PIN khula ho to update check/activate bhi nahi
    if (!("serviceWorker" in navigator)) return Promise.resolve(false);
    return navigator.serviceWorker.getRegistration().then(function (reg) {
      if (!reg) return false;
      activateWaitingWorker(reg);
      return reg.update().then(function () { activateWaitingWorker(reg); return true; }).catch(function () { return false; });
    }).catch(function () { return false; });
  }
  function wireAppUpdate() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      // No reload on first install — only when moving from an old version to a new one.
      if (!hadControllerAtLoad) return;
      if (updateReloaded) return;
      if (isFormDirty()) { var pinO2 = $("pinLockOverlay"); if (pinO2 && !pinO2.hidden) window.__ekPendingUpdateReload = true; return; } // v257: PIN par reload unlock tak roko
      updateReloaded = true;
      window.location.reload();
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) checkForAppUpdate();
    });
    setInterval(function () { checkForAppUpdate(); }, 30 * 60 * 1000);
    checkForAppUpdate();
  }

  /* ---------- PWA: offline ---------- */
  // v68: badge sirf ASAL offline par dikhta hai. Pehle offlineMode aik
  // sticky latch tha — aik dafa load timeout ya server 5xx par lag jata
  // tha aur phir khud kabhi nahi hat-ta tha (slow connection par bhi),
  // jab ke internet maujood tha. Ab: (1) server ka jawab (5xx bhi) =
  // internet maujood, offlineMode nahi lagta; (2) load fail par halka
  // probe har 15s mein dobara check karta hai aur theek hote hi badge
  // hata deta hai; (3) har kamyab jawab par bhi badge foran update hota hai.
  var offlineRecheckTimer = null;
  var probeRunning = false; // v136: 15s interval par 20s probe overlap na kare
  function probeReachability() {
    // Chhota sa Supabase probe: koi bhi HTTP jawab (200 ho ya 401) =
    // internet maujood hai; sirf network error/timeout = asal offline.
    // v136: timeout 8s -> 20s — 0.15 KB/s link par 8s mein probe khud
    // timeout ho jata tha, is liye badge kabhi nahi hat-ta tha.
    return fetchWithTimeout(API + "/rest/v1/khata_profiles?select=id&limit=1", {
      method: "GET",
      headers: { "apikey": ANON, "Authorization": "Bearer " + authToken() }
    }, 20000).then(function () { return true; }).catch(function () { return false; });
  }
  function stopOfflineRecheck() {
    if (offlineRecheckTimer) { clearInterval(offlineRecheckTimer); offlineRecheckTimer = null; }
  }
  function startOfflineRecheck() {
    if (offlineRecheckTimer) return;
    offlineRecheckTimer = setInterval(function () {
      if (!offlineMode) { stopOfflineRecheck(); return; }
      if (guestMode) return;
      if (!navigator.onLine) { renderOffline(); return; }
      if (probeRunning) return; // v136: pichla probe abhi chal raha hai
      probeRunning = true;
      probeReachability().then(function (ok) {
        probeRunning = false;
        if (ok) { offlineMode = false; offlineReason = ""; stopOfflineRecheck(); renderOffline(); flushOutbox(); }
        else renderOffline();
      });
    }, 15000);
  }
  function renderOffline() {
    var b = $("offlineBadge");
    if (!b) return;
    if (guestMode) {
      // v24: guest mode mein koi "Sync pending" nahi hota — sirf asli
      // offline honay par badge dikhe (sab kuch local hai).
      b.hidden = navigator.onLine;
      b.textContent = "Offline";
      return;
    }
    var pending = loadOutbox().length;
    var recentlyReachable = lastNetworkResponseAt && (Date.now()-lastNetworkResponseAt)<20000;
    // v136: "Offline" sirf tab jab browser khud kehta hai internet nahi hai.
    // Slow link (WiFi on, jawab 12s+ mein aata hai) par "Offline" jhooth hai —
    // user ke screenshots mein yahi ghalat badge tha (data rate 0.15 KB/s).
    // Sync chal rahi ho to "Syncing…" dikhao, pending ho to sachhi ginti.
    if (syncing) { b.hidden = false; b.textContent = "Syncing…"; return; }
    var actuallyOffline = offlineMode || (!navigator.onLine && !recentlyReachable);
    if (actuallyOffline) {
      if (!navigator.onLine) { b.hidden = false; b.textContent = "Offline"; return; }
      if (offlineReason === "server") { b.hidden = false; b.textContent = "Server error"; return; }
      b.hidden = false;
      b.textContent = pending > 0 ? "Slow internet · "+pending+" baqi" : "Slow internet";
    } else if (pending > 0) {
      b.hidden = false;
      b.textContent = pending+tr(" changes baqi hain");
    } else {
      b.hidden = true;
    }
  }
  window.addEventListener("online", function () {
    // Browser kehta hai internet wapas aaya — probe se tasdeeq karo
    // (kabhi kabhi "online" event par bhi server nahi milta).
    probeReachability().then(function (ok) {
      if (ok && offlineMode) { offlineMode = false; offlineReason = ""; stopOfflineRecheck(); }
      renderOffline(); flushOutbox();
    });
  });
  window.addEventListener("offline", renderOffline);
  var offlineBadgeEl = $("offlineBadge");
  if (offlineBadgeEl) offlineBadgeEl.addEventListener("click", function () { flushOutbox(); });
  renderOffline();
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
    wireAppUpdate();
  }

  // v220 SELF-HEAL: boot par server ka version.json (no-store) check karo.
  // Agar server par naya version hai aur ye page purana hai (purana SW/cache
  // atka hua), to saaray app caches saaf karke EK dafa reload karo.
  // sessionStorage guard loop rokta hai; data/session (localStorage) ko
  // haath nahi lagta. Form bhara ho to reload nahi — agle khulne par hoga.
  (function ekSelfHeal() {
    try {
      fetch("version.json", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j || !j.version || j.version === APP_VERSION) return;
        var guardKey = "ek_heal_" + j.version;
        try { if (window.sessionStorage.getItem(guardKey)) return; } catch (e) {}
        if (typeof isFormDirty === "function" && isFormDirty()) return;
        try { window.sessionStorage.setItem(guardKey, "1"); } catch (e) {}
        var done = function () { window.location.reload(); };
        if ("caches" in window) {
          caches.keys().then(function (keys) {
            return Promise.all(keys.map(function (k) { return k === "easy-khata-tiles-v1" ? null : caches.delete(k); }));
          }).then(done).catch(done);
        } else done();
      }).catch(function () {});
    } catch (e) {}
  })();

  /* ---------- theme ---------- */
  // Ek hi setting (localStorage "easykhata_theme") — v158 se theme sirf
  // drawer (☰ → Settings → Theme) se badalta hai; applyTheme drawer row ki
  // value sync karta hai.
  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    // v158: header theme icon hata diya — theme ab sirf drawer (☰ → Settings)
    // se badalta hai; drawer row ki value yahan sync hoti hai.
    var tv = $("drawerThemeValue");
    if (tv) tv.textContent = mode === "dark" ? tr("Dark") : tr("Light");
    try { window.localStorage.setItem("easykhata_theme", mode); } catch (e) {}
  }
  function toggleTheme() {
    var cur = document.documentElement.getAttribute("data-theme") || "light";
    applyTheme(cur === "dark" ? "light" : "dark");
  }
  // v158: themeHeaderBtn hata diya — is ka listener bhi khatam (drawerThemeBtn
  // ka listener drawer wiring mein hai, toggleTheme wahi se chalta hai).
  // v24.1: guest mode mein navbar login icon — tap par login/sign-up page khulta hai.
  var loginIconBtn = $("loginIconBtn");
  if (loginIconBtn) loginIconBtn.addEventListener("click", function () { showAuth(); });
  try {
    var savedTheme = window.localStorage.getItem("easykhata_theme");
    if (savedTheme === "dark" || savedTheme === "light") applyTheme(savedTheme);
  } catch (e) {}

  if (!API || !ANON) {
    hideSplash();
    $("setupBox").hidden = false;
    $("authWrap").hidden = true;
    return;
  }
  // v242: startup kabhi na atke — session restore/loadAll mein koi
  // exception aye to bhi app khule (session ho to app, warna guest),
  // login screen par "masla aya" ke sath kabhi na ruke. Session
  // localStorage mein mehfooz rehta hai, dobara login nahi karna padta.
  try {
    if (!handleAuthHash()) authValidate();
  } catch (bootErr) {
    try { console.error("[EasyKhata boot]", bootErr); } catch (e) {}
    try {
      if (session && session.access_token) { showApp(); loadAll(); }
      else enterGuestMode();
    } catch (e) {
      try { showAuth(); } catch (e2) {}
    }
  }
})();

