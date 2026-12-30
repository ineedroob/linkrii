import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Outcome = { id: string; name: string; color: string; weight: number; prize?: boolean; cutscene?: boolean; extraPrize?: boolean; claimUrl?: string };
type RollState = { email_confirmed: boolean; nitro_basic_claimed: boolean; nitro_claimed: boolean; nitro_3_months_claimed: boolean; avatar_decor_claimed: boolean; name_plate_claimed: boolean; luck_multiplier: number };

function randomBelow(max: number): number {
  const range = 0x1_0000_0000;
  const limit = range - (range % max);
  const value = new Uint32Array(1);
  do crypto.getRandomValues(value); while (value[0] >= limit);
  return value[0] % max;
}

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

const projectUrl = Deno.env.get("SUPABASE_URL")!;
const publishableKeys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
const allowedPublishableKey = publishableKeys.default ?? Deno.env.get("SUPABASE_ANON_KEY");
const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const adminKey = secretKeys.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

async function db(path: string, init: RequestInit = {}): Promise<Response> {
  if (!adminKey) throw new Error("Missing Supabase server key");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    return await fetch(`${projectUrl}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: adminKey,
        Authorization: `Bearer ${adminKey}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

function pick(pool: Outcome[]): Outcome {
  const total = pool.reduce((sum, item) => sum + item.weight, 0);
  let bucket = randomBelow(total);
  for (const item of pool) {
    if (bucket < item.weight) return item;
    bucket -= item.weight;
  }
  return pool[0];
}



async function claim(id: string, userId: string, odds: string): Promise<{ won: boolean; claimUrl: string | null }> {
  const res = await db(`roob_rng_prize_claims?prize=eq.${id}&claimed_at=is.null`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ claimed_at: new Date().toISOString(), claimed_by: userId, won_odds: odds }),
  });
  if (!res.ok) throw new Error("Prize claim failed");
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length !== 1) return { won: false, claimUrl: null };
  const value = rows[0]?.claim_url;
  return { won: true, claimUrl: typeof value === "string" ? value : null };
}

async function extraPrizes(): Promise<Array<{id:string;prize_type:string;display_name:string;claim_url:string;weight:number;color:string}>> {
 const response=await db("roob_rng_extra_prize_claims?select=id,prize_type,display_name,claim_url,weight,color&claimed_at=is.null");
 if(!response.ok)throw new Error("Extra prize lookup failed");
 return await response.json();
}
async function claimExtra(id:string,userId:string,odds:string):Promise<{won:boolean;claimUrl:string|null}> {
 const response=await db(`roob_rng_extra_prize_claims?id=eq.${encodeURIComponent(id)}&claimed_at=is.null`,{
  method:"PATCH",headers:{Prefer:"return=representation"},
  body:JSON.stringify({claimed_at:new Date().toISOString(),claimed_by:userId})
 });
 if(!response.ok)throw new Error("Extra prize claim failed");
 const rows=await response.json();
 if(!Array.isArray(rows)||rows.length!==1)return {won:false,claimUrl:null};
 return {won:true,claimUrl:typeof rows[0].claim_url==="string"?rows[0].claim_url:null};
}
function oneIn(total: number, weight: number): string {
  const chance = total / weight;
  const nearest = Math.round(chance);
  const amount = Math.abs(chance - nearest) < 0.005
    ? nearest.toLocaleString("en-US")
    : chance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `1 in ${amount}`;
}

async function rollState(userId: string): Promise<RollState> {
  const response = await db("rpc/get_roob_rng_roll_state", {
    method: "POST",
    body: JSON.stringify({ p_user_id: userId }),
  });
  if (!response.ok) throw new Error("Roll status lookup failed");
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error("Roll status is missing");
  return rows[0] as RollState;
}

// Supabase verifies the JWT at the function gateway (verify_jwt=true).
function authenticatedUserId(request: Request): string | null {
  const authorization = request.headers.get("Authorization") ?? "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  try {
    const payload = match[1].split(".")[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    return typeof claims.sub === "string" ? claims.sub : null;
  } catch {
    return null;
  }
}


