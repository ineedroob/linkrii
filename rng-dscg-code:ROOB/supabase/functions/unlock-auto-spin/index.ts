import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const projectUrl = Deno.env.get("SUPABASE_URL")!;
const keys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
const publishableKey = keys.default ?? Deno.env.get("SUPABASE_ANON_KEY");
const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const adminKey = secretKeys.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const expectedLinkId = 5085804;

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

async function verifiedUser(request: Request) {
  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ") || !publishableKey) return null;
  const response = await fetch(`${projectUrl}/auth/v1/user`, {
    headers: { apikey: publishableKey, Authorization: authorization },
  });
  if (!response.ok) return null;
  const user = await response.json();
  if (!user || typeof user.id !== "string" ||
      !(user.email_confirmed_at || user.confirmed_at)) return null;
  return user as { id: string };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const suppliedKey = request.headers.get("apikey");
  if (!publishableKey || suppliedKey !== publishableKey) {
    return reply({ error: "Unauthorized" }, 401);
  }

  try {
    const user = await verifiedUser(request);
    if (!user) return reply({ error: "Sign in with a verified email first." }, 401);
    if (!adminKey) return reply({ error: "Unlock service is not configured." }, 503);
    const alreadyUnlocked = await fetch(
      projectUrl + "/rest/v1/roob_rng_auto_spin_unlocks?select=user_id&user_id=eq." + encodeURIComponent(user.id) + "&limit=1",
      { headers: { apikey: adminKey, Authorization: `Bearer ${adminKey}` } },
    );
    if (!alreadyUnlocked.ok) {
      console.error("auto-spin unlock status lookup failed", alreadyUnlocked.status);
      return reply({ error: "Could not check your auto-spin unlock. Try again." }, 503);
    }
    const existingRows = await alreadyUnlocked.json();
    if (Array.isArray(existingRows) && existingRows.length > 0) {
      return reply({ unlocked: true, alreadyUnlocked: true });
    }
    const body = await request.json().catch(() => ({}));
    const token = typeof body?.token === "string" ? body.token : "";
    if (!/^[A-Za-z0-9-]{16,128}$/.test(token)) {
      return reply({ error: "Checkpoint token is missing or invalid." }, 400);
    }
    const validationUrl = `https://work.ink/_api/v2/token/isValid/${encodeURIComponent(token)}`;
    const check = await fetch(validationUrl);
    if (!check.ok) return reply({ error: "Could not validate the Work.ink checkpoint." }, 502);
    const result = await check.json();
    if (result?.valid !== true) {
      return reply({ error: "That Work.ink checkpoint is invalid or already used." }, 403);
    }
    const actualLinkId = Number(result?.info?.linkId);
    if (actualLinkId !== expectedLinkId) {
      console.error("Work.ink checkpoint link mismatch", { expectedLinkId, actualLinkId });
      return reply({ error: "The checkpoint link is misconfigured. Your token was not used; contact Roob." }, 503);
    }

    const consume = await fetch(`${validationUrl}?deleteToken=1`);
    if (!consume.ok) return reply({ error: "Could not finalize the Work.ink checkpoint." }, 502);
    const consumed = await consume.json();
    if (consumed?.valid !== true || Number(consumed?.info?.linkId) !== expectedLinkId) {
      const retryCheck = await fetch(
        projectUrl + "/rest/v1/roob_rng_auto_spin_unlocks?select=user_id&user_id=eq." + encodeURIComponent(user.id) + "&limit=1",
        { headers: { apikey: adminKey, Authorization: `Bearer ${adminKey}` } },
      );
      if (retryCheck.ok) {
        const rows = await retryCheck.json();
        if (Array.isArray(rows) && rows.length > 0) return reply({ unlocked: true, alreadyUnlocked: true });
      }
      return reply({ error: "That Work.ink checkpoint was already used. Start a fresh checkpoint and retry." }, 403);
    }

    const saved = await fetch(
      `${projectUrl}/rest/v1/roob_rng_auto_spin_unlocks?on_conflict=user_id`,
      {
        method: "POST",
        headers: {
          apikey: adminKey,
          Authorization: `Bearer ${adminKey}`,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify({
          user_id: user.id,
          workink_link_id: expectedLinkId,
        }),
      },
    );
    if (!saved.ok) {
      console.error("auto-spin unlock save failed", saved.status);
      return reply({ error: "Checkpoint passed, but saving the unlock failed. Contact the site owner." }, 503);
    }
    return reply({ unlocked: true });
  } catch (error) {
    console.error("auto-spin unlock failed", error instanceof Error ? error.message : "unknown");
    return reply({ error: "Could not unlock auto-spin. Try again." }, 500);
  }
});