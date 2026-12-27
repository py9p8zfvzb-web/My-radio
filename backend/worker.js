const APP_ORIGIN = "https://py9p8zfvzb-web.github.io";
const APP_URL = "https://py9p8zfvzb-web.github.io/My-radio/";
const TZ = "Europe/Ljubljana";
const CHECK_HOURS = new Set([9, 12, 15, 19, 23]);
const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const YOUTUBE_API = "https://www.googleapis.com/youtube/v3";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }), request);

    try {
      if (url.pathname === "/health") return cors(json({ ok: true, service: "my-radio" }), request);

      if (url.pathname === "/auth/google/start") {
        const state = randomToken();
        await env.RADIO_KV.put("oauth_state:" + state, "1", { expirationTtl: 600 });
        const redirect = new URL(GOOGLE_AUTH);
        redirect.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
        redirect.searchParams.set("redirect_uri", env.GOOGLE_REDIRECT_URI);
        redirect.searchParams.set("response_type", "code");
        redirect.searchParams.set("scope", "https://www.googleapis.com/auth/youtube.readonly");
        redirect.searchParams.set("access_type", "offline");
        redirect.searchParams.set("prompt", "consent");
        redirect.searchParams.set("state", state);
        return Response.redirect(redirect.toString(), 302);
      }

      if (url.pathname === "/auth/google/callback") {
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        if (!code || !state || !(await env.RADIO_KV.get("oauth_state:" + state))) {
          return new Response("Invalid or expired authorisation state.", { status: 400 });
        }
        await env.RADIO_KV.delete("oauth_state:" + state);
        const tokenResponse = await fetch(GOOGLE_TOKEN, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: env.GOOGLE_REDIRECT_URI,
            grant_type: "authorization_code"
          })
        });
        const tokens = await tokenResponse.json();
        if (!tokenResponse.ok || !tokens.refresh_token) {
          return new Response("Google authorisation failed. Please retry and approve access.", { status: 400 });
        }
        await env.RADIO_KV.put("google_refresh_token", tokens.refresh_token);
        const session = randomToken();
        await env.RADIO_KV.put("session:" + session, "1", { expirationTtl: 60 * 60 * 24 * 30 });
        return new Response(null, {
          status: 302,
          headers: {
            location: APP_URL + "?youtube=connected",
            "set-cookie": "mr_session=" + session + "; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=2592000"
          }
        });
      }

      if (url.pathname.startsWith("/api/")) {
        const session = getCookie(request, "mr_session");
        if (!session || !(await env.RADIO_KV.get("session:" + session))) {
          return cors(json({ error: "Please connect YouTube first." }, 401), request);
        }
        if (url.pathname === "/api/pending" && request.method === "GET") {
          const listed = await env.RADIO_KV.list({ prefix: "pending:" });
          const items = [];
          for (const key of listed.keys) {
            const item = await env.RADIO_KV.get(key.name, "json");
            if (item && item.status === "pending") items.push(item);
          }
          items.sort((a, b) => b.discoveredAt - a.discoveredAt);
          return cors(json({ items }), request);
        }
        if (url.pathname.startsWith("/api/decision/") && request.method === "POST") {
          const id = decodeURIComponent(url.pathname.slice("/api/decision/".length));
          const key = "pending:" + id;
          const item = await env.RADIO_KV.get(key, "json");
          if (!item) return cors(json({ error: "Track not found." }, 404), request);
          const body = await request.json();
          if (!["keep", "dismiss"].includes(body.decision)) return cors(json({ error: "Invalid decision." }, 400), request);
          item.status = body.decision === "keep" ? "kept" : "dismissed";
          item.decidedAt = Date.now();
          await env.RADIO_KV.put(key, JSON.stringify(item));
          return cors(json({ ok: true, item }), request);
        }
        return cors(json({ error: "Not found." }, 404), request);
      }

      return cors(json({ error: "Not found." }, 404), request);
    } catch (error) {
      return cors(json({ error: "Service error", detail: String(error.message || error) }, 500), request);
    }
  },

  async scheduled(controller, env, ctx) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date(controller.scheduledTime));
    const hour = Number(parts.find(p => p.type === "hour").value);
    const minute = Number(parts.find(p => p.type === "minute").value);
    if (minute !== 0 || !CHECK_HOURS.has(hour)) return;
    ctx.waitUntil(checkYouTube(env));
  }
};

