// Easy Khata v258 — admin "deleted user" marker (Vercel serverless function).
//
// Why this exists: admin_delete_user RPC bans the auth user (banned_until
// 2099) and suspends memberships, but admin_list_users still returns the
// profile — a deleted user looked exactly like a Blocked user and came back
// in the Admin Users list after every refetch. Block and Delete must be
// distinguishable server-side, and there is no SQL/DDL access to change the
// RPCs (Supabase management token is dead), so the marker lives in the auth
// user's app_metadata, written/read here with the service-role key:
//   app_metadata.easy_khata_deleted = true
// The client filters those ids out of the Admin Users list on every load.
// Blocked (not deleted) users have no marker and still show as Blocked.
// Ledger/profile rows are never touched — old hisaab stays safe.
//
// Actions (POST, admin JWT required):
//   {action:"list"}                    -> {deletedIds:[...]}
//   {action:"mark", targetId:"<uuid>"} -> {ok:true}
//
// Env vars (Vercel dashboard, never in the repo):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ADMIN_EMAIL = "a.m.a63425@gmail.com";
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

async function authAdminFetch(path, options) {
  const r = await fetch(SUPABASE_URL + path, {
    ...(options || {}),
    headers: {
      apikey: SERVICE_KEY,
      Authorization: "Bearer " + SERVICE_KEY,
      "Content-Type": "application/json",
      ...((options && options.headers) || {}),
    },
  });
  let body = null;
  try { body = await r.json(); } catch (e) { body = null; }
  return { ok: r.ok, status: r.status, body };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  if (!SUPABASE_URL || !SERVICE_KEY) return json(res, 500, { error: "server_not_configured" });

  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return json(res, 401, { error: "missing_token" });

  let caller = null;
  try {
    const r = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + token },
    });
    if (!r.ok) return json(res, 401, { error: "bad_token" });
    caller = await r.json();
  } catch (e) {
    return json(res, 502, { error: "auth_check_failed" });
  }
  if (!caller || String(caller.email || "").toLowerCase() !== ADMIN_EMAIL) {
    return json(res, 403, { error: "not_admin" });
  }

  let body = {};
  try { body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {}); } catch (e) { body = {}; }
  const action = String(body.action || "");

  if (action === "list") {
    const deletedIds = [];
    try {
      for (let page = 1; page <= 10; page++) {
        const out = await authAdminFetch("/auth/v1/admin/users?page=" + page + "&per_page=1000");
        if (!out.ok) return json(res, 502, { error: "list_failed", detail: (out.body && (out.body.msg || out.body.message)) || out.status });
        const users = (out.body && out.body.users) || [];
        users.forEach((u) => {
          if (u && u.app_metadata && u.app_metadata.easy_khata_deleted === true) deletedIds.push(u.id);
        });
        if (users.length < 1000) break;
      }
    } catch (e) {
      return json(res, 502, { error: "list_failed" });
    }
    return json(res, 200, { deletedIds });
  }

  if (action === "delete") {
    // v259: full server-side delete in ONE call — marker + ban + membership
    // suspend via service role. The client no longer depends on the
    // admin_delete_user RPC alone (Boss phone: delete silently did nothing
    // visible). Ledger/profile rows are never touched.
    const targetId = String(body.targetId || "");
    if (!uuidRe.test(targetId) || targetId === caller.id) {
      return json(res, 400, { error: "bad_target" });
    }
    try {
      const got = await authAdminFetch("/auth/v1/admin/users/" + targetId);
      if (!got.ok || !got.body) {
        return json(res, 502, { error: "user_lookup_failed", detail: (got.body && (got.body.msg || got.body.message)) || got.status });
      }
      // Owner guard: refuse deleting the last active owner of a workspace.
      const mem = await authAdminFetch(
        "/rest/v1/khata_workspace_members?select=workspace_id,role,status&user_id=eq." + targetId
      );
      if (mem.ok && Array.isArray(mem.body)) {
        for (const m of mem.body) {
          if (m.role === "owner" && m.status === "active") {
            const owners = await authAdminFetch(
              "/rest/v1/khata_workspace_members?select=user_id&workspace_id=eq." + m.workspace_id + "&role=eq.owner&status=eq.active"
            );
            if (owners.ok && Array.isArray(owners.body) && owners.body.length <= 1) {
              return json(res, 409, { error: "last_owner", detail: "Transfer workspace ownership before deleting this owner" });
            }
          }
        }
      }
      const appMetadata = {
        ...(got.body.app_metadata || {}),
        easy_khata_deleted: true,
        easy_khata_deleted_at: new Date().toISOString(),
      };
      const put = await authAdminFetch("/auth/v1/admin/users/" + targetId, {
        method: "PUT",
        body: JSON.stringify({ app_metadata: appMetadata, ban_duration: "876000h" }),
      });
      if (!put.ok) {
        return json(res, 502, { error: "delete_failed", detail: (put.body && (put.body.msg || put.body.message)) || put.status });
      }
      // Suspend group memberships (best-effort; ban+marker already applied).
      await authAdminFetch(
        "/rest/v1/khata_workspace_members?user_id=eq." + targetId + "&status=eq.active",
        { method: "PATCH", headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ status: "suspended", blocked_suspension: true }) }
      ).catch(() => null);
    } catch (e) {
      return json(res, 502, { error: "delete_failed", detail: String(e && e.message || e) });
    }
    return json(res, 200, { ok: true });
  }

  if (action === "mark") {
    const targetId = String(body.targetId || "");
    if (!uuidRe.test(targetId) || targetId === caller.id) {
      return json(res, 400, { error: "bad_target" });
    }
    try {
      const got = await authAdminFetch("/auth/v1/admin/users/" + targetId);
      if (!got.ok || !got.body) {
        return json(res, 502, { error: "user_lookup_failed", detail: (got.body && (got.body.msg || got.body.message)) || got.status });
      }
      const appMetadata = {
        ...(got.body.app_metadata || {}),
        easy_khata_deleted: true,
        easy_khata_deleted_at: new Date().toISOString(),
      };
      const put = await authAdminFetch("/auth/v1/admin/users/" + targetId, {
        method: "PUT",
        body: JSON.stringify({ app_metadata: appMetadata }),
      });
      if (!put.ok) {
        return json(res, 502, { error: "mark_failed", detail: (put.body && (put.body.msg || put.body.message)) || put.status });
      }
    } catch (e) {
      return json(res, 502, { error: "mark_failed" });
    }
    return json(res, 200, { ok: true });
  }

  return json(res, 400, { error: "bad_action" });
}
