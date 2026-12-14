import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Wrap an async route handler so rejections reach the Express error
 * middleware. Express 4 does not catch rejected promises from async
 * handlers; an unwrapped throw would become an unhandled rejection and
 * (on modern Node) crash the whole server process.
 */
export function asyncRoute(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    handler(req, res, next).catch(next);
  };
}
