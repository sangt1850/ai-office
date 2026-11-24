/**
 * mcp/register.ts
 * Register MCP HTTP routes on the Fastify instance.
 * POST /mcp/office — JSON-RPC handler for orchestrator tools.
 */

import type { FastifyInstance } from 'fastify';
import { handleMcpRequest } from './server.js';

export function registerMcpRoutes(app: FastifyInstance): void {
  /**
   * POST /mcp/office?threadId=<id>&projectId=<id>
   * Accepts MCP JSON-RPC requests from the orchestrator Claude session.
   * threadId and projectId are passed as query params (embedded in the MCP URL).
   */
  app.post('/mcp/office', async (req, reply) => {
    const query = req.query as { threadId?: string; projectId?: string };
    const threadId = query.threadId ?? '';
    const projectId = query.projectId ?? '';

    if (!threadId || !projectId) {
      return reply.code(400).send({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32602, message: 'Missing threadId or projectId query params' },
      });
    }

    try {
      const response = await handleMcpRequest(req.body, projectId, threadId);
      return reply.send(response);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: 'Internal server error' },
      });
    }
  });
}
