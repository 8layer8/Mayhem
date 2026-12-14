import helmet from "helmet";
import { rateLimit } from "express-rate-limit";

/**
 * Security headers. The CSP is intentionally strict: the SPA is fully
 * self-hosted (no CDNs, no inline scripts), all media/artwork is proxied
 * through this origin, and the Android TV client is a same-origin WebView.
 */
export const securityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      mediaSrc: ["'self'", "blob:"],
      connectSrc: ["'self'"],
      workerSrc: ["'self'", "blob:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      // Disable helmet's default: plain-HTTP LAN deployments are supported,
      // and upgrade-insecure-requests would break subresource loading there.
      upgradeInsecureRequests: null,
    },
  },
  // The TV app's WebView and range-request media elements can choke on COEP;
  // everything is same-origin so COOP/CORP defaults are enough.
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "same-origin" },
});

/** General limiter for all API routes. Generous enough for library browsing
 * and media streaming, while capping abuse. Keyed by client IP. */
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many requests, please slow down." },
});

/** Stricter limiter for auth endpoints. The login screen polls PIN status
 * every 2 seconds (~30/min), so 120/min leaves headroom while blocking
 * brute-force attempts. */
export const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many auth attempts, please wait a moment." },
});
