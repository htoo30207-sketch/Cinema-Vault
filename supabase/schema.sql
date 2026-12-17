-- Run this once in the Supabase SQL Editor for the Cinema Vault project.
-- Keep the service-role key private; add it only as a Render environment variable.

create table if not exists public.app_state (
  id integer primary key check (id = 1),
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_state enable row level security;

create table if not exists public.video_assets (
  id uuid primary key,
  original_filename text not null,
  stored_name text not null unique,
  object_path text not null unique,
  duration double precision not null check (duration > 0),
  size bigint not null check (size >= 0),
  format text not null default '',
  uploaded_at bigint not null,
  created_at timestamptz not null default now()
);
alter table public.video_assets enable row level security;


-- The server uses the Supabase service-role key, which bypasses RLS.
-- Do not add public/anon write policies for this table.

-- Private object-storage buckets for durable media files.
insert into storage.buckets (id, name, public)
values
  ('source-videos', 'source-videos', false),
  ('generated-clips', 'generated-clips', false),
  ('tts-audio', 'tts-audio', false)
on conflict (id) do update set public = false;


create table if not exists public.media_assets (
  id uuid primary key,
  bucket text not null check (bucket in ('generated-clips', 'tts-audio')),
  object_path text not null,
  filename text not null,
  content_type text not null default 'application/octet-stream',
  size bigint not null check (size >= 0),
  created_at timestamptz not null default now(),
  unique (bucket, object_path)
);
alter table public.media_assets enable row level security;


-- Persist resumable OCR/ASR extraction jobs. The paused state is required for
-- transient provider errors (429/5xx) and safe recovery after a server restart.
create table if not exists public.processing_jobs (
  id uuid primary key,
  payload jsonb not null,
  status text not null check (status in ('processing', 'paused', 'completed', 'failed')),
  updated_at timestamptz not null default now()
);
alter table public.processing_jobs enable row level security;

-- Upgrade existing installations that created this table before resumable jobs.
alter table public.processing_jobs drop constraint if exists processing_jobs_status_check;
alter table public.processing_jobs add constraint processing_jobs_status_check
  check (status in ('processing', 'paused', 'completed', 'failed'));
