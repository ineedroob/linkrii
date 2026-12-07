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
  workink_link_id bigint not null,
  updated_at timestamptz not null default now()
);
alter table public.roob_rng_luck_boosts enable row level security;
revoke all on table public.roob_rng_luck_boosts from anon, authenticated;
grant select, insert, update on table public.roob_rng_luck_boosts to service_role;
comment on table public.roob_rng_luck_boosts is 'Account-bound temporary 2x luck boosts redeemed through a verified Work.ink checkpoint.';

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
