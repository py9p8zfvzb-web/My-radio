# My Radio background sync (Cloudflare Worker)

This is the first backend foundation for the optional YouTube discovery feature. It does not change the existing player or download audio from YouTube. It discovers video metadata, records new items as Pending, and provides Keep/Dismiss API endpoints. Audio import into Dropbox and the app interface are later steps.

## Planned schedule

The Worker uses the `Europe/Ljubljana` timezone and checks at 09:00, 12:00, 15:00, 19:00 and 23:00 local time. Cloudflare Cron invokes the Worker hourly; the code only contacts YouTube at those five local times. Daylight-saving changes are handled by the timezone conversion.

## Free services

- Cloudflare Workers + one KV namespace (within free-plan limits).
- YouTube Data API v3 (within its daily quota).
- Existing GitHub Pages app and Dropbox account.

## Cloudflare setup

1. Create/sign in to a free account at https://dash.cloudflare.com/.
2. Open **Workers & Pages** and create a Worker named `my-radio-sync`.
3. Replace its starter code with the contents of `backend/worker.js`, then deploy.
4. Open the Worker **Settings → Bindings** and add a KV namespace binding:
   - Variable name: `RADIO_KV`
   - Create a new namespace, for example `MY_RADIO_KV`.
5. Add these Worker variables:
   - `GOOGLE_CLIENT_ID`: OAuth client ID from Google Cloud.
   - `GOOGLE_REDIRECT_URI`: `https://YOUR-WORKER-NAME.YOUR-SUBDOMAIN.workers.dev/auth/google/callback`
   - `YOUTUBE_SOURCE`: initially `playlist`, `likes`, or `both`.
   - `YOUTUBE_PLAYLIST_ID`: playlist ID, required when source is `playlist` or `both`.
6. Add `GOOGLE_CLIENT_SECRET` as a **Secret**, not a plain-text variable.
7. Under **Triggers → Cron Triggers**, add `0 * * * *` (once at the start of every UTC hour). The Worker filters this down to the five Slovenian local times above.
8. Test `https://YOUR-WORKER-NAME.YOUR-SUBDOMAIN.workers.dev/health`. It should return `{"ok":true,"service":"my-radio"}`.

## Google / YouTube setup

1. Open https://console.cloud.google.com/ and create a project for My Radio.
2. Enable **YouTube Data API v3**.
3. Configure the OAuth consent screen. Use **External** if this is a normal personal Google account, and add your Google account as a test user while testing.
4. Create an OAuth client ID of type **Web application**.
5. Add the exact Worker callback URL from the Cloudflare setup as an **Authorised redirect URI**.
6. Copy the client ID into the Cloudflare `GOOGLE_CLIENT_ID` variable and the client secret into the Cloudflare Secret.
7. Visit `https://YOUR-WORKER...workers.dev/auth/google/start` to connect your Google account.

Google may show an unverified-app warning because this is a personal project. Do not proceed if the consent screen or requested permissions look different from the expected YouTube read-only access. Google OAuth apps left in Testing can have refresh tokens expire after seven days; we will need to account for that during setup rather than assume the connection is permanent.

## API currently provided

- `GET /health` — public health check.
- `GET /auth/google/start` — begins Google authorisation.
- `GET /auth/google/callback` — receives the OAuth callback.
- `GET /api/pending` — lists pending discoveries (requires `Authorization: Bearer SESSION_TOKEN`).
- `POST /api/decision/VIDEO_ID` — JSON body `{"decision":"keep"}` or `{"decision":"dismiss"}` (requires the same session token).

After OAuth, the Worker redirects to My Radio with a short-lived session token in the URL fragment. The future app integration must read that fragment, store the token locally, remove it from the visible URL, and send it as a Bearer token. Never put Google client secrets in the GitHub Pages app.

## Important boundaries

- YouTube API access returns video metadata, not an MP3/audio file.
- This Worker does not download, convert, or copy YouTube audio.
- The selected playlist ID and source mode must be configured before scheduled discovery can run.
- The Pending API is ready for the next app-integration step; the existing My Radio interface has not yet been changed.
- Session tokens are stored in browser local storage by the future app integration. They must never be shared. A later improvement should add an explicit disconnect/revoke action.
