import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const INTERNAL_DOMAIN = "staff.almagd.local";
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const ALLOWED_ROLES = new Set(["manager", "reception", "accountant"]);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function publicEmail(email?: string | null): string | null {
  if (!email) return null;
  if (email.toLowerCase().endsWith(`@${INTERNAL_DOMAIN}`)) return null;
  return email;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: "SERVER_MISCONFIGURED" }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return jsonResponse({ error: "UNAUTHORIZED" }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userRes, error: authErr } = await adminClient.auth.getUser(token);
    if (authErr || !userRes?.user) {
      return jsonResponse({ error: "UNAUTHORIZED" }, 401);
    }

    const { data: caller, error: callerErr } = await adminClient
      .from("staff")
      .select("id, role, active")
      .eq("id", userRes.user.id)
      .maybeSingle();

    if (callerErr || !caller || !caller.active) {
      return jsonResponse({ error: "FORBIDDEN" }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "";

    // Self-service action available to any active staff member
    if (action === "complete_password_change") {
      const { error } = await adminClient
        .from("staff")
        .update({ must_change_password: false })
        .eq("id", caller.id);
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse({ ok: true });
    }

    // All remaining actions are manager-only
    if (caller.role !== "manager") {
      return jsonResponse({ error: "FORBIDDEN" }, 403);
    }

    const loadAllStaffWithEmails = async () => {
      const [{ data: staffRows, error: sErr }, { data: authList }] = await Promise.all([
        adminClient
          .from("staff")
          .select("id, full_name, username, role, active, must_change_password, last_login_at, created_at")
          .order("created_at", { ascending: true }),
        adminClient.auth.admin.listUsers({ page: 1, perPage: 200 }),
      ]);
      if (sErr) throw sErr;
      const emailMap = new Map<string, string>();
      for (const u of authList?.users || []) {
        if (u.email) emailMap.set(u.id, u.email);
      }
      return (staffRows || []).map((row) => ({
        ...row,
        email: publicEmail(emailMap.get(row.id)),
      }));
    };

    if (action === "list") {
      const staff = await loadAllStaffWithEmails();
      return jsonResponse({ staff });
    }

    if (action === "create") {
      const fullName = typeof body?.full_name === "string" ? body.full_name.trim() : "";
      const rawUsername = typeof body?.username === "string" ? body.username.trim().toLowerCase() : "";
      const password = typeof body?.password === "string" ? body.password : "";
      const role = typeof body?.role === "string" ? body.role : "";
      const rawEmail = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      const mustChangePassword =
        body?.must_change_password === undefined ? true : Boolean(body.must_change_password);

      if (!fullName) return jsonResponse({ error: "FULL_NAME_REQUIRED" }, 400);
      if (!USERNAME_RE.test(rawUsername)) return jsonResponse({ error: "INVALID_USERNAME" }, 400);
      if (password.length < 8) return jsonResponse({ error: "WEAK_PASSWORD" }, 400);
      if (!ALLOWED_ROLES.has(role)) return jsonResponse({ error: "INVALID_ROLE" }, 400);

      // Unique username check
      const { data: existing } = await adminClient
        .from("staff")
        .select("id")
        .ilike("username", rawUsername)
        .limit(1);
      if (existing && existing.length > 0) {
        return jsonResponse({ error: "USERNAME_TAKEN" }, 409);
      }

      const authEmail = rawEmail || `${rawUsername}@${INTERNAL_DOMAIN}`;
      const { data: createdAuth, error: createAuthErr } = await adminClient.auth.admin.createUser({
        email: authEmail,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, username: rawUsername, role },
      });

      if (createAuthErr || !createdAuth?.user) {
        const msg = (createAuthErr?.message || "").toLowerCase();
        if (msg.includes("already") || msg.includes("exists")) {
          return jsonResponse({ error: "USERNAME_TAKEN" }, 409);
        }
        return jsonResponse({ error: createAuthErr?.message || "AUTH_CREATE_FAILED" }, 400);
      }

      const newUserId = createdAuth.user.id;
      const { data: createdStaff, error: insertErr } = await adminClient
        .from("staff")
        .insert({
          id: newUserId,
          full_name: fullName,
          username: rawUsername,
          role,
          active: true,
          must_change_password: mustChangePassword,
        })
        .select("id, full_name, username, role, active, must_change_password, last_login_at, created_at")
        .single();

      if (insertErr) {
        // Atomic rollback of auth user
        await adminClient.auth.admin.deleteUser(newUserId);
        return jsonResponse({ error: insertErr.message }, 400);
      }

      return jsonResponse({
        staff: { ...createdStaff, email: publicEmail(authEmail) },
      });
    }

    if (action === "update") {
      const targetId = typeof body?.id === "string" ? body.id : "";
      const fullName = typeof body?.full_name === "string" ? body.full_name.trim() : "";
      const rawUsername = typeof body?.username === "string" ? body.username.trim().toLowerCase() : "";
      const role = typeof body?.role === "string" ? body.role : "";
      const rawEmail = typeof body?.email === "string" ? body.email.trim().toLowerCase() : undefined;

      if (!targetId) return jsonResponse({ error: "TARGET_REQUIRED" }, 400);
      if (!fullName) return jsonResponse({ error: "FULL_NAME_REQUIRED" }, 400);
      if (!USERNAME_RE.test(rawUsername)) return jsonResponse({ error: "INVALID_USERNAME" }, 400);
      if (!ALLOWED_ROLES.has(role)) return jsonResponse({ error: "INVALID_ROLE" }, 400);

      const { data: targetRow } = await adminClient
        .from("staff")
        .select("id, role, active")
        .eq("id", targetId)
        .maybeSingle();
      if (!targetRow) return jsonResponse({ error: "NOT_FOUND" }, 404);

      // Unique username check excluding self
      const { data: existing } = await adminClient
        .from("staff")
        .select("id")
        .ilike("username", rawUsername)
        .neq("id", targetId)
        .limit(1);
      if (existing && existing.length > 0) {
        return jsonResponse({ error: "USERNAME_TAKEN" }, 409);
      }

      // Anti-self-lockout & last active manager guard
      if (targetRow.role === "manager" && role !== "manager") {
        if (targetId === caller.id) {
          return jsonResponse({ error: "CANNOT_DEMOTE_SELF" }, 400);
        }
        const { count } = await adminClient
          .from("staff")
          .select("id", { count: "exact", head: true })
          .eq("role", "manager")
          .eq("active", true);
        if ((count ?? 0) <= 1) {
          return jsonResponse({ error: "LAST_MANAGER_REQUIRED" }, 400);
        }
      }

      if (rawEmail !== undefined && rawEmail.length > 0) {
        const { error: emailErr } = await adminClient.auth.admin.updateUserById(targetId, {
          email: rawEmail,
          email_confirm: true,
        });
        if (emailErr) return jsonResponse({ error: emailErr.message }, 400);
      }

      const { data: updated, error: updErr } = await adminClient
        .from("staff")
        .update({ full_name: fullName, username: rawUsername, role })
        .eq("id", targetId)
        .select("id, full_name, username, role, active, must_change_password, last_login_at, created_at")
        .single();

      if (updErr) return jsonResponse({ error: updErr.message }, 400);

      const { data: userInfo } = await adminClient.auth.admin.getUserById(targetId);
      return jsonResponse({
        staff: { ...updated, email: publicEmail(userInfo?.user?.email) },
      });
    }

    if (action === "reset_password") {
      const targetId = typeof body?.id === "string" ? body.id : "";
      const password = typeof body?.password === "string" ? body.password : "";
      const mustChangePassword =
        body?.must_change_password === undefined ? true : Boolean(body.must_change_password);

      if (!targetId) return jsonResponse({ error: "TARGET_REQUIRED" }, 400);
      if (password.length < 8) return jsonResponse({ error: "WEAK_PASSWORD" }, 400);

      const { error: pwErr } = await adminClient.auth.admin.updateUserById(targetId, {
        password,
      });
      if (pwErr) return jsonResponse({ error: pwErr.message }, 400);

      const { error: staffErr } = await adminClient
        .from("staff")
        .update({ must_change_password: mustChangePassword })
        .eq("id", targetId);
      if (staffErr) return jsonResponse({ error: staffErr.message }, 400);

      return jsonResponse({ ok: true });
    }

    if (action === "toggle_active") {
      const targetId = typeof body?.id === "string" ? body.id : "";
      const nextActive = Boolean(body?.active);

      if (!targetId) return jsonResponse({ error: "TARGET_REQUIRED" }, 400);

      const { data: targetRow } = await adminClient
        .from("staff")
        .select("id, role, active")
        .eq("id", targetId)
        .maybeSingle();
      if (!targetRow) return jsonResponse({ error: "NOT_FOUND" }, 404);

      if (!nextActive && targetId === caller.id) {
        return jsonResponse({ error: "CANNOT_DISABLE_SELF" }, 400);
      }

      if (!nextActive && targetRow.role === "manager" && targetRow.active) {
        const { count } = await adminClient
          .from("staff")
          .select("id", { count: "exact", head: true })
          .eq("role", "manager")
          .eq("active", true);
        if ((count ?? 0) <= 1) {
          return jsonResponse({ error: "LAST_MANAGER_REQUIRED" }, 400);
        }
      }

      const { error: banErr } = await adminClient.auth.admin.updateUserById(targetId, {
        ban_duration: nextActive ? "none" : "876000h",
      });
      if (banErr) return jsonResponse({ error: banErr.message }, 400);

      const { data: updated, error: updErr } = await adminClient
        .from("staff")
        .update({ active: nextActive })
        .eq("id", targetId)
        .select("id, full_name, username, role, active, must_change_password, last_login_at, created_at")
        .single();
      if (updErr) return jsonResponse({ error: updErr.message }, 400);

      return jsonResponse({ staff: updated });
    }

    return jsonResponse({ error: "UNKNOWN_ACTION" }, 400);
  } catch (e) {
    return jsonResponse({ error: e instanceof Error ? e.message : "UNKNOWN_ERROR" }, 500);
  }
});
