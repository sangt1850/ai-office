import type { FastifyInstance } from 'fastify';
import {
  listAccounts,
  createAccount,
  updateAccount,
  deleteAccount,
  maskApiKey,
  detectLogins,
  importLogin,
  startLoginPty,
  writeLoginPty,
  resizeLoginPty,
  cancelLoginPty,
} from '../core/account-service.js';
import { z } from 'zod';
import { AccountAuthType, type Account } from '@ai-office/shared';

const PtySize = z.number().int().min(2).max(1000);

const CreateAccountBody = z.object({
  name: z.string().trim().min(1).max(100),
  provider: z.string().min(1).max(50).optional(),
  authType: AccountAuthType,
  apiKey: z.string().max(500).optional(),
  configDir: z.string().min(1).max(1000).optional(),
});

const ImportLoginBody = z.object({
  configDir: z.string().min(1).max(1000),
  name: z.string().trim().min(1).max(100),
});

const StartLoginBody = z.object({
  name: z.string().trim().min(1).max(100),
  cols: PtySize.optional(),
  rows: PtySize.optional(),
});

const LoginInputBody = z.object({ data: z.string().min(1).max(64 * 1024) });
const LoginResizeBody = z.object({ cols: PtySize, rows: PtySize });

const PatchAccountBody = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  authType: AccountAuthType.optional(),
  apiKey: z.string().max(500).optional(),
  configDir: z.string().min(1).max(1000).nullable().optional(),
  isDefault: z.boolean().optional(),
});

/** Mask apiKey before sending to client */
function toClientAccount(a: Account): Account {
  return { ...a, apiKey: a.authType === 'api_key' ? maskApiKey(a.apiKey) : '' };
}

export function registerAccountRoutes(app: FastifyInstance): void {
  // GET /api/accounts
  app.get('/api/accounts', async (_req, reply) => {
    const accounts = listAccounts().map(toClientAccount);
    return reply.send(accounts);
  });

  // POST /api/accounts
  app.post('/api/accounts', async (req, reply) => {
    const parsed = CreateAccountBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'name and authType (api_key | login) are required' });
    }
    const body = parsed.data;
    if (body.authType === 'api_key' && !body.apiKey) {
      return reply.code(400).send({ error: 'apiKey is required for api_key auth type' });
    }
    const account = createAccount(body);
    return reply.code(201).send(toClientAccount(account));
  });

  // GET /api/accounts/detect — detect existing Claude logins
  app.get('/api/accounts/detect', async (_req, reply) => {
    const logins = detectLogins();
    return reply.send(logins);
  });

  // POST /api/accounts/import — import a detected login
  app.post('/api/accounts/import', async (req, reply) => {
    const parsed = ImportLoginBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'configDir and name are required' });
    }
    const body = parsed.data;
    const account = importLogin(body.configDir, body.name);
    return reply.code(201).send(toClientAccount(account));
  });

  // POST /api/accounts/login — start a login PTY session
  app.post('/api/accounts/login', async (req, reply) => {
    const parsed = StartLoginBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'name is required (cols/rows: integers 2-1000)' });
    }
    const body = parsed.data;
    const result = startLoginPty(body.name, {
      cols: body.cols ?? 80,
      rows: body.rows ?? 24,
    });
    return reply.code(201).send(result);
  });

  // POST /api/accounts/login/:ptyId/input — write to login PTY
  app.post('/api/accounts/login/:ptyId/input', async (req, reply) => {
    const { ptyId } = req.params as { ptyId: string };
    const parsed = LoginInputBody.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'data required' });
    writeLoginPty(ptyId, parsed.data.data);
    return reply.code(200).send({ ok: true });
  });

  // POST /api/accounts/login/:ptyId/resize — resize login PTY
  app.post('/api/accounts/login/:ptyId/resize', async (req, reply) => {
    const { ptyId } = req.params as { ptyId: string };
    const parsed = LoginResizeBody.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'cols and rows must be integers 2-1000' });
    resizeLoginPty(ptyId, parsed.data.cols, parsed.data.rows);
    return reply.code(200).send({ ok: true });
  });

  // DELETE /api/accounts/login/:ptyId — cancel login PTY
  app.delete('/api/accounts/login/:ptyId', async (req, reply) => {
    const { ptyId } = req.params as { ptyId: string };
    cancelLoginPty(ptyId);
    return reply.code(204).send();
  });

  // PATCH /api/accounts/:id
  app.patch('/api/accounts/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = PatchAccountBody.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid account patch' });

    const updated = updateAccount(id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Account not found' });
    return reply.send(toClientAccount(updated));
  });

  // DELETE /api/accounts/:id
  app.delete('/api/accounts/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const ok = deleteAccount(id);
    if (!ok) return reply.code(404).send({ error: 'Account not found' });
    return reply.code(204).send();
  });
}
