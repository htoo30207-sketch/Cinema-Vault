# Cinema Vault JSON Data

This folder is the current data source for the deployed app. The app reads these files as JSON:
- `movies.json`
- `recaps.json`

## Add or update a movie
Add one object to `movies.json`. Every movie needs a unique `id` and `slug`, a title, synopsis, poster URL, release year, genre list, and `recapIds`.

## Add or update recap episodes
Add a collection to `recaps.json` whose `movieId` matches the movie's `id`. Each episode needs a unique `id`, matching `movieId`, title, episode number, and a directly playable `videoUrl` (for example, an MP4 URL hosted by a provider that permits browser playback).

Do not use a normal YouTube watch-page URL as `videoUrl`; the player expects a direct media URL or a supported embed URL handled by a dedicated player integration.

## Configure a separate data repository later
The frontend supports a separate public GitHub data repository through the Vite environment variable `VITE_GITHUB_DATA_BASE_URL`. Set it to the repository's raw data folder, for example:

```env
VITE_GITHUB_DATA_BASE_URL=https://raw.githubusercontent.com/OWNER/REPOSITORY/main/data
```

Until that variable is configured, production reads this repository's `data/` folder. Never put API keys, passwords, or private tokens in these public JSON files.
