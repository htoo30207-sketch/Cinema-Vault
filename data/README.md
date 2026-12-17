# Cinema Vault JSON Data

This folder is the current data source for the deployed app. The app reads:
- `movies.json`
- `recaps.json`

## Add or update a movie

Add one object to `movies.json`. Every movie needs a unique `id` and `slug`, a title, synopsis, poster URL, release year, genre list, and `recapIds`.

Only add movie metadata that has been checked against a reliable source. Do not use sample titles, guessed ratings, or invented release years as real catalogue entries.

## Add or update recap episodes

Add a collection to `recaps.json` whose `movieId` matches the movie's `id`. Each episode needs a unique `id`, matching `movieId`, title, episode number, and a `videoUrl`.

The recap player supports:
- Direct MP4, WebM, MOV, M4V, or HLS M3U8 media URLs (browser/provider CORS and codec support still apply).
- YouTube video page URLs, short links, Shorts, Live, and embed URLs.
- Bilibili BV video page URLs.

YouTube and Bilibili playback uses the provider's embedded player. Resume-position saving is supported for direct media files; embedded providers control their own playback state.

A normal page URL from an unsupported provider is not a direct media URL. Do not paste a random webpage URL into `videoUrl`; use a supported provider link or a direct media URL that permits embedding/playback. Keep `videoUrl` empty until a verified source is available rather than inventing a link.

## Configure a separate data repository later

The frontend supports a separate public GitHub data repository through the Vite environment variable `VITE_GITHUB_DATA_BASE_URL`. Set it to the repository's raw data folder, for example:

```env
VITE_GITHUB_DATA_BASE_URL=https://raw.githubusercontent.com/OWNER/REPOSITORY/main/data
```

Until that variable is configured, production reads this repository's `data/` folder. Never put API keys, passwords, or private tokens in these public JSON files.
