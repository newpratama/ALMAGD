import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return jsonResponse({ error: "SERVER_MISCONFIGURED" }, 500);
    }

    const body = await req.json().catch(() => ({}));
    const rawIdentifier = typeof body?.identifier === "string" ? body.identifier.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";

    if (!rawIdentifier || !password) {
      return jsonResponse({ error: "INVALID_CREDENTIALS" }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let resolvedEmail: string | null = null;
    let preloadedStaff: {
      id: string;
      role: string;
      active: boolean;
      must_change_password: boolean;
    } | null = null;

    if (rawIdentifier.includes("@")) {
      resolvedEmail = rawIdentifier.toLowerCase();
    } else {
      const normalized = rawIdentifier.toLowerCase();
      const { data: staffRows, error: staffErr } = await adminClient
        .from("staff")
        .select("id, role, active, must_change_password, username")
        .ilike("username", normalized)
        .limit(1);

      const staffRow = staffRows?.[0];
      if (staffErr || !staffRow || !staffRow.active) {
        return jsonResponse({ error: "INVALID_CREDENTIALS" }, 401);
      }

      const { data: userData, error: userErr } = await adminClient.auth.admin.getUserById(
        staffRow.id
      );
      if (userErr || !userData?.user?.email) {
        return jsonResponse({ error: "INVALID_CREDENTIALS" }, 401);
      }

      resolvedEmail = userData.user.email;
      preloadedStaff = staffRow;
    }

    const { data: authData, error: signInErr } = await anonClient.auth.signInWithPassword({
      email: resolvedEmail,
      password,
    });

    if (signInErr || !authData.session || !authData.user) {
      return jsonResponse({ error: "INVALID_CREDENTIALS" }, 401);
    }

    let staffRow = preloadedStaff;
    if (!staffRow) {
      const { data } = await adminClient
        .from("staff")
        .select("id, role, active, must_change_password")
        .eq("id", authData.user.id)
        .maybeSingle();
      staffRow = data;
    }

    if (!staffRow || !staffRow.active) {
      return jsonResponse({ error: "INVALID_CREDENTIALS" }, 401);
    }

    await adminClient
      .from("staff")
      .update({ last_login_at: new Date().toISOString() })
      .eq("id", staffRow.id);

    return jsonResponse({
      session: {
        access_token: authData.session.access_token,
        refresh_token: authData.session.refresh_token,
      },
      role: staffRow.role,
      must_change_password: Boolean(staffRow.must_change_password),
    });
  } catch {
    return jsonResponse({ error: "INVALID_CREDENTIALS" }, 401);
  }
});
