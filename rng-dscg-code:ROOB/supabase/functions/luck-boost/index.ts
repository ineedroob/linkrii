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
async function storedBoosts(userId: string) {
  const response = await fetch(
    `${projectUrl}/rest/v1/roob_rng_luck_boosts?select=expires_at,ten_x_expires_at&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    { headers: { apikey: adminKey!, Authorization: `Bearer ${adminKey}` } },
  );
  if (!response.ok) throw new Error("Could not check luck timer.");
  const rows = await response.json();
  return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
}
async function giftAvailable(userId: string): Promise<boolean> {
  const response = await fetch(
    `${projectUrl}/rest/v1/roob_rng_luck_gifts?select=claimed_at&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    { headers: { apikey: adminKey!, Authorization: `Bearer ${adminKey}` } },
  );
  if (!response.ok) throw new Error("Could not check the luck gift.");
  const rows = await response.json();
  return Array.isArray(rows) && rows.length === 1 && rows[0].claimed_at === null;
}
function state(row: any, canOpenGift: boolean) {
  const now = Date.now();
  const twoXExpiresAt = typeof row?.expires_at === "string" && Date.parse(row.expires_at) > now ? row.expires_at : null;
  const tenXExpiresAt = typeof row?.ten_x_expires_at === "string" && Date.parse(row.ten_x_expires_at) > now ? row.ten_x_expires_at : null;
  const multiplier = tenXExpiresAt ? 10 : twoXExpiresAt ? 2 : 1;
  return {
    active: multiplier > 1,
    multiplier,
    expiresAt: multiplier === 10 ? tenXExpiresAt : multiplier === 2 ? twoXExpiresAt : null,
    twoXExpiresAt,
    tenXExpiresAt,
    giftAvailable: canOpenGift,
  };
}
Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  if (!publishableKey || request.headers.get("apikey") !== publishableKey) return reply({ error: "Unauthorized" }, 401);
  try {
    const user = await verifiedUser(request);
    if (!user) return reply({ error: "Sign in with a verified email first." }, 401);
    if (!adminKey) return reply({ error: "Luck boost service is not configured." }, 503);
    const body = await request.json().catch(() => ({}));
    if (body?.gift === true) {
      const redeemed = await fetch(`${projectUrl}/rest/v1/rpc/redeem_roob_rng_luck_gift`, {
        method: "POST",
        headers: {
          apikey: adminKey,
          Authorization: `Bearer ${adminKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_user_id: user.id }),
      });
      if (!redeemed.ok) return reply({ error: "Could not open the one-time gift." }, 503);
      const expiresAt = await redeemed.json();
      if (typeof expiresAt !== "string") return reply({ error: "This one-time luck gift was already opened." }, 409);
      const row = await storedBoosts(user.id);
      return reply(state(row, await giftAvailable(user.id)));
    }

    const token = typeof body?.token === "string" ? body.token : "";
    if (!token) {
      const row = await storedBoosts(user.id);
      return reply(state(row, await giftAvailable(user.id)));
    }
    const multiplier = Number(body?.multiplier ?? 2);
    if (multiplier !== 2 && multiplier !== 10) return reply({ error: "Unsupported luck boost." }, 400);
    if (!/^[A-Za-z0-9-]{16,128}$/.test(token)) return reply({ error: "Checkpoint token is missing or invalid." }, 400);
    const validationUrl = `https://work.ink/_api/v2/token/isValid/${encodeURIComponent(token)}`;
    const check = await fetch(validationUrl);
    if (!check.ok) return reply({ error: "Could not validate the Work.ink checkpoint." }, 502);
    const result = await check.json();
    if (result?.valid !== true) return reply({ error: "That Work.ink checkpoint is invalid or expired." }, 403);
    if (Number(result?.info?.linkId) !== expectedLinkId) return reply({ error: "This checkpoint link is not configured for luck." }, 403);
    const consume = await fetch(`${validationUrl}?deleteToken=1`);
    if (!consume.ok) return reply({ error: "Could not finalize the Work.ink checkpoint." }, 502);
    const consumed = await consume.json();
    if (consumed?.valid !== true || Number(consumed?.info?.linkId) !== expectedLinkId) return reply({ error: "That Work.ink checkpoint was already used. Start a fresh checkpoint." }, 403);

    const current = await storedBoosts(user.id);
    const expiresAt = new Date(Date.now() + (multiplier === 10 ? 25_000 : 120_000)).toISOString();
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
        expires_at: multiplier === 2 ? expiresAt : current?.expires_at ?? "1970-01-01T00:00:00.000Z",
        ten_x_expires_at: multiplier === 10 ? expiresAt : current?.ten_x_expires_at ?? null,
        updated_at: new Date().toISOString(),
      }),
    });
    if (!saved.ok) {
      console.error("luck boost save failed", saved.status);
      return reply({ error: "Checkpoint passed, but saving the luck boost failed." }, 503);
    }
    const row = await storedBoosts(user.id);
    return reply(state(row, await giftAvailable(user.id)));
  } catch (error) {
    console.error("luck boost failed", error instanceof Error ? error.message : "unknown");
    return reply({ error: "Could not activate the luck boost. Try again." }, 500);
  }
});