async function voucherAction(action: string, id: unknown, userId: string): Promise<Response> {
  if (action === "list_apai_vouchers") {
    const r=await db("roob_apai_vouchers?select=id,created_at&user_id=eq."+encodeURIComponent(userId)+"&order=created_at.desc");
    if(!r.ok) throw new Error("Voucher lookup failed");
    return reply({vouchers:await r.json()});
  }
  if(typeof id!=="string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return reply({error:"Invalid gift."},400);
  const r=await db("roob_apai_vouchers?select=id&id=eq."+id+"&user_id=eq."+encodeURIComponent(userId));
  if(!r.ok) throw new Error("Voucher lookup failed");
  const rows=await r.json(); if(!rows.length) return reply({error:"Gift not found."},404);
  const k=await db("roob_apai_reward_key?select=secret&id=eq.1");
  if(!k.ok) throw new Error("Key lookup failed");
  const keys=await k.json(); if(!keys[0]?.secret) throw new Error("Missing reward key");
  const encoder=new TextEncoder(), nonce=id.toLowerCase().replace(/-/g,"");
  const key=await crypto.subtle.importKey("raw",encoder.encode(keys[0].secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const mac=new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode("rng-v1:"+nonce+":250")));
  const signature=Array.from(mac.slice(0,16),b=>b.toString(16).padStart(2,"0")).join("");
  return reply({code:"rng-"+nonce+"-"+signature});
}
async function createApaiVoucher(userId:string):Promise<string> {
  const r=await db("roob_apai_vouchers",{method:"POST",headers:{Prefer:"return=representation"},body:JSON.stringify({user_id:userId})});
  if(!r.ok) throw new Error("Voucher creation failed");
  const rows=await r.json(); if(!rows[0]?.id) throw new Error("Voucher missing");
  return rows[0].id;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const suppliedKey = request.headers.get("apikey");
  if (!allowedPublishableKey || suppliedKey !== allowedPublishableKey) {
    return reply({ error: "Unauthorized" }, 401);
  }

  const basicGift = Deno.env.get("DISCORD_NITRO_BASIC_GIFT_URL");
  if (!basicGift) return reply({ error: "Prize service is not configured" }, 503);

  try {
    const userId = authenticatedUserId(request);
    if (!userId) return reply({ error: "Sign in with a verified email to roll." }, 401);
    const hasNitroGift = Boolean(Deno.env.get("DISCORD_NITRO_GIFT_URL"));
    const state = await rollState(userId);
    if (!state.email_confirmed) return reply({ error: "Sign in with a verified email to roll." }, 401);
    let payload: {action?:string; id?:unknown}={};
    try { payload=await request.json(); } catch {}
    if(payload.action==="list_apai_vouchers" || payload.action==="open_apai_voucher") return await voucherAction(payload.action,payload.id,userId);
    const basicClaimed = state.nitro_basic_claimed;
    const nitroClaimed = hasNitroGift ? state.nitro_claimed : true;
    const threeMonthClaimed = state.nitro_3_months_claimed;
    const decorClaimed = state.avatar_decor_claimed;
    const namePlateClaimed = state.name_plate_claimed;
    const luckFactor = state.luck_multiplier;

    let outcomes: Outcome[] = [
      { id: "common", name: "Common", color: "#b9bdc4", weight: 499500000 + (basicClaimed ? 40000 : 0) + (hasNitroGift && nitroClaimed ? 20000 : 0) + (threeMonthClaimed ? 200000 : 0) + (decorClaimed ? 200000 : 0) + (namePlateClaimed ? 100000 : 0) - 788808 },
      { id: "uncommon", name: "Uncommon", color: "#63bd8b", weight: 250000000 },
      { id: "rare", name: "Rare", color: "#579add", weight: 125000000 },
      { id: "epic", name: "Epic", color: "#aa78df", weight: 50000000 },
      { id: "legendary", name: "Legendary", color: "#df9e50", weight: 40000000 },
      { id: "mythic", name: "Mythic", color: "#d96d8c", weight: hasNitroGift ? 17340000 : 17360000 },
      { id: "celestial", name: "Celestial", color: "#ffc878", weight: 10000000 },
      { id: "divine", name: "Divine", color: "#fe7898", weight: 4000000 },
      { id: "eternal", name: "Eternal", color: "#4abbbf", weight: 2000000 },
      { id: "secret", name: "Secret", color: "#b987ff", weight: 1000000 },
      { id: "transcendent", name: "Transcendent", color: "#c5e77a", weight: 400000 },
      { id: "astral", name: "Astral", color: "#e4f0ff", weight: 200000 },
      { id: "ap_ai_tokens_250", name: "250 APAI TOKENS", color: "#8ce6ff", weight: 400000 },
      { id: "Flushed", name: "Flushed", color: "#ff8fb3", weight: 81820, cutscene: true },
      { id: "777", name: "777", color: "#ffd84d", weight: 128584 },
      { id: "solar", name: "Solar", color: "#ffb347", weight: 70215, cutscene: true },
      { id: "mogged", name: "Mogged", color: "#d9d9df", weight: 59880, cutscene: true },
      { id: "verity", name: "Verity", color: "#ffe34d", weight: 48309, cutscene: true },
    ];
    if (!basicClaimed) outcomes.push({ id: "nitro_basic", name: "Nitro Basic", color: "#7289da", weight: 40000, prize: true, cutscene: true });
    if (hasNitroGift && !nitroClaimed) outcomes.push({ id: "nitro", name: "Nitro", color: "#5865f2", weight: 20000, prize: true, cutscene: true });
    if (!threeMonthClaimed) outcomes.push({ id: "nitro_3_months", name: "Nitro (3 Months)", color: "#32104A", weight: 200000, prize: true });
    if (!decorClaimed) outcomes.push({ id: "avatar_decor", name: "Avatar Decor", color: "#8d63d8", weight: 200000, prize: true });
    if (!namePlateClaimed) outcomes.push({ id: "name_plate", name: "Name Plate", color: "#d6b4ff", weight: 100000, prize: true, cutscene: true });

    const extraRows = await extraPrizes();
    outcomes.find(item => item.id === "common")!.weight -= extraRows.reduce((sum, item) => sum + item.weight, 0);
    for (const prize of extraRows) outcomes.push({
      id: prize.id, name: prize.display_name, color: prize.color, weight: prize.weight,
      prize: true, cutscene: true, extraPrize: true, claimUrl: prize.claim_url,
    });

    const baseTotal = outcomes.reduce((sum, item) => sum + item.weight, 0);
    const cutsceneGroups = new Map(outcomes.map(item => {
      const oneIn = Math.round(baseTotal / item.weight);
      const group = oneIn >= 10000 ? "cinematic" : oneIn >= 5000 ? "shatter" : oneIn >= 1000 ? "long" : "none";
      return [item.id, group] as const;
    }));

    if (luckFactor > 1) {
      const luckyOutcomes = outcomes.filter((item) => item.id !== "common" && item.weight <= 1000000);
      const originalRareWeight = luckyOutcomes.reduce((sum, item) => sum + item.weight, 0);
      const common = outcomes.find((item) => item.id === "common")!;
      const effectiveFactor = Math.min(luckFactor, 1 + Math.floor(common.weight * 0.5) / Math.max(1, originalRareWeight));
      let addedWeight = 0;
      for (const item of luckyOutcomes) {
        const boostedWeight = Math.floor(item.weight * effectiveFactor);
        addedWeight += boostedWeight - item.weight;
        item.weight = boostedWeight;
      }
      common.weight -= addedWeight;
    }

    let outcome = pick(outcomes);
    let claimUrl: string | null = null;
    let voucherId: string | null = null;

    if (outcome.prize) {
      const currentTotal = outcomes.reduce((sum, item) => sum + item.weight, 0);
      const winningOdds = oneIn(currentTotal, outcome.weight);
      const claimResult = outcome.extraPrize ? await claimExtra(outcome.id, userId, winningOdds) : await claim(outcome.id, userId, winningOdds);
      if (claimResult.won) {
        claimUrl = outcome.id === "nitro_basic"
          ? basicGift
          : outcome.id === "nitro"
          ? Deno.env.get("DISCORD_NITRO_GIFT_URL")!
           : outcome.extraPrize ? claimResult.claimUrl : claimResult.claimUrl;
        if (!claimUrl) throw new Error("Won prize has no claim URL");
        const consumedWeight = outcome.weight;
        outcomes = outcomes.filter((item) => item.id !== outcome.id);
        outcomes.find((item) => item.id === "common")!.weight += consumedWeight;
      } else {
        const consumedWeight = outcome.weight;
        outcomes = outcomes.filter((item) => item.id !== outcome.id);
        outcomes.find((item) => item.id === "common")!.weight += consumedWeight;
        outcome = pick(outcomes);
      }
    }

    if(outcome.id==="ap_ai_tokens_250") voucherId=await createApaiVoucher(userId);
    const total = outcomes.reduce((sum, item) => sum + item.weight, 0);
    const odds = oneIn(total, outcome.weight);

    const availableOutcomes = outcomes.map((item) => ({
      name: item.name,
      color: item.color,
      odds: oneIn(total, item.weight),
    }));

    return reply({
      outcome: { name: outcome.name, odds, color: outcome.color, cutscene: (cutsceneGroups.get(outcome.id) ?? "none") !== "none", cutsceneGroup: cutsceneGroups.get(outcome.id) ?? "none" },
      claimUrl,
      voucherId,
      availableOutcomes,
    });
  } catch (error) {
    console.error("roll failed", error instanceof Error ? error.message : "unknown");
    return reply({ error: "Roll failed. Try again." }, 500);
  }
});