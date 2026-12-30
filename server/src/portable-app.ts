import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

/**
 * Portable single-origin UI. This wrapper is opt-in and does not change
 * the development/WSL API, provider policy, or public network exposure.
 */
export function createPortableApp(api: Express, webRoot: string, port: number): Express {
  if (!isAbsolute(webRoot) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('portable_web_root_or_port_invalid');
  }
  const root = realpathSync(webRoot);
  const index = join(root, 'index.html');
  if (!statSync(index).isFile()) throw new Error('portable_frontend_missing');
  const app = express();
  app.disable('x-powered-by');
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;
  app.use((req: Request, res: Response, next: NextFunction) => {
    const suppliedOrigin = req.get('origin');
    const site = req.get('sec-fetch-site');
    if (req.get('host') !== host || (suppliedOrigin !== undefined && suppliedOrigin !== origin)
      || site === 'cross-site' || site === 'same-site') {
      res.status(403).json({ error: 'portable_origin_denied' }); return;
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && suppliedOrigin !== origin) {
      res.status(403).json({ error: 'portable_origin_required' }); return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });
  const apiPath = (path: string) => path === '/api' || path.startsWith('/api/');
  app.use((req, res, next) => {
    if (apiPath(req.path)) api(req, res, next);
    else next();
  });
  app.use((req, res, next) => {
    if (apiPath(req.path)) res.status(404).json({ error: 'not_found' });
    else next();
  });
  app.use(express.static(root, { dotfiles: 'deny', index: false, redirect: false, fallthrough: true }));
  app.use((req, res) => {
    if ((req.method === 'GET' || req.method === 'HEAD') && req.path === '/') {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(index);
    } else res.status(404).json({ error: 'not_found' });
  });
  return app;
}
