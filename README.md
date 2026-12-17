# Cinema Vault

A mobile-first Movie Recap App built with React, TypeScript, Vite, and Tailwind CSS.

## Features
- Mobile-first movie recap library
- Movie detail pages with recap episode lists
- HTML5 recap video player
- Search and genre filters
- Favorites stored locally in the browser
- GitHub Raw JSON data source with local JSON fallback
- Docker and Docker Compose deployment

## Deployment
The production Render service tracks the `main` branch. Pushes to `main` should trigger an automatic deployment.

## Data source
Development data lives in `data/movies.json` and `data/recaps.json`.
To use a separate public GitHub JSON repository, copy `.env.example` to `.env` and set:

```env
VITE_GITHUB_DATA_BASE_URL=https://raw.githubusercontent.com/OWNER/REPOSITORY/BRANCH/data
```

The repository must expose `movies.json` and `recaps.json` at that path. This variable is public client-side configuration; never put private tokens or secrets in it.

Movie entries require `id`, `slug`, `title`, `synopsis`, `posterUrl`, `releaseYear`, `genres`, and `recapIds`. Recap entries are grouped by `movieId` and contain an `episodes` array. Each episode can provide a public `videoUrl`.

## Local development
```bash
npm install
npm run dev
```

## Production build
```bash
npm run build
```

## Docker
```bash
docker compose up --build
```

For video playback, add a direct, publicly accessible MP4/HLS-compatible URL to each episode's `videoUrl`. The sample records intentionally use empty video URLs until real recap links are supplied.
