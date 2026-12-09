import fs from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { CONTENT_TYPES, DocError, listDocs, resolveDoc } from '../core/docs.js';

function fail(reply: FastifyReply, e: unknown) {
  if (e instanceof DocError) return reply.code(e.status).send({ error: e.message });
  return reply.code(500).send({ error: (e as Error).message });
}

const Params = z.object({ id: z.string().min(1) });
const RawQuery = z.object({ path: z.string().min(1).max(1000) });

/** Project document viewer (read-only). */
export function registerDocRoutes(app: FastifyInstance): void {
  app.get('/api/projects/:id/docs', async (request, reply) => {
    const p = Params.safeParse(request.params);
    if (!p.success) return reply.code(400).send({ error: 'Bad project id' });
    try { return listDocs(p.data.id); } catch (e) { return fail(reply, e); }
  });

  app.get('/api/projects/:id/docs/raw', async (request, reply) => {
    const p = Params.safeParse(request.params);
    const q = RawQuery.safeParse(request.query);
    if (!p.success || !q.success) return reply.code(400).send({ error: 'Bad request' });
    try {
      const doc = resolveDoc(p.data.id, q.data.path);
      reply.header('content-type', CONTENT_TYPES[doc.ext] ?? 'application/octet-stream');
      reply.header('content-length', String(doc.size));
      reply.header('cache-control', 'no-cache');
      reply.header('x-content-type-options', 'nosniff');
      // SVG opened directly must not run scripts; PDF needs the browser viewer, so no sandbox there.
      if (doc.ext === '.svg') reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
      return reply.send(fs.createReadStream(doc.abs));
    } catch (e) { return fail(reply, e); }
  });
}
