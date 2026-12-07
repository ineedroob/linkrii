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
function authenticatedUserId(request: Request): string | null {
  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return null;
  try {
    const payload = authorization.slice(7).split(".")[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    return typeof decoded.sub === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(decoded.sub)
      ? decoded.sub
      : null;
  } catch {
    return null;
  }
}
async function callRpc(name: string, body: Record<string, unknown>) {
  const response = await fetch(`${projectUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: adminKey!,
      Authorization: `Bearer ${adminKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Luck database request failed: ${response.status}`);
  return await response.json();
}
async function getLuckState(userId: string) {
  const data = await callRpc("get_roob_rng_luck_state", { p_user_id: userId });
  if (!Array.isArray(data) || data.length !== 1) throw new Error("Could not check luck state.");
  return data[0];
}
function state(row: any) {
  const now = Date.now();
  const live = (value: unknown) => typeof value === "string" && Date.parse(value) > now ? value : null;
  const twoXExpiresAt = live(row.two_x_expires_at);
  const tenXExpiresAt = live(row.ten_x_expires_at);
  const hundredXExpiresAt = live(row.hundred_x_expires_at);
  const multiplier = hundredXExpiresAt ? 100 : tenXExpiresAt ? 10 : twoXExpiresAt ? 2 : 1;
  const expiresAt = multiplier === 100 ? hundredXExpiresAt : multiplier === 10 ? tenXExpiresAt : multiplier === 2 ? twoXExpiresAt : null;
  return {
    active: multiplier > 1,
    multiplier,
    expiresAt,
    twoXExpiresAt,
    tenXExpiresAt,
    hundredXExpiresAt,
    giftAvailable: row.gift_available === true,
    tenXGiftAvailable: row.ten_x_gift_available === true,
    customGifts: Array.isArray(row.custom_gifts) ? row.custom_gifts : [],
    activeCustomGifts: Array.isArray(row.active_custom_gifts) ? row.active_custom_gifts : [],
  };
}
async function saveCheckpointBoost(userId: string, multiplier: number, current: any) {
  const expiresAt = new Date(Date.now() + (multiplier === 10 ? 25_000 : 120_000)).toISOString();
  const response = await fetch(`${projectUrl}/rest/v1/roob_rng_luck_boosts?on_conflict=user_id`, {
    method: "POST",
    headers: {
      apikey: adminKey!,
      Authorization: `Bearer ${adminKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({
      user_id: userId,
      workink_link_id: expectedLinkId,
      expires_at: multiplier === 2 ? expiresAt : current.two_x_expires_at ?? "1970-01-01T00:00:00.000Z",
      ten_x_expires_at: multiplier === 10 ? expiresAt : current.ten_x_expires_at,
      hundred_x_expires_at: current.hundred_x_expires_at,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!response.ok) throw new Error("Checkpoint passed, but saving the luck boost failed.");
}
Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  if (!publishableKey || request.headers.get("apikey") !== publishableKey) return reply({ error: "Unauthorized" }, 401);
  if (!adminKey) return reply({ error: "Luck boost service is not configured." }, 503);
  const userId = authenticatedUserId(request);
  if (!userId) return reply({ error: "Sign in with a verified email first." }, 401);

  try {
    const current = await getLuckState(userId);
    if (current.email_confirmed !== true) return reply({ error: "Sign in with a verified email first." }, 401);
    const body = await request.json().catch(() => ({}));

    if (typeof body?.customGiftId === "string") {
      if (!/^[0-9a-f-]{36}$/i.test(body.customGiftId)) return reply({ error: "Invalid gift." }, 400);
      const expiresAt = await callRpc("redeem_roob_rng_custom_luck_gift", { p_user_id: userId, p_gift_id: body.customGiftId });
      if (typeof expiresAt !== "string") return reply({ error: "This luck gift was already claimed or is not yours." }, 409);
      return reply(state(await getLuckState(userId)));
    }

    if (body?.gift === true) {
      const giftMultiplier = Number(body?.multiplier ?? 100);
      const rpc = giftMultiplier === 10
        ? "redeem_roob_rng_luck_10x_gift"
        : giftMultiplier === 100
        ? "redeem_roob_rng_luck_gift"
        : null;
      if (!rpc) return reply({ error: "Unsupported gift boost." }, 400);
      const expiresAt = await callRpc(rpc, { p_user_id: userId });
      if (typeof expiresAt !== "string") return reply({ error: "This one-time luck gift was already opened." }, 409);
      return reply(state(await getLuckState(userId)));
    }

    const token = typeof body?.token === "string" ? body.token : "";
    if (!token) return reply(state(current));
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
    if (consumed?.valid !== true || Number(consumed?.info?.linkId) !== expectedLinkId) {
      return reply({ error: "That checkpoint was already used. Start a fresh checkpoint." }, 403);
    }

    await saveCheckpointBoost(userId, multiplier, current);
    return reply(state(await getLuckState(userId)));
  } catch (error) {
    console.error("luck boost failed", error instanceof Error ? error.message : "unknown");
    return reply({ error: "Could not activate the luck boost. Try again." }, 500);
  }
});
