import { STATUS_CODES } from 'node:http';
import { StorageBusy } from './db/storageLock';
import type { FastifyInstance } from 'fastify';

const trustProxySetting = process.env.TRUST_PROXY;
export const trustProxy = trustProxySetting === 'false' ? false : trustProxySetting === 'true' ? true : trustProxySetting || 'loopback, linklocal, uniquelocal';
const sharePolicy = "default-src 'self'; script-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'self' blob:; frame-src 'self' blob:; connect-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'; font-src 'self' data:; frame-ancestors 'none'";
const appPolicy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'self' blob:; frame-src 'self' blob:; connect-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'; font-src 'self' data:; frame-ancestors 'none'";

export function secureHttp(app: FastifyInstance): void {
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    const path = new URL('http://localhost/' + req.url).pathname;
    reply.header('Content-Security-Policy', /^\/+s(?:\/|$)/.test(path) ? sharePolicy : appPolicy);
  });
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof StorageBusy) return reply.code(409).send({ error: 'storage busy' });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      // A plain object avoids logging a stack trace in Fastify's default error handler.
      const e = err as { code?: string; message: string; headers?: Record<string, string> };
      if (e.headers) reply.headers(e.headers);
      return reply.code(status).send({ statusCode: status, ...(e.code ? { code: e.code } : {}), error: STATUS_CODES[status] ?? 'Error', message: e.message });
    }
    req.log.error({ err }, 'Request failed');
    return reply.code(500).send({ error: 'internal server error' });
  });
}
