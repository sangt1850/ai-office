import fs from 'node:fs';
import { loadConfig, getDataDir } from './config.js';
import { getDb, closeDb } from './db/index.js';
import { buildApp } from './app.js';
import { scanAll, openCounts } from './core/ratchet.js';
import { eventBus } from './event-bus.js';
import { terminalService } from './core/terminal-service.js';
import { statusService } from './core/status-service.js';
import { ensureAccountSymlinks } from './core/account-service.js';
import { ensureStatusScript } from './core/hook-installer.js';
import { setAssistRunner } from './core/harness/assist.js';
import { ensureLibraryScripts } from './core/hook-library.js';
import { opsMetrics } from './core/ops/metrics.js';
import { stopAll as stopDevServers } from './core/ops/devserver.js';
import { startProbes, stopProbes } from './core/ops/probes.js';
import { allStatus as gitStatus } from './core/ops/git-status.js';
import { startTailer, stopTailer } from './core/ops/issues/tailer.js';

async function main() {
  const config = loadConfig();
  console.log(`[ai-office] dataDir: ${getDataDir()}`);

  getDb();
  console.log('[ai-office] database initialized');

  try { ensureAccountSymlinks(); } catch (err) { console.error('[ai-office] account symlink error (non-fatal):', err); }
  try { ensureStatusScript(); ensureLibraryScripts(); } catch (err) { console.error('[ai-office] hook script copy failed:', err); }
  try {
    const pruned = statusService.prune(30);
    if (pruned > 0) console.log(`[ai-office] pruned ${pruned} old hook events`);
  } catch (err) { console.error('[ai-office] prune failed:', err); }

  // E2E only: deterministic stand-in for the Claude assist call (never set in normal use)
  if (process.env['AIOFFICE_FAKE_ASSIST'] === '1') {
    setAssistRunner(async (prompt, opts) => {
      if (prompt.startsWith('Find rules that directly contradict')) {
        return JSON.stringify({ conflicts: [{ a: '테스트는 커밋 전에 항상 실행', b: '테스트는 요청할 때만 실행', why: '테스트 실행 시점이 서로 다릅니다' }] });
      }
      if (prompt.startsWith('ISSUE:')) {
        const title = /제목: (.*)/.exec(prompt)?.[1] ?? '';
        const msg = /--- NEW USER MESSAGE ---\n([\s\S]*)$/.exec(prompt)?.[1]?.trim() ?? '';
        const read = opts.readDirs?.length ? ` (읽은 폴더 ${opts.readDirs.length}개)` : '';
        return `원인: ${title}\n질문: ${msg}${read}\n수정 방향: 연결 설정을 확인하세요.`;
      }
      if (prompt.startsWith('RATCHET:')) {
        return JSON.stringify({ category: 'unknown', title: 'Claude가 분류한 제목', prescription: 'CLAUDE.md에 한 줄', rule: 'Claude가 쓴 규칙: 패키지 매니저는 pnpm만 쓴다' });
      }
      const draft = /--- CURRENT DRAFT ---\n([\s\S]*?)\n--- CONVERSATION SO FAR ---/.exec(prompt)?.[1] ?? '';
      const msg = /--- NEW USER MESSAGE ---\n([\s\S]*)$/.exec(prompt)?.[1]?.trim() ?? '';
      const base = draft === '(empty)' ? '' : draft;
      const read = opts.readDirs?.length ? ` (읽은 폴더: ${opts.readDirs.join(', ')})` : '';
      return JSON.stringify({ reply: `요청을 반영했습니다: ${msg}${read}`, draft: `${base.replace(/\n*$/, '\n')}- (Claude) ${msg}\n` });
    });
    console.log('[ai-office] FAKE assist runner enabled');
  }

  const app = await buildApp();

  const shutdown = async () => {
    console.log('[ai-office] shutting down...');
    opsMetrics.stop();
    stopDevServers();
    stopProbes();
    stopTailer();
    terminalService.destroyAll();
    closeDb();
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // Leave a trace when the process goes away unexpectedly (stdout may be a pipe that never flushes)
  process.on('exit', (code) => { try { fs.writeSync(2, `[ai-office] process exit code=${code}\n`); } catch { /* ignore */ } });
  process.on('uncaughtException', (err) => { try { fs.writeSync(2, `[ai-office] uncaughtException: ${err.stack ?? String(err)}\n`); } catch { /* ignore */ } process.exit(1); });
  process.on('unhandledRejection', (err) => { try { fs.writeSync(2, `[ai-office] unhandledRejection: ${err instanceof Error ? err.stack : String(err)}\n`); } catch { /* ignore */ } });

  await app.listen({ host: config.server.host, port: config.server.port });
  console.log(`[ai-office] server ready at http://${config.server.host}:${config.server.port}`);
  opsMetrics.start();
  startProbes();
  startTailer();
  setTimeout(() => { void gitStatus().catch(() => {}); }, 2000).unref();
  // Find proposals from recent sessions once at startup (in the background)
  if (process.env['AIOFFICE_FAKE_ASSIST'] !== '1') {
    setTimeout(() => {
      scanAll().then((r) => { if (r.created || r.updated) eventBus.emit('ws:broadcast', { type: 'ratchet.changed', counts: openCounts() }); }).catch(() => {});
    }, 3000);
  }
}

main().catch((err) => {
  console.error('[ai-office] fatal:', err);
  process.exit(1);
});
