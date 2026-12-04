# Factory Electrical Inspection (PWA)

Mobile web app for on-site factory electrical inspection (DIW 2568 form and DLPW form), with photo report, thermal scan (infrared thermography) report and PDF export in TH Sarabun New.

- `site/` is the app itself (static files). Data is stored on each device (IndexedDB) and works offline.
- `netlify/functions/sync.mjs` is the sync API (`/api/sync/*`). It keeps inspections and photos in Netlify Blobs so that every device holding the same sync code shares one set of data.

Deploy: link this repository in Netlify. No build command; publish directory `site` (see netlify.toml). Sync needs this Git-linked deploy: dragging the `site` folder into Netlify publishes the app without the sync API.

`netlify/functions/ai-summary.mjs` (`/api/ai/summary`) drafts the inspection summary with an AI model. It answers only requests that carry a sync code with data behind it. It uses whichever provider has a key in the Netlify environment variables (or injected by Netlify AI Gateway): `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY`. `AI_PROVIDER` (`anthropic`, `openai`, `gemini`) picks which goes first; the others are fallbacks. Models: `ANTHROPIC_MODEL`, `OPENAI_MODEL` (default `gpt-6.2-sol`), `GEMINI_MODEL` (default `gemini-3.6-flash`).
