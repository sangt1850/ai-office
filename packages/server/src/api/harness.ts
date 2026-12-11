import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  contextFor, readFile, writeFile, listFiles, listChanges, getChange, revertChange, moveFile,
  effectiveSettings, checkCommand, previewRuleChange, validateText, HarnessError,
} from '../core/harness/service.js';
import { assistTurn, threadMessages, clearThread } from '../core/harness/assist.js';
import { classifyKey } from '../core/harness/files.js';
import { exportBundle, parseBundle, previewImport } from '../core/harness/transfer.js';
import { harnessMap } from '../core/harness/map.js';
import { prepareAsk } from '../core/harness/ask.js';
import { compareAccounts } from '../core/harness/accounts.js';
import { terminalService } from '../core/terminal-service.js';

const Target = z.object({
  projectId: z.string().optional(),
  accountId: z.string().optional(),
});

const WriteBody = Target.extend({
  key: z.string().min(1),
  text: z.string().max(2_000_000).nullable(),
  expectedHash: z.string(),
  reason: z.string().min(1).max(500),
  source: z.enum(['manual', 'bootstrap', 'proposal', 'hook-library', 'revert', 'import']).default('manual'),
});

const ModelName = z.string().regex(/^[A-Za-z0-9._-]{1,60}$/);

function fail(reply: FastifyReply, err: unknown) {
  if (err instanceof HarnessError) return reply.code(err.status).send({ error: err.message, ...(err.extra ?? {}) });
  if (err instanceof z.ZodError) return reply.code(400).send({ error: err.issues[0]?.message ?? 'Invalid request' });
  console.error('[harness]', err);
  return reply.code(500).send({ error: (err as Error).message ?? 'Internal error' });
}

function q(req: { query: unknown }) {
  return Target.extend({ key: z.string().optional() }).parse(req.query ?? {});
}

