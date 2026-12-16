# Cinema Vault

A mobile-first movie recap browsing app built with React, TypeScript, Vite, Tailwind CSS, React Router and Lucide icons.

## Run locally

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

Open http://localhost:3000. Stop with `docker compose down`.

## Included

- Home page with featured, trending and latest recap sections
- Movie detail pages
- Search by title and genre
- Watch page placeholder
- Guest profile page
- Responsive mobile-first layout and fixed bottom navigation
- Docker multi-stage build with Nginx SPA fallback

## Demo catalogue

Sample metadata is currently stored in `src/data/movies.ts` for Inception, Interstellar, The Dark Knight and Avatar. Replace or extend this file with your movie catalogue. Watch pages require direct video URLs before playback can be enabled.

## Status

Initial application source has been committed to the `main` branch. A production build has not yet been run in a build environment. The separate JSON data repository and hosting deployment are not configured yet.
