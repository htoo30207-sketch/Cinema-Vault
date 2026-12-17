-- Run this once in the Supabase SQL Editor for the Cinema Vault project.
-- Keep the service-role key private; add it only as a Render environment variable.

create table if not exists public.app_state (
  id integer primary key check (id = 1),
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_state enable row level security;

-- The server uses the Supabase service-role key, which bypasses RLS.
-- Do not add public/anon write policies for this table.

-- Private object-storage buckets for durable media files.
insert into storage.buckets (id, name, public)
values
  ('source-videos', 'source-videos', false),
  ('generated-clips', 'generated-clips', false),
  ('tts-audio', 'tts-audio', false)
on conflict (id) do update set public = false;
