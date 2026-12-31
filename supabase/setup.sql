-- ============================================================
--  Fort–Pettah Road Inventory web map — Supabase setup
--  Paste all of this into Supabase → SQL Editor → New query → Run.
--  Safe to run more than once.
-- ============================================================

-- Layers: one row per map layer and its settings
create table if not exists public.layers (
  id           text primary key,
  name         text not null,
  geom         text not null default 'point',      -- point | line | polygon
  color        text default '#e63946',
  size         real default 6,
  visible      boolean default true,
  sort         integer default 0,
  label_field  text,
  photo_fields jsonb default '[]'::jsonb,          -- fields that hold photo file names
  sketches     boolean default false,              -- allow sketch attachments (junctions)
  fields       jsonb default '[]'::jsonb,          -- [{ "name": "...", "alias": "heading shown" }]
  updated_at   timestamptz default now()
);

-- Features: one row per point / line / area
create table if not exists public.features (
  id         text primary key,
  layer_id   text not null references public.layers(id) on delete cascade,
  geometry   jsonb not null,                       -- GeoJSON geometry
  props      jsonb default '{}'::jsonb,            -- attribute values
  photos     jsonb default '[]'::jsonb,            -- uploaded or linked photos
  sketches   jsonb default '[]'::jsonb,            -- junction sketches (images / PDF)
  deleted    boolean default false,                -- deleted features can be restored
  updated_at timestamptz default now()
);
create index if not exists features_layer_idx on public.features(layer_id);

-- Settings: shared photo index and other small values
create table if not exists public.settings (
  key   text primary key,
  value jsonb
);

-- Anyone with the link can view and edit (as chosen). Row Level Security stays
-- on, with open policies, so you can tighten them later without changing the app.
alter table public.layers   enable row level security;
alter table public.features enable row level security;
alter table public.settings enable row level security;

drop policy if exists "open access" on public.layers;
drop policy if exists "open access" on public.features;
drop policy if exists "open access" on public.settings;
create policy "open access" on public.layers   for all to anon, authenticated using (true) with check (true);
create policy "open access" on public.features for all to anon, authenticated using (true) with check (true);
create policy "open access" on public.settings for all to anon, authenticated using (true) with check (true);

-- Live updates: everyone's map refreshes when someone else edits
do $$
begin
  begin alter publication supabase_realtime add table public.layers;   exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.features; exception when duplicate_object then null; end;
end $$;

-- Storage bucket for uploaded photos and junction sketches (public read)
insert into storage.buckets (id, name, public, file_size_limit)
values ('uploads', 'uploads', true, 52428800)
on conflict (id) do update set public = true;

drop policy if exists "uploads read"   on storage.objects;
drop policy if exists "uploads insert" on storage.objects;
drop policy if exists "uploads update" on storage.objects;
drop policy if exists "uploads delete" on storage.objects;
create policy "uploads read"   on storage.objects for select to anon, authenticated using (bucket_id = 'uploads');
create policy "uploads insert" on storage.objects for insert to anon, authenticated with check (bucket_id = 'uploads');
create policy "uploads update" on storage.objects for update to anon, authenticated using (bucket_id = 'uploads');
create policy "uploads delete" on storage.objects for delete to anon, authenticated using (bucket_id = 'uploads');
