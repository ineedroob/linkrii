-- Prize claim state is private to the roll Edge Function. Store redeemable URLs
-- directly in this table through Supabase; never commit them to this file.
create table if not exists public.roob_rng_prize_claims (
  prize text primary key check (prize = any (array['nitro_basic'::text, 'nitro'::text, 'nitro_3_months'::text, 'avatar_decor'::text, 'name_plate'::text])),
  claimed_at timestamptz,
  claim_url text,
  claimed_by uuid references auth.users (id) on delete set null
);
alter table public.roob_rng_prize_claims
  add column if not exists claim_url text;
alter table public.roob_rng_prize_claims
  add column if not exists claimed_by uuid references auth.users (id) on delete set null;
alter table public.roob_rng_prize_claims
  add column if not exists won_odds text;
create index if not exists roob_rng_prize_claims_claimed_by_idx
  on public.roob_rng_prize_claims (claimed_by);
alter table public.roob_rng_prize_claims
  drop constraint if exists roob_rng_prize_claims_prize_check;
alter table public.roob_rng_prize_claims
  add constraint roob_rng_prize_claims_prize_check
  check (prize = any (array['nitro_basic'::text, 'nitro'::text, 'nitro_3_months'::text, 'avatar_decor'::text, 'name_plate'::text]));
alter table public.roob_rng_prize_claims enable row level security;
revoke all on table public.roob_rng_prize_claims from anon, authenticated;
grant select, update on table public.roob_rng_prize_claims to service_role;
insert into public.roob_rng_prize_claims (prize, claimed_at)
values ('nitro_basic', null), ('nitro', null), ('nitro_3_months', null), ('avatar_decor', null), ('name_plate', null)
on conflict (prize) do nothing;

create table if not exists public.roob_rng_auto_spin_unlocks (
  user_id uuid primary key references auth.users (id) on delete cascade,
  workink_link_id bigint not null,
  unlocked_at timestamptz not null default now()
);
alter table public.roob_rng_auto_spin_unlocks enable row level security;
revoke all on table public.roob_rng_auto_spin_unlocks from anon, authenticated;
grant select on table public.roob_rng_auto_spin_unlocks to authenticated;
drop policy if exists "Users can read their own auto-spin unlock" on public.roob_rng_auto_spin_unlocks;
create policy "Users can read their own auto-spin unlock"
  on public.roob_rng_auto_spin_unlocks for select to authenticated
  using (auth.uid() = user_id);

create table if not exists public.roob_rng_luck_boosts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  ten_x_expires_at timestamptz,
  hundred_x_expires_at timestamptz,
  workink_link_id bigint not null,
  updated_at timestamptz not null default now()
);
alter table public.roob_rng_luck_boosts
  add column if not exists hundred_x_expires_at timestamptz;
alter table public.roob_rng_luck_boosts enable row level security;
revoke all on table public.roob_rng_luck_boosts from anon, authenticated;
grant select, insert, update on table public.roob_rng_luck_boosts to service_role;
comment on table public.roob_rng_luck_boosts is 'Account-bound temporary 2x, 10x, and 100x luck boosts redeemed through verified checkpoints or a one-time gift.';

create table if not exists public.roob_rng_inventory_revocations (
  user_id uuid not null references auth.users (id) on delete cascade,
  prize text not null,
  revoked_at timestamptz not null default now(),
  primary key (user_id, prize)
);
alter table public.roob_rng_inventory_revocations enable row level security;
revoke all on table public.roob_rng_inventory_revocations from anon, authenticated;
grant select, insert, update on table public.roob_rng_inventory_revocations to service_role;
comment on table public.roob_rng_inventory_revocations is 'Private markers used to remove revoked one-time gift entries from a user’s local inventory on their next sync.';

create table if not exists public.roob_rng_luck_gifts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.roob_rng_luck_gifts enable row level security;
revoke all on table public.roob_rng_luck_gifts from anon, authenticated;
grant select, update on table public.roob_rng_luck_gifts to service_role;