export function registerHarnessRoutes(app: FastifyInstance): void {
  app.get('/api/harness/map', async (req, reply) => {
    try { return await harnessMap(contextFor(q(req))); } catch (e) { return fail(reply, e); }
  });

  // Ask Claude in a new terminal to change the harness (the app does not write; Claude does, with the user approving)
  app.post('/api/harness/ask-terminal', async (req, reply) => {
    try {
      const b = z.object({
        projectId: z.string().min(1),
        request: z.string().min(1).max(20_000),
        keys: z.array(z.string()).max(50).default([]),
        proposalId: z.number().int().positive().nullable().default(null),
        open: z.boolean().default(true),
      }).parse(req.body ?? {});
      const prep = prepareAsk(contextFor({ projectId: b.projectId }), b);
      if (!b.open) return { ...prep, terminal: null };
      const terminal = terminalService.create(b.projectId, { cols: 120, rows: 30, initialPrompt: prep.prompt });
      return { ...prep, terminal };
    } catch (e) { return fail(reply, e); }
  });

  app.get('/api/harness/accounts-compare', async (_req, reply) => {
    try { return compareAccounts(); } catch (e) { return fail(reply, e); }
  });

  app.get('/api/harness/files', async (req, reply) => {
    try { return listFiles(contextFor(q(req))); } catch (e) { return fail(reply, e); }
  });

  app.get('/api/harness/file', async (req, reply) => {
    try {
      const p = q(req);
      if (!p.key) return reply.code(400).send({ error: 'key is required' });
      return readFile(contextFor(p), p.key);
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/harness/validate', async (req, reply) => {
    try {
      const b = Target.extend({ key: z.string(), text: z.string().max(2_000_000) }).parse(req.body ?? {});
      return { issues: validateText(contextFor(b), b.key, b.text) };
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/harness/write', async (req, reply) => {
    try {
      const b = WriteBody.parse(req.body ?? {});
      return reply.code(201).send(writeFile(contextFor(b), b));
    } catch (e) { return fail(reply, e); }
  });

  app.get('/api/harness/changes', async (req, reply) => {
    try { return listChanges(contextFor(q(req))); } catch (e) { return fail(reply, e); }
  });

  app.get('/api/harness/changes/:id', async (req, reply) => {
    try { return getChange(Number((req.params as { id: string }).id)); } catch (e) { return fail(reply, e); }
  });

  app.post('/api/harness/changes/:id/revert', async (req, reply) => {
    try {
      const b = Target.extend({ expectedHash: z.string() }).parse(req.body ?? {});
      return reply.code(201).send(revertChange(contextFor(b), Number((req.params as { id: string }).id), b.expectedHash));
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/harness/move', async (req, reply) => {
    try {
      const b = Target.extend({ key: z.string(), toKey: z.string(), keepSource: z.boolean().default(false), reason: z.string().min(1).max(500) }).parse(req.body ?? {});
      return reply.code(201).send(moveFile(contextFor(b), b.key, b.toKey, b));
    } catch (e) { return fail(reply, e); }
  });

  // Skill transfer: export chosen skills/commands as one JSON bundle, preview importing one
  app.post('/api/harness/export', async (req, reply) => {
    try {
      const b = Target.extend({ keys: z.array(z.string().min(1)).min(1).max(500) }).parse(req.body ?? {});
      return exportBundle(contextFor(b), b.keys);
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/harness/import-preview', async (req, reply) => {
    try {
      const b = Target.extend({ layer: z.enum(['project', 'global']), bundle: z.unknown() }).parse(req.body ?? {});
      const ctx = contextFor(b);
      if (b.layer === 'project' && !ctx.projectId) return reply.code(400).send({ error: '프로젝트를 고르세요' });
      return { items: previewImport(ctx, parseBundle(b.bundle), b.layer) };
    } catch (e) { return fail(reply, e); }
  });

  app.get('/api/harness/effective', async (req, reply) => {
    try { return effectiveSettings(contextFor(q(req))); } catch (e) { return fail(reply, e); }
  });

  app.post('/api/harness/check', async (req, reply) => {
    try {
      const b = Target.extend({ request: z.string().min(1).max(2000) }).parse(req.body ?? {});
      return checkCommand(contextFor(b), b.request);
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/harness/rule-preview', async (req, reply) => {
    try {
      const b = Target.extend({ key: z.string(), action: z.enum(['add', 'remove']), kind: z.enum(['allow', 'ask', 'deny']), rule: z.string().max(1000) }).parse(req.body ?? {});
      return previewRuleChange(contextFor(b), b.key, b);
    } catch (e) { return fail(reply, e); }
  });

  app.get('/api/harness/assist', async (req, reply) => {
    const t = (req.query as { threadKey?: string }).threadKey;
    if (!t) return reply.code(400).send({ error: 'threadKey is required' });
    return threadMessages(t);
  });

  app.delete('/api/harness/assist', async (req, reply) => {
    const t = (req.query as { threadKey?: string }).threadKey;
    if (!t) return reply.code(400).send({ error: 'threadKey is required' });
    clearThread(t);
    return reply.code(204).send();
  });

  app.post('/api/harness/assist', async (req, reply) => {
    try {
      const b = Target.extend({
        threadKey: z.string().min(1).max(300),
        key: z.string(),
        draft: z.string().max(500_000),
        message: z.string().trim().min(1).max(4000),
        model: ModelName.optional(),
        context: z.string().max(20_000).optional(),
        readDirs: z.array(z.string().trim().min(1).max(1000)).max(10).optional(),
      }).parse(req.body ?? {});
      const readDirs: string[] = [];
      for (const d of b.readDirs ?? []) {
        if (!path.isAbsolute(d)) return reply.code(400).send({ error: `절대 경로가 아닙니다: ${d}` });
        if (!fs.statSync(path.resolve(d), { throwIfNoEntry: false })?.isDirectory()) return reply.code(400).send({ error: `폴더가 없습니다: ${d}` });
        // long real path: Claude Code rejects Windows short names (e.g. LEESAN~1) in permission checks
        const abs = fs.realpathSync.native(path.resolve(d));
        if (!readDirs.includes(abs)) readDirs.push(abs);
      }
      const ctx = contextFor(b);
      const kind = classifyKey(b.key)?.kind;
      if (!kind) return reply.code(400).send({ error: 'Not a harness file' });
      const current = readFile(ctx, b.key);
      return await assistTurn({
        threadKey: b.threadKey,
        projectId: ctx.projectId,
        kind,
        fileLabel: b.key,
        current: current.text,
        draft: b.draft,
        message: b.message,
        model: b.model,
        context: b.context,
        readDirs,
      });
    } catch (e) { return fail(reply, e); }
  });
}
