import express from "express";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PORT } from "./config.js";
import { apiLimiter, authLimiter, securityHeaders } from "./middleware/security.js";
import { authRouter } from "./routes/auth.js";
import { avatarRouter } from "./routes/avatar.js";
import { configRouter } from "./routes/config.js";
import { imageRouter } from "./routes/image.js";
import { playlistsRouter } from "./routes/playlists.js";
import { proxyRouter } from "./routes/proxy.js";
import { serversRouter } from "./routes/servers.js";
import { streamRouter } from "./routes/stream.js";
import { usersRouter } from "./routes/users.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();
app.disable("x-powered-by");
// The app is always deployed behind a single reverse proxy (zoraxy/nginx).
// Pin the hop count (rather than `true`) so express-rate-limit can trust
// X-Forwarded-For without allowing IP spoofing.
app.set("trust proxy", 1);
app.use(securityHeaders);
app.use(express.json());

// --- API ---
app.use("/api", apiLimiter);
app.use("/api/auth", authLimiter);
app.use("/api/config", configRouter);
app.use("/api/auth", authRouter);
app.use("/api/avatar", avatarRouter);
app.use("/api/servers", serversRouter);
app.use("/api/users", usersRouter);
app.use("/api/playlists", playlistsRouter);
app.use("/api/plex", proxyRouter);
app.use("/api/image", imageRouter);
app.use("/api/stream", streamRouter);

app.get("/api/health", (_req, res) => res.json({ ok: true }));

// --- Static SPA ---
// In the Docker image the built client lives next to the server bundle.
const clientDist = resolve(__dirname, "../../client/dist");
if (existsSync(clientDist)) {
  app.use(express.static(clientDist));
  // SPA fallback: anything that isn't an API route serves index.html.
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.sendFile(resolve(clientDist, "index.html"));
  });
} else {
  console.warn(
    `[server] Client build not found at ${clientDist}. ` +
      "Run `npm run build:client` (or use the Vite dev server in development).",
  );
}

// --- Error handling ---
// Express 4 does not catch rejected promises from async handlers; routes wrap
// themselves with `asyncRoute` so rejections land here. Without this, any Plex
// API failure (network error, 429, 5xx) would crash the whole server process.
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error("[server] Unhandled route error:", err);
    if (res.headersSent) return;
    res.status(502).json({ error: "Upstream Plex request failed. Check server logs." });
  },
);

app.listen(PORT, () => {
  console.log(`[server] Mayhem listening on http://localhost:${PORT}`);
});
