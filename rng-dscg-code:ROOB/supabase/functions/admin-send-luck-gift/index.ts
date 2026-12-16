import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"apikey, authorization, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"};
const projectUrl=Deno.env.get("SUPABASE_URL")!;
const keyMap=JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")??"{}");
const publishableKey=keyMap.default??Deno.env.get("SUPABASE_ANON_KEY");
const secretMap=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")??"{}");
const serviceKey=secretMap.default??Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
function reply(body:unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}})}
function authenticatedUserId(request:Request):string|null{
 const header=request.headers.get("Authorization")??"";
 if(!header.startsWith("Bearer "))return null;
 try{const payload=header.slice(7).split(".")[1];if(!payload)return null;const normalized=payload.replace(/-/g,"+").replace(/_/g,"/");const decoded=JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length/4)*4,"=")));return typeof decoded.sub==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(decoded.sub)?decoded.sub:null}catch{return null}
}
Deno.serve(async(request:Request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(request.method!=="POST")return reply({error:"Method not allowed"},405);
 if(!publishableKey||request.headers.get("apikey")!==publishableKey)return reply({error:"Unauthorized"},401);
 if(!serviceKey)return reply({error:"Gift service is not configured."},503);
 const adminUserId=authenticatedUserId(request);
 if(!adminUserId)return reply({error:"Sign in with the admin account first."},401);
 const body=await request.json().catch(()=>({}));
 const recipientEmail=typeof body?.recipientEmail==="string"?body.recipientEmail.trim():"";
 const multiplier=Number(body?.multiplier);
 const durationSeconds=Number(body?.durationSeconds);
 if(!recipientEmail||recipientEmail.length>320||!Number.isInteger(multiplier)||multiplier<2||multiplier>1000000||!Number.isInteger(durationSeconds)||durationSeconds<1||durationSeconds>604800)
  return reply({error:"Use a registered account email, 2×–1,000,000×, and a duration from 1 second to 7 days."},400);
 try{
  const response=await fetch(`${projectUrl}/rest/v1/rpc/send_roob_rng_custom_luck_gift`,{
   method:"POST",
   headers:{apikey:serviceKey,Authorization:`Bearer ${serviceKey}`,"Content-Type":"application/json"},
   body:JSON.stringify({p_admin_user_id:adminUserId,p_recipient_email:recipientEmail,p_multiplier:multiplier,p_duration_seconds:durationSeconds})
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok){const message=typeof result?.message==="string"?result.message:"Could not send the gift.";return reply({error:message},response.status===403?403:400)}
  if(typeof result!=="string")return reply({error:"Gift was not created."},500);
  return reply({success:true,giftId:result,recipientEmail,multiplier,durationSeconds});
 }catch(error){console.error("admin luck gift failed",error instanceof Error?error.message:"unknown");return reply({error:"Could not send the gift. Try again."},500)}
});
