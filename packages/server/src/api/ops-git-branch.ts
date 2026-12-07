import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import * as br from '../core/ops/git-branch.js';
import * as acc from '../core/ops/git-account.js';
import { discover as discoverLogins } from '../core/ops/git-discover.js';
import { allStatus } from '../core/ops/git-status.js';

function fail(reply: FastifyReply, e: unknown) {
  const x = e as Error & { status?: number; code?: string };
  return reply.code(x.status ?? 500).send({ error: x.message, ...(typeof x.code === 'string' ? { code: x.code } : {}) });
}

const P = z.object({ path: z.string().min(1) });
const Name = z.string().min(1).max(200);
const bad = (reply: FastifyReply, e: z.ZodError) => reply.code(400).send({ error: e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ') });

const AccountBody = z.object({
  label: z.string().max(100), host: z.string().max(200).default(''), username: z.string().max(200).default(''),
  name: z.string().max(200), email: z.string().max(200), sshKey: z.string().max(500).default(''),
  token: z.string().max(2000).optional(),
});

/** Branch popup, push/pull dialogs, remotes, repository creation and Git accounts (user-pressed). */
export function registerGitBranchRoutes(app: FastifyInstance): void {
  app.get('/api/ops/git/branches', async (request, reply) => {
    const q = P.safeParse(request.query);
    if (!q.success) return bad(reply, q.error);
    try { return await br.branches(q.data.path); } catch (e) { return fail(reply, e); }
  });

  const post = <S extends z.ZodTypeAny>(url: string, schema: S, run: (b: z.infer<S>) => Promise<unknown>) =>
    app.post(url, async (request, reply) => {
      const b = schema.safeParse(request.body);
      if (!b.success) return bad(reply, b.error);
      try { return await run(b.data); } catch (e) { return fail(reply, e); }
    });

  post('/api/ops/git/checkout', P.extend({ name: Name, remote: z.boolean().default(false) }), (b) => br.checkout(b.path, b));
  post('/api/ops/git/branch/create', P.extend({ name: Name, from: Name.optional(), checkout: z.boolean().default(true) }), (b) => br.createBranch(b.path, b));
  post('/api/ops/git/branch/rename', P.extend({ name: Name, newName: Name }), (b) => br.renameBranch(b.path, b));
  post('/api/ops/git/branch/delete', P.extend({ name: Name, force: z.boolean().default(false) }), (b) => br.deleteBranch(b.path, b));
  post('/api/ops/git/branch/delete-remote', P.extend({ name: Name }), (b) => br.deleteRemoteBranch(b.path, b));
  post('/api/ops/git/branch/upstream', P.extend({ name: Name, upstream: Name.nullable() }), (b) => br.setUpstream(b.path, b));
  post('/api/ops/git/remote/add', P.extend({ name: Name, url: z.string().min(1).max(1000) }), (b) => br.addRemote(b.path, b));
  post('/api/ops/git/remote/set-url', P.extend({ name: Name, url: z.string().min(1).max(1000) }), (b) => br.setRemoteUrl(b.path, b));
  post('/api/ops/git/init', z.object({ projectId: z.string().min(1), rel: z.string().max(300).default('') }), (b) => br.initRepo(b.projectId, b.rel));

  app.get('/api/ops/git/init-candidates', async (request, reply) => {
    const q = z.object({ projectId: z.string().min(1) }).safeParse(request.query);
    if (!q.success) return bad(reply, q.error);
    try { return { folders: await br.initCandidates(q.data.projectId) }; } catch (e) { return fail(reply, e); }
  });

  const Target = P.extend({ remote: z.string().max(100).optional(), branch: z.string().max(200).optional() });
  app.get('/api/ops/git/push-preview', async (request, reply) => {
    const q = Target.safeParse(request.query);
    if (!q.success) return bad(reply, q.error);
    try { return await br.pushPreview(q.data.path, q.data.remote || undefined, q.data.branch || undefined); } catch (e) { return fail(reply, e); }
  });
  app.get('/api/ops/git/pull-preview', async (request, reply) => {
    const q = Target.safeParse(request.query);
    if (!q.success) return bad(reply, q.error);
    try { return await br.pullPreview(q.data.path, q.data.remote || undefined, q.data.branch || undefined); } catch (e) { return fail(reply, e); }
  });

  // --- accounts (global list; applied per repository) ---
  app.get('/api/ops/git/accounts', async () => ({ accounts: acc.listAccounts() }));
  // logins this PC can already use in a terminal (hosts and user names only, never tokens)
  app.get('/api/ops/git/accounts/discover', async (_request, reply) => {
    try { return await discoverLogins(); } catch (e) { return fail(reply, e); }
  });

  app.post('/api/ops/git/accounts', async (request, reply) => {
    const b = AccountBody.safeParse(request.body);
    if (!b.success) return bad(reply, b.error);
    try { const { token, ...input } = b.data; return reply.code(201).send(await acc.createAccount(input, token || undefined)); } catch (e) { return fail(reply, e); }
  });

  app.put('/api/ops/git/accounts/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const b = AccountBody.safeParse(request.body);
    if (!b.success) return bad(reply, b.error);
    try { const { token, ...input } = b.data; return await acc.updateAccount(id, input, token || undefined); } catch (e) { return fail(reply, e); }
  });

  app.delete('/api/ops/git/accounts/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const q = z.object({ forget: z.enum(['0', '1']).default('0') }).safeParse(request.query);
    try { await acc.deleteAccount(id, q.success && q.data.forget === '1'); return reply.code(204).send(); } catch (e) { return fail(reply, e); }
  });

  app.post('/api/ops/git/accounts/:id/apply', async (request, reply) => {
    const { id } = request.params as { id: string };
    const b = z.object({ paths: z.array(z.string().min(1)).min(1).max(50) }).safeParse(request.body);
    if (!b.success) return bad(reply, b.error);
    try {
      for (const p of b.data.paths) await acc.applyAccount(id, p);
      return { repos: await allStatus(true) };
    } catch (e) { return fail(reply, e); }
  });

  post('/api/ops/git/accounts/clear', z.object({ paths: z.array(z.string().min(1)).min(1).max(50) }), async (b) => {
    for (const p of b.paths) await acc.clearAccount(p);
    return { repos: await allStatus(true) };
  });

  post('/api/ops/git/test-remote', P.extend({ remote: z.string().max(100).optional() }), (b) => acc.testRemote(b.path, b.remote));
}
