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
