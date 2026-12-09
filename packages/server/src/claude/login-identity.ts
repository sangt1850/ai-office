/**
 * Reads which Claude login a config dir holds, from the `oauthAccount` block of
 * its `.claude.json`. Claude Code keeps that file inside CLAUDE_CONFIG_DIR, or at
 * `~/.claude.json` for the default `~/.claude`. The format is Claude Code's own,
 * so it is parsed defensively and any failure yields null.
 */
import fs from 'node:fs';
import { z } from 'zod';

const OauthAccountSchema = z.object({
  accountUuid: z.string().min(1),
  organizationUuid: z.string().optional(),
}).passthrough();

const ClaudeJsonSchema = z.object({
  oauthAccount: OauthAccountSchema.optional(),
}).passthrough();

/** Stable key for one login (account + organization), or null when unknown. */
export function readLoginIdentity(claudeJsonPath: string): string | null {
  try {
    const parsed = ClaudeJsonSchema.safeParse(JSON.parse(fs.readFileSync(claudeJsonPath, 'utf-8')));
    if (!parsed.success || !parsed.data.oauthAccount) return null;
    const { accountUuid, organizationUuid } = parsed.data.oauthAccount;
    return `${accountUuid}:${organizationUuid ?? ''}`;
  } catch {
    return null;
  }
}
