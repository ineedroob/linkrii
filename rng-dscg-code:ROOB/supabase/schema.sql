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
    case
      when exists (select 1 from public.roob_rng_luck_boosts where user_id = p_user_id and hundred_x_expires_at > now()) then 100
      when exists (select 1 from public.roob_rng_luck_boosts where user_id = p_user_id and ten_x_expires_at > now()) then 10
      when exists (select 1 from public.roob_rng_luck_boosts where user_id = p_user_id and expires_at > now()) then 2
      else 1
    end;
$$;
revoke all on function public.get_roob_rng_roll_state(uuid) from public, anon, authenticated;
grant execute on function public.get_roob_rng_roll_state(uuid) to service_role;

drop function if exists public.get_roob_rng_luck_state(uuid);
create function public.get_roob_rng_luck_state(p_user_id uuid)
returns table (
  email_confirmed boolean,
  two_x_expires_at timestamptz,
  ten_x_expires_at timestamptz,
  hundred_x_expires_at timestamptz,
  gift_available boolean,
  ten_x_gift_available boolean
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select
    coalesce((select u.email_confirmed_at is not null or u.confirmed_at is not null
      from auth.users u where u.id = p_user_id), false),
    b.expires_at,
    b.ten_x_expires_at,
    b.hundred_x_expires_at,
    exists (select 1 from public.roob_rng_luck_gifts g
      where g.user_id = p_user_id and g.claimed_at is null),
    exists (select 1 from public.roob_rng_luck_10x_gifts g
      where g.user_id = p_user_id and g.claimed_at is null)
  from (values (p_user_id)) as requested(user_id)
  left join public.roob_rng_luck_boosts b on b.user_id = requested.user_id;
$$;
revoke all on function public.get_roob_rng_luck_state(uuid) from public, anon, authenticated;
grant execute on function public.get_roob_rng_luck_state(uuid) to service_role;
