# Supabase catalog storage for Cinema Vault

The app can store its movie and recap catalog in Supabase instead of Render's temporary filesystem.

## One-time setup

1. Create a Supabase project on the free plan.
2. Open **SQL Editor** and run the SQL in [supabase/schema.sql](./schema.sql).
3. In Supabase **Project Settings → API**, copy the Project URL and the **service_role** secret key.
4. In Render → Cinema Vault → Environment, add:
   - `SUPABASE_URL` = your Supabase Project URL
   - `SUPABASE_SERVICE_ROLE_KEY` = your service_role secret key
5. Save the variables and deploy.

The service-role key must remain server-side. Never put it in frontend code or commit it to GitHub.

## What this changes

- Movie and episode catalog reads/writes use the Supabase `app_state` row when both environment variables are configured.
- If Supabase is not configured, the app keeps its existing local JSON behavior and the health endpoint reports `temporary-local`.
- The health endpoint reports `catalogStorage: "supabase"` after configuration.
- Uploaded video files, generated clips, and TTS audio are still stored on the Render filesystem. This change does **not** make video binaries durable; object storage is a separate next step.
