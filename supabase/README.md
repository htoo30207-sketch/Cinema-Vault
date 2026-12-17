# Supabase storage for Cinema Vault

Cinema Vault uses Supabase for durable catalog data and private object storage.

## Provisioned resources

- `public.app_state`: movie and episode catalog JSON, with Row Level Security enabled.
- `source-videos`: private bucket for uploaded source videos.
- `generated-clips`: private bucket for FFmpeg exports and timeline clips.
- `tts-audio`: private bucket for generated Thiha narration audio.

All three buckets are private. The application server must access them using a server-side service-role secret. Never expose that secret to browser code or commit it to GitHub.

## Render environment

The Cinema Vault Render service needs:

- `SUPABASE_URL` = `https://jzmtlzvwpfcgctiexaqp.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY` = the project's service-role secret key from Supabase Dashboard → Project Settings → API Keys (or API settings).

The service-role secret is intentionally not available through the connected Supabase management tools. For security, copy it directly from the Supabase dashboard into the Render service's Environment settings. Do not paste it into ChatGPT, GitHub, source code, or a public issue.

After both variables are saved, deploy the service. The server can then use the database and private storage with privileged server-side access.

## Current application behavior

- When both Supabase variables are configured, movie and episode catalog reads/writes use the `app_state` row.
- If they are not configured, catalog storage falls back to the local JSON file.
- Until durable media-storage integration is enabled in the server, uploaded source videos, generated clips, and TTS files remain on Render's local filesystem and may be lost when the instance restarts or redeploys.
- The health endpoint currently reports catalog and upload storage modes separately.
