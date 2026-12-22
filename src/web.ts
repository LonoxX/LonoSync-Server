import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

const IMMUTABLE = 'public, max-age=31536000, immutable';

// Serves the built web app on the same origin as the API. Without a build the server runs API-only.
export async function serveWeb(app: FastifyInstance, dir: string): Promise<boolean> {
  const root = resolve(dir);
  if (!existsSync(resolve(root, 'index.html'))) return false;
  await app.register(fastifyStatic, {
    root,
    cacheControl: false,
    setHeaders: (res, path) => res.header('Cache-Control', path.startsWith(resolve(root, 'assets') + '/') ? IMMUTABLE : 'no-cache'),
  });
  app.setNotFoundHandler((req, reply) => {
    const path = new URL('http://localhost/' + req.url).pathname.replace(/^\/+/, '/');
    const page = (req.method === 'GET' || req.method === 'HEAD') && !/^\/(?:api|ws|assets)(?:\/|$)/.test(path);
    if (page) return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    return reply.code(404).send({ statusCode: 404, error: 'Not Found', message: `Route ${req.method}:${path} not found` });
  });
  return true;
}