create table if not exists public.roob_rng_luck_10x_gifts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.roob_rng_luck_10x_gifts enable row level security;
revoke all on table public.roob_rng_luck_10x_gifts from anon, authenticated;
grant select, update on table public.roob_rng_luck_10x_gifts to service_role;
create table if not exists public.roob_rng_custom_luck_gifts (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users (id) on delete cascade,
  created_by uuid not null references auth.users (id),
  multiplier integer not null check (multiplier between 2 and 1000000),
  duration_seconds integer not null check (duration_seconds between 1 and 604800),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  expires_at timestamptz
);
create index if not exists roob_rng_custom_luck_gifts_pending_idx on public.roob_rng_custom_luck_gifts (recipient_id, created_at) where claimed_at is null;
create index if not exists roob_rng_custom_luck_gifts_active_idx on public.roob_rng_custom_luck_gifts (recipient_id, expires_at) where claimed_at is not null;
alter table public.roob_rng_custom_luck_gifts enable row level security;
revoke all on table public.roob_rng_custom_luck_gifts from anon, authenticated;
grant select, insert, update on table public.roob_rng_custom_luck_gifts to service_role;
create or replace function public.redeem_roob_rng_luck_gift(p_user_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_claimed_user uuid;
  v_expires_at timestamptz := now() + interval '25 seconds';
begin
  update public.roob_rng_luck_gifts
  set claimed_at = now()
  where user_id = p_user_id and claimed_at is null
  returning user_id into v_claimed_user;
  if v_claimed_user is null then return null; end if;
  insert into public.roob_rng_luck_boosts (user_id, expires_at, ten_x_expires_at, hundred_x_expires_at, workink_link_id, updated_at)
  values (p_user_id, 'epoch'::timestamptz, null, v_expires_at, 5085804, now())
  on conflict (user_id) do update
    set hundred_x_expires_at = excluded.hundred_x_expires_at, updated_at = excluded.updated_at;
  return v_expires_at;
end;
$$;
revoke all on function public.redeem_roob_rng_luck_gift(uuid) from public, anon, authenticated;
grant execute on function public.redeem_roob_rng_luck_gift(uuid) to service_role;
create or replace function public.redeem_roob_rng_luck_10x_gift(p_user_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public, auth
as $
declare
  v_claimed_user uuid;
  v_expires_at timestamptz := now() + interval '25 seconds';
begin
  update public.roob_rng_luck_10x_gifts
  set claimed_at = now()
  where user_id = p_user_id and claimed_at is null
  returning user_id into v_claimed_user;
  if v_claimed_user is null then return null; end if;
  insert into public.roob_rng_luck_boosts
    (user_id, expires_at, ten_x_expires_at, hundred_x_expires_at, workink_link_id, updated_at)
  values (p_user_id, 'epoch'::timestamptz, v_expires_at, null, 5085804, now())
  on conflict (user_id) do update
    set ten_x_expires_at = excluded.ten_x_expires_at, updated_at = excluded.updated_at;
  return v_expires_at;
end;
$;
revoke all on function public.redeem_roob_rng_luck_10x_gift(uuid) from public, anon, authenticated;
grant execute on function public.redeem_roob_rng_luck_10x_gift(uuid) to service_role;

create or replace function public.send_roob_rng_custom_luck_gift(p_admin_user_id uuid,p_recipient_email text,p_multiplier integer,p_duration_seconds integer)
returns uuid language plpgsql security definer set search_path=public,auth as $
declare v_recipient_id uuid; v_gift_id uuid; v_email text:=lower(trim(coalesce(p_recipient_email,'')));
begin
  if not exists(select 1 from auth.users where id=p_admin_user_id and lower(email)='ineedroob@gmail.com' and (email_confirmed_at is not null or confirmed_at is not null)) then
    raise exception using errcode='42501',message='Admin access denied.';
  end if;
  if p_multiplier is null or p_multiplier<2 or p_multiplier>1000000 then raise exception using errcode='22023',message='Multiplier must be between 2 and 1,000,000.'; end if;
  if p_duration_seconds is null or p_duration_seconds<1 or p_duration_seconds>604800 then raise exception using errcode='22023',message='Duration must be between 1 second and 7 days.'; end if;
  select id into v_recipient_id from auth.users where lower(email)=v_email limit 1;
  if v_recipient_id is null then raise exception using errcode='P0002',message='No RoobRNG account exists for that email.'; end if;
  insert into public.roob_rng_custom_luck_gifts(recipient_id,created_by,multiplier,duration_seconds) values(v_recipient_id,p_admin_user_id,p_multiplier,p_duration_seconds) returning id into v_gift_id;
  return v_gift_id;
end; $;
revoke all on function public.send_roob_rng_custom_luck_gift(uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.send_roob_rng_custom_luck_gift(uuid,text,integer,integer) to service_role;

create or replace function public.redeem_roob_rng_custom_luck_gift(p_user_id uuid,p_gift_id uuid)
returns timestamptz language plpgsql security definer set search_path=public,auth as $
declare v_expires_at timestamptz;
begin
  update public.roob_rng_custom_luck_gifts set claimed_at=now(),expires_at=now()+duration_seconds*interval '1 second'
  where id=p_gift_id and recipient_id=p_user_id and claimed_at is null returning expires_at into v_expires_at;
  return v_expires_at;
end; $;
revoke all on function public.redeem_roob_rng_custom_luck_gift(uuid,uuid) from public,anon,authenticated;
grant execute on function public.redeem_roob_rng_custom_luck_gift(uuid,uuid) to service_role;

create or replace function public.get_roob_rng_roll_state(p_user_id uuid)
returns table (
  email_confirmed boolean,
  nitro_basic_claimed boolean,
  nitro_claimed boolean,
  nitro_3_months_claimed boolean,
  avatar_decor_claimed boolean,
  name_plate_claimed boolean,
  luck_multiplier integer
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select
    coalesce((
      select u.email_confirmed_at is not null or u.confirmed_at is not null
      from auth.users u where u.id = p_user_id
    ), false),
    exists (select 1 from public.roob_rng_prize_claims where prize = 'nitro_basic' and claimed_at is not null),
    exists (select 1 from public.roob_rng_prize_claims where prize = 'nitro' and claimed_at is not null),
    exists (select 1 from public.roob_rng_prize_claims where prize = 'nitro_3_months' and claimed_at is not null),
    exists (select 1 from public.roob_rng_prize_claims where prize = 'avatar_decor' and claimed_at is not null),
    exists (select 1 from public.roob_rng_prize_claims where prize = 'name_plate' and claimed_at is not null),
    greatest(
      case
        when exists (select 1 from public.roob_rng_luck_boosts where user_id = p_user_id and hundred_x_expires_at > now()) then 100
        when exists (select 1 from public.roob_rng_luck_boosts where user_id = p_user_id and ten_x_expires_at > now()) then 10
        when exists (select 1 from public.roob_rng_luck_boosts where user_id = p_user_id and expires_at > now()) then 2
        else 1
      end,
      coalesce((select max(multiplier) from public.roob_rng_custom_luck_gifts where recipient_id=p_user_id and claimed_at is not null and expires_at>now()),1)
    );
$$;
revoke all on function public.get_roob_rng_roll_state(uuid) from public, anon, authenticated;
grant execute on function public.get_roob_rng_roll_state(uuid) to service_role;

drop function if exists public.get_roob_rng_luck_state(uuid);
create function public.get_roob_rng_luck_state(p_user_id uuid)
returns table(email_confirmed boolean,two_x_expires_at timestamptz,ten_x_expires_at timestamptz,hundred_x_expires_at timestamptz,gift_available boolean,ten_x_gift_available boolean,custom_gifts jsonb,active_custom_gifts jsonb)
language sql stable security definer set search_path=public,auth as $$
  select coalesce((select u.email_confirmed_at is not null or u.confirmed_at is not null from auth.users u where u.id=p_user_id),false),
    b.expires_at,b.ten_x_expires_at,b.hundred_x_expires_at,
    exists(select 1 from public.roob_rng_luck_gifts g where g.user_id=p_user_id and g.claimed_at is null),
    exists(select 1 from public.roob_rng_luck_10x_gifts g where g.user_id=p_user_id and g.claimed_at is null),
    coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'multiplier',g.multiplier,'durationSeconds',g.duration_seconds) order by g.created_at desc) from public.roob_rng_custom_luck_gifts g where g.recipient_id=p_user_id and g.claimed_at is null),'[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('multiplier',g.multiplier,'expiresAt',g.expires_at) order by g.multiplier desc,g.expires_at desc) from public.roob_rng_custom_luck_gifts g where g.recipient_id=p_user_id and g.claimed_at is not null and g.expires_at>now()),'[]'::jsonb)
  from (values(p_user_id)) requested(user_id)
  left join public.roob_rng_luck_boosts b on b.user_id=requested.user_id;
$$;
revoke all on function public.get_roob_rng_luck_state(uuid) from public,anon,authenticated;
grant execute on function public.get_roob_rng_luck_state(uuid) to service_role;


create table if not exists public.roob_rng_roll_limits (
 user_id uuid primary key references auth.users(id) on delete cascade,
 last_allowed_at timestamptz,
 burst_started_at timestamptz,
 rapid_count integer not null default 0,
 blocked_until timestamptz
);
alter table public.roob_rng_roll_limits enable row level security;
revoke all on table public.roob_rng_roll_limits from anon, authenticated;
grant select, insert, update on table public.roob_rng_roll_limits to service_role;

create or replace function public.check_roob_rng_roll_limit(p_user_id uuid)
returns table(allowed boolean, blocked_until timestamptz)
language plpgsql security definer set search_path=public,auth as $$
declare
 v_row public.roob_rng_roll_limits%rowtype;
 v_now timestamptz;
 v_count integer;
begin
 insert into public.roob_rng_roll_limits(user_id) values(p_user_id)
 on conflict(user_id) do nothing;
 select * into v_row from public.roob_rng_roll_limits l
 where l.user_id=p_user_id for update;
 v_now:=clock_timestamp();
 if v_row.blocked_until is not null and v_row.blocked_until>v_now then
   return query select false,v_row.blocked_until;
   return;
 end if;
 if v_row.last_allowed_at is null or v_now>=v_row.last_allowed_at+interval '600 milliseconds' then
   update public.roob_rng_roll_limits l set last_allowed_at=v_now,blocked_until=null,
     rapid_count=case when l.burst_started_at>v_now-interval '5 seconds' then l.rapid_count else 0 end,
     burst_started_at=case when l.burst_started_at>v_now-interval '5 seconds' then l.burst_started_at else null end
   where l.user_id=p_user_id;
   return query select true,null::timestamptz;
   return;
 end if;
 v_count:=case when v_row.burst_started_at>v_now-interval '5 seconds' then v_row.rapid_count+1 else 1 end;
 if v_count>=5 then
   update public.roob_rng_roll_limits l set rapid_count=v_count,blocked_until=v_now+interval '1 minute',
      burst_started_at=v_now where l.user_id=p_user_id;
   return query select false,v_now+interval '1 minute';
 else
   update public.roob_rng_roll_limits l set rapid_count=v_count,
     burst_started_at=case when v_row.burst_started_at>v_now-interval '5 seconds' then v_row.burst_started_at else v_now end
   where l.user_id=p_user_id;
   return query select false,null::timestamptz;
 end if;
end; $$;
revoke all on function public.check_roob_rng_roll_limit(uuid) from public,anon,authenticated;
grant execute on function public.check_roob_rng_roll_limit(uuid) to service_role;
