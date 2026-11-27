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
import type { Account, AccountAuthType } from '@ai-office/shared';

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
    const body = req.body as {
      name: string;
      provider?: string;
      authType: AccountAuthType;
      apiKey?: string;
      configDir?: string;
    } | undefined;
    if (!body?.name || !body?.authType) {
      return reply.code(400).send({ error: 'name and authType are required' });
    }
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
    const body = req.body as { configDir: string; name: string } | undefined;
    if (!body?.configDir || !body?.name) {
      return reply.code(400).send({ error: 'configDir and name are required' });
    }
    const account = importLogin(body.configDir, body.name);
    return reply.code(201).send(toClientAccount(account));
  });

  // POST /api/accounts/login — start a login PTY session
  app.post('/api/accounts/login', async (req, reply) => {
    const body = req.body as { name: string; cols?: number; rows?: number } | undefined;
    if (!body?.name) {
      return reply.code(400).send({ error: 'name is required' });
    }
    const result = startLoginPty(body.name, {
      cols: body.cols ?? 80,
      rows: body.rows ?? 24,
    });
    return reply.code(201).send(result);
  });

  // POST /api/accounts/login/:ptyId/input — write to login PTY
  app.post('/api/accounts/login/:ptyId/input', async (req, reply) => {
    const { ptyId } = req.params as { ptyId: string };
    const body = req.body as { data: string } | undefined;
    if (!body?.data) return reply.code(400).send({ error: 'data required' });
    writeLoginPty(ptyId, body.data);
    return reply.code(200).send({ ok: true });
  });

  // POST /api/accounts/login/:ptyId/resize — resize login PTY
  app.post('/api/accounts/login/:ptyId/resize', async (req, reply) => {
    const { ptyId } = req.params as { ptyId: string };
    const body = req.body as { cols: number; rows: number } | undefined;
    if (!body) return reply.code(400).send({ error: 'cols and rows required' });
    resizeLoginPty(ptyId, body.cols, body.rows);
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
    const body = req.body as {
      name?: string;
      authType?: AccountAuthType;
      apiKey?: string;
      configDir?: string | null;
      isDefault?: boolean;
    } | undefined;
    if (!body) return reply.code(400).send({ error: 'body required' });

    const updated = updateAccount(id, body);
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
