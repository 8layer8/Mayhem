import type { Request, Response } from "express";
import { Router } from "express";
import { fetch } from "undici";
import { asyncRoute } from "../middleware/asyncRoute.js";
import { getSession } from "../session.js";
import { abortOnClose, isDisconnect } from "./streamUtils.js";

export const avatarRouter = Router();

/**
 * Only proxy avatar images hosted by Plex itself. The CSP blocks direct
 * <img> loads from plex.tv, so account/Home-user avatars are routed through
 * this same-origin endpoint instead. Restricting the host (and scheme) keeps
 * it from becoming an open proxy.
 */
function isAllowedAvatarUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.protocol === "https:" &&
      (url.hostname === "plex.tv" || url.hostname.endsWith(".plex.tv"))
    );
  } catch {
    return false;
  }
}

/**
 * Proxy a plex.tv avatar image so the SPA can render it same-origin.
 * Call as /api/avatar?url=<encoded plex.tv image URL>.
 */
avatarRouter.get(
  "/",
  asyncRoute(async (req: Request, res: Response) => {
    const session = await getSession(req, res);
    if (!session.plexToken && !session.homeToken) {
      return res.status(401).json({ error: "Not authenticated" });
    }

    const url = String(req.query.url ?? "");
    if (!isAllowedAvatarUrl(url)) {
      return res.status(400).json({ error: "url must be a plex.tv image URL" });
    }

    try {
      const upstream = await fetch(url, {
        signal: abortOnClose(req, res),
        headers: { accept: "image/*" },
      });
      if (!upstream.ok || !upstream.body) {
        return res.status(upstream.status || 502).end();
      }

      // Avatars are small (~100 KB); buffer and sniff the real image type.
      // plex.tv serves some avatars as application/octet-stream, which older
      // TV WebViews refuse to render.
      const buf = Buffer.from(await upstream.arrayBuffer());
      let contentType = upstream.headers.get("content-type") ?? "image/jpeg";
      if (!contentType.startsWith("image/")) {
        contentType = sniffImageType(buf) ?? "image/jpeg";
      }
      res.setHeader("content-type", contentType);
      res.setHeader("cache-control", "public, max-age=86400");
      res.send(buf);
    } catch (err) {
      if (isDisconnect(err)) return; // client went away mid-request
      console.error("[avatar] upstream error", err);
      if (!res.headersSent) res.status(502).end();
    }
  }),
);

/** Detect common image formats from magic bytes; null if unrecognized. */
function sniffImageType(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (buf.subarray(0, 6).toString("latin1") === "GIF89a" || buf.subarray(0, 6).toString("latin1") === "GIF87a") {
    return "image/gif";
  }
  if (
    buf.subarray(0, 4).toString("latin1") === "RIFF" &&
    buf.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}
