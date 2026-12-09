import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { contextFor, writeFile, HarnessError } from '../core/harness/service.js';
import { exportBundle, previewImport, BUNDLE_FORMAT } from '../core/harness/transfer.js';
import { classifyKey } from '../core/harness/files.js';
import { listStore, storeCtx } from '../core/skill-store.js';

const Source = z.object({ projectId: z.string().optional(), accountId: z.string().optional() });

function fail(reply: FastifyReply, err: unknown) {
  if (err instanceof HarnessError) return reply.code(err.status).send({ error: err.message, ...(err.extra ?? {}) });
  if (err instanceof z.ZodError) return reply.code(400).send({ error: err.issues[0]?.message ?? 'Invalid request' });
  console.error('[skill-store]', err);
  return reply.code(500).send({ error: (err as Error).message ?? 'Internal error' });
}

/**
 * Skill store: `skill-store/` in the AI Office repo. Uploading and deleting are file writes done
 * through the harness write path (diff approved by the user in the UI); receiving reuses
 * /api/harness/import-preview with a bundle read from here.
 */
export function registerSkillStoreRoutes(app: FastifyInstance): void {
  app.get('/api/skill-store', async (_req, reply) => {
    try { return listStore(); } catch (e) { return fail(reply, e); }
  });

  // The store (all items, or the given ids) as a bundle, ready for /api/harness/import-preview
  app.post('/api/skill-store/bundle', async (req, reply) => {
    try {
      const b = z.object({ ids: z.array(z.string()).max(500).optional() }).parse(req.body ?? {});
      const { items } = listStore();
      const picked = b.ids ? items.filter((i) => b.ids!.includes(i.id)) : items;
      if (picked.length === 0) return { format: BUNDLE_FORMAT, version: 1, exportedAt: new Date().toISOString(), items: [], skipped: [] };
      return exportBundle(storeCtx(), picked.map((i) => i.key));
    } catch (e) { return fail(reply, e); }
  });

  // Compare chosen skills/commands of a source (account global or project) with the store
  app.post('/api/skill-store/upload-preview', async (req, reply) => {
    try {
      const b = Source.extend({ keys: z.array(z.string().min(1)).min(1).max(500) }).parse(req.body ?? {});
      const bundle = exportBundle(contextFor(b), b.keys);
      return { items: previewImport(storeCtx(), bundle, 'global'), skipped: bundle.skipped };
    } catch (e) { return fail(reply, e); }
  });

  // One file write (upload or delete with text: null). Same rules as /api/harness/write.
  app.post('/api/skill-store/write', async (req, reply) => {
    try {
      const b = z.object({
        key: z.string().min(1),
        text: z.string().max(2_000_000).nullable(),
        expectedHash: z.string(),
        reason: z.string().min(1).max(500),
      }).parse(req.body ?? {});
      // Only skill and command files belong in the store (not CLAUDE.md, settings, or project keys)
      const c = classifyKey(b.key);
      if (!c || c.layer !== 'global' || (c.kind !== 'skill' && c.kind !== 'skill-file' && c.kind !== 'command')) {
        return reply.code(400).send({ error: '보관함에는 스킬과 명령 파일만 쓸 수 있습니다' });
      }
      return reply.code(201).send(writeFile(storeCtx(), { ...b, source: 'store' }));
    } catch (e) { return fail(reply, e); }
  });
}
