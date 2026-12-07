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
async function verifiedUser(request: Request): Promise<{ id: string } | null> {
  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ") || !publishableKey) return null;
  const response = await fetch(`${projectUrl}/auth/v1/user`, {
    headers: { apikey: publishableKey, Authorization: authorization },
  });
  if (!response.ok) return null;
  const user = await response.json();
  if (!user || typeof user.id !== "string" ||
      !(user.email_confirmed_at || user.confirmed_at)) return null;
  return { id: user.id };
}
Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  if (!publishableKey || request.headers.get("apikey") !== publishableKey) {
    return reply({ error: "Unauthorized" }, 401);
  }
  try {
    const user = await verifiedUser(request);
    if (!user) return reply({ error: "Sign in with a verified email first." }, 401);
    if (!adminKey) return reply({ error: "Luck boost service is not configured." }, 503);
    const body = await request.json().catch(() => ({}));
    const token = typeof body?.token === "string" ? body.token : "";
    if (!token) {
      const response = await fetch(
        `${projectUrl}/rest/v1/roob_rng_luck_boosts?select=expires_at&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
        { headers: { apikey: adminKey, Authorization: `Bearer ${adminKey}` } },
      );
      if (!response.ok) return reply({ error: "Could not check the luck boost." }, 503);
      const rows = await response.json();
      const expiresAt = Array.isArray(rows) && rows.length === 1 ? rows[0].expires_at : null;
      const active = typeof expiresAt === "string" && Date.parse(expiresAt) > Date.now();
      return reply({ active, expiresAt: active ? expiresAt : null });
    }
    if (!/^[A-Za-z0-9-]{16,128}$/.test(token)) {
      return reply({ error: "Checkpoint token is missing or invalid." }, 400);
    }
    const validationUrl = `https://work.ink/_api/v2/token/isValid/${encodeURIComponent(token)}`;
    const check = await fetch(validationUrl);
    if (!check.ok) return reply({ error: "Could not validate the Work.ink checkpoint." }, 502);
    const result = await check.json();
    if (result?.valid !== true) return reply({ error: "That Work.ink checkpoint is invalid or expired." }, 403);
    if (Number(result?.info?.linkId) !== expectedLinkId) {
      return reply({ error: "This checkpoint link is not configured for 2x luck." }, 403);
    }
    const consume = await fetch(`${validationUrl}?deleteToken=1`);
    if (!consume.ok) return reply({ error: "Could not finalize the Work.ink checkpoint." }, 502);
    const consumed = await consume.json();
    if (consumed?.valid !== true || Number(consumed?.info?.linkId) !== expectedLinkId) {
      return reply({ error: "That Work.ink checkpoint was already used. Start a fresh checkpoint." }, 403);
    }
    const expiresAt = new Date(Date.now() + 120_000).toISOString();
    const saved = await fetch(`${projectUrl}/rest/v1/roob_rng_luck_boosts?on_conflict=user_id`, {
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
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      }),
    });
    if (!saved.ok) {
      console.error("luck boost save failed", saved.status);
      return reply({ error: "Checkpoint passed, but saving the luck boost failed." }, 503);
    }
    return reply({ active: true, expiresAt });
  } catch (error) {
    console.error("luck boost failed", error instanceof Error ? error.message : "unknown");
    return reply({ error: "Could not activate the luck boost. Try again." }, 500);
  }
});