async function checkYouTube(env) {
  const refreshToken = await env.RADIO_KV.get("google_refresh_token");
  if (!refreshToken) return;
  const tokenRes = await fetch(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    })
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) throw new Error("Could not refresh YouTube access.");
  const accessToken = tokenData.access_token;
  const source = (env.YOUTUBE_SOURCE || "playlist").toLowerCase();
  if (source === "likes" || source === "both") await collectLikedVideos(env, accessToken);
  if (source === "playlist" || source === "both") {
    if (!env.YOUTUBE_PLAYLIST_ID) throw new Error("Set YOUTUBE_PLAYLIST_ID before enabling playlist checks.");
    await collectPlaylist(env, accessToken, env.YOUTUBE_PLAYLIST_ID);
  }
  await env.RADIO_KV.put("last_check", JSON.stringify({ at: Date.now(), timezone: TZ }));
}

async function collectLikedVideos(env, accessToken) {
  let pageToken = "";
  for (let page = 0; page < 2; page++) {
    const url = new URL(YOUTUBE_API + "/videos");
    url.search = new URLSearchParams({ part: "snippet", myRating: "like", maxResults: "50", ...(pageToken ? { pageToken } : {}) });
    const data = await youtubeGet(url, accessToken);
    await saveVideos(env, data.items || [], "Liked Videos");
    pageToken = data.nextPageToken || "";
    if (!pageToken) break;
  }
}

async function collectPlaylist(env, accessToken, playlistId) {
  let pageToken = "";
  for (let page = 0; page < 2; page++) {
    const url = new URL(YOUTUBE_API + "/playlistItems");
    url.search = new URLSearchParams({ part: "snippet,contentDetails", playlistId, maxResults: "50", ...(pageToken ? { pageToken } : {}) });
    const data = await youtubeGet(url, accessToken);
    await saveVideos(env, data.items || [], "YouTube Playlist");
    pageToken = data.nextPageToken || "";
    if (!pageToken) break;
  }
}

async function youtubeGet(url, accessToken) {
  const response = await fetch(url, { headers: { authorization: "Bearer " + accessToken } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "YouTube API request failed.");
  return data;
}

async function saveVideos(env, rows, source) {
  for (const row of rows) {
    const snippet = row.snippet || {};
    const id = row.id?.videoId || row.contentDetails?.videoId || row.id;
    if (!id || typeof id !== "string") continue;
    const key = "pending:" + id;
    const existing = await env.RADIO_KV.get(key, "json");
    if (existing) continue;
    const item = {
      id,
      title: snippet.title || "Untitled video",
      channel: snippet.videoOwnerChannelTitle || snippet.channelTitle || "",
      thumbnail: snippet.thumbnails?.medium?.url || snippet.thumbnails?.default?.url || "",
      videoUrl: "https://www.youtube.com/watch?v=" + id,
      source,
      discoveredAt: Date.now(),
      status: "pending"
    };
    await env.RADIO_KV.put(key, JSON.stringify(item));
  }
}

function getCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  const match = header.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return match ? match.slice(name.length + 1) : "";
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}
function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}
function cors(response, request) {
  const origin = request.headers.get("origin");
  if (origin === APP_ORIGIN) {
    response.headers.set("access-control-allow-origin", APP_ORIGIN);
    response.headers.set("access-control-allow-credentials", "true");
    response.headers.set("access-control-allow-methods", "GET,POST,OPTIONS");
    response.headers.set("access-control-allow-headers", "Content-Type");
    response.headers.append("vary", "Origin");
  }
  return response;
}
