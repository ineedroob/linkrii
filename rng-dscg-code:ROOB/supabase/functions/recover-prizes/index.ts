import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const projectUrl = Deno.env.get("SUPABASE_URL")!;
const publishableKeys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
const publishableKey = publishableKeys.default ?? Deno.env.get("SUPABASE_ANON_KEY");
const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const adminKey = secretKeys.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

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
  if (request.headers.get("apikey") !== publishableKey) {
    return reply({ error: "Unauthorized" }, 401);
  }

  try {
    const user = await verifiedUser(request);
    if (!user) return reply({ error: "Sign in with a verified email first." }, 401);
    if (!adminKey) return reply({ error: "Gift recovery is not configured." }, 503);

    const response = await fetch(
      `${projectUrl}/rest/v1/roob_rng_prize_claims?select=prize,claim_url,won_odds&claimed_by=eq.${encodeURIComponent(user.id)}&claimed_at=not.is.null`,
      { headers: { apikey: adminKey, Authorization: `Bearer ${adminKey}` } },
    );
    if (!response.ok) {
      console.error("gift recovery lookup failed", response.status);
      return reply({ error: "Could not check your gift claims." }, 503);
    }

    const rows = await response.json();
    const rewards = Array.isArray(rows) ? rows.flatMap((row: { prize?: string; claim_url?: string | null; won_odds?: string | null }) => {
      const details: Record<string, { name: string; odds: string; color: string; claimUrl?: string }> = {
        nitro_basic: { name: "Nitro Basic", odds: "1 in 25,000", color: "#7289da" },
        nitro: { name: "Nitro", odds: "1 in 50,000", color: "#5865f2" },
        nitro_3_months: { name: "Nitro (3 Months)", odds: "1 in 5,000", color: "#32104A" },
        avatar_decor: { name: "Avatar Decor", odds: "1 in 5,000", color: "#8d63d8" },
        name_plate: { name: "Name Plate", odds: "1 in 10,000", color: "#d6b4ff" },
      };
      const reward = details[row.prize ?? ""];
      if (!reward) return [];
      const url = row.claim_url || (row.prize === "nitro_basic"
        ? Deno.env.get("DISCORD_NITRO_BASIC_GIFT_URL")
        : row.prize === "nitro"
        ? Deno.env.get("DISCORD_NITRO_GIFT_URL")
        : null);
      if (!url) return [];
      return [{ id: row.prize, ...reward, odds: typeof row.won_odds === "string" ? row.won_odds : reward.odds, claimUrl: url }];
    }) : [];

    const revocationResponse = await fetch(
      `${projectUrl}/rest/v1/roob_rng_inventory_revocations?select=prize,revoked_at&user_id=eq.${encodeURIComponent(user.id)}`,
      { headers: { apikey: adminKey, Authorization: `Bearer ${adminKey}` } },
    );
    if (!revocationResponse.ok) {
      console.error("inventory revocation lookup failed", revocationResponse.status);
      return reply({ error: "Could not sync removed gifts." }, 503);
    }
    const revocationRows = await revocationResponse.json();
    const prizeNames: Record<string, string> = { name_plate: "Name Plate", nitro_basic: "Nitro Basic" };
    const removedRewards = Array.isArray(revocationRows)
      ? revocationRows.flatMap((row: { prize?: string; revoked_at?: string }) => {
          const name = prizeNames[row.prize ?? ""];
          return name && typeof row.revoked_at === "string"
            ? [{ id: row.prize, name, revokedAt: row.revoked_at }]
            : [];
        })
      : [];
    return reply({ rewards, removedRewards });
  } catch (error) {
    console.error("gift recovery failed", error instanceof Error ? error.message : "unknown");
    return reply({ error: "Could not recover your gifts." }, 500);
  }
});
