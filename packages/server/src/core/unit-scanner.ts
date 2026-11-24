import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { UnitKind } from '@ai-office/shared';

export interface UnitCandidate {
  name: string;
  path: string;
  kind: UnitKind;
  stack?: string | null;
}

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'build', 'dist', '.gradle', 'Pods',
  '.next', '.nuxt', '__pycache__', 'target', 'vendor',
]);

function detectStack(dir: string): string | null {
  const pkgPath = path.join(dir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as Record<string, unknown>;
      const deps = {
        ...(pkg['dependencies'] as Record<string, unknown> ?? {}),
        ...(pkg['devDependencies'] as Record<string, unknown> ?? {}),
      };
      if ('react' in deps) return 'react';
      if ('vue' in deps) return 'vue';
      if ('next' in deps) return 'next';
      if ('nuxt' in deps) return 'nuxt';
      if ('svelte' in deps) return 'svelte';
      if ('express' in deps || 'fastify' in deps || 'koa' in deps) return 'node-server';
      return 'node';
    } catch { return 'node'; }
  }
  if (fs.existsSync(path.join(dir, 'build.gradle')) || fs.existsSync(path.join(dir, 'build.gradle.kts'))) {
    if (fs.existsSync(path.join(dir, 'src/main/kotlin'))) return 'kotlin';
    return 'java';
  }
  if (fs.existsSync(path.join(dir, 'pom.xml'))) return 'java';
  if (fs.existsSync(path.join(dir, 'Cargo.toml'))) return 'rust';
  if (fs.existsSync(path.join(dir, 'go.mod'))) return 'go';
  if (fs.existsSync(path.join(dir, 'requirements.txt')) || fs.existsSync(path.join(dir, 'pyproject.toml'))) return 'python';
  return null;
}

function isDocsOnly(dir: string): boolean {
  try {
    const entries = fs.readdirSync(dir);
    const nonMd = entries.filter(e => {
      const ext = path.extname(e).toLowerCase();
      return ext !== '.md' && ext !== '.mdx' && ext !== '' && e !== '.git';
    });
    return nonMd.length === 0 && entries.some(e => ['.md', '.mdx'].includes(path.extname(e).toLowerCase()));
  } catch { return false; }
}

export function parseWorkspaceGlobs(dir: string): string[] {
  // pnpm-workspace.yaml
  const pnpmWs = path.join(dir, 'pnpm-workspace.yaml');
  if (fs.existsSync(pnpmWs)) {
    try {
      const content = parseYaml(fs.readFileSync(pnpmWs, 'utf-8')) as { packages?: string[] };
      return content.packages ?? [];
    } catch { return []; }
  }
  // package.json workspaces (npm/yarn)
  const pkgJson = path.join(dir, 'package.json');
  if (fs.existsSync(pkgJson)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJson, 'utf-8')) as { workspaces?: string[] | { packages?: string[] } };
      const ws = pkg.workspaces;
      if (Array.isArray(ws)) return ws;
      if (ws && Array.isArray(ws.packages)) return ws.packages;
    } catch { return []; }
  }
  return [];
}

function expandGlob(rootDir: string, pattern: string): string[] {
  // Simple glob: support "packages/*" and "apps/*" etc. (one-level wildcard only)
  const parts = pattern.split('/');
  const results: string[] = [];

  function walk(currentDir: string, remaining: string[]): void {
    if (remaining.length === 0) {
      results.push(currentDir);
      return;
    }
    const [segment, ...rest] = remaining;
    if (!segment) return;
    if (segment === '*' || segment === '**') {
      try {
        const entries = fs.readdirSync(currentDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          if (SKIP_DIRS.has(entry.name)) continue;
          walk(path.join(currentDir, entry.name), rest.length > 0 ? rest : []);
        }
      } catch { /* ignore */ }
    } else {
      const candidate = path.join(currentDir, segment);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        walk(candidate, rest);
      }
    }
  }

  walk(rootDir, parts);
  return results;
}

export function scanUnitsFromDir(rootPath: string): UnitCandidate[] {
  if (!fs.existsSync(rootPath)) return [];

  const isGitRoot = fs.existsSync(path.join(rootPath, '.git'));

  // Check for monorepo at root
  const hasMonorepoConfig =
    fs.existsSync(path.join(rootPath, 'pnpm-workspace.yaml')) ||
    fs.existsSync(path.join(rootPath, 'turbo.json')) ||
    fs.existsSync(path.join(rootPath, 'nx.json')) ||
    fs.existsSync(path.join(rootPath, 'lerna.json'));

  if (hasMonorepoConfig || (isGitRoot && hasWorkspaceInPkg(rootPath))) {
    const globs = parseWorkspaceGlobs(rootPath);
    const subDirs: string[] = globs.length > 0
      ? globs.flatMap(g => expandGlob(rootPath, g))
      : getSubdirs(rootPath);

    const candidates: UnitCandidate[] = [];
    for (const subDir of subDirs) {
      const hasCode = hasCodeFiles(subDir);
      if (!hasCode) continue;
      const name = path.basename(subDir);
      candidates.push({
        name,
        path: subDir,
        kind: 'subdir',
        stack: detectStack(subDir),
      });
    }
    if (candidates.length > 0) return candidates;
  }

  // Single git repo
  if (isGitRoot) {
    const name = path.basename(rootPath);
    if (isDocsOnly(rootPath)) {
      return [{ name, path: rootPath, kind: 'docs', stack: null }];
    }
    return [{ name, path: rootPath, kind: 'git', stack: detectStack(rootPath) }];
  }

  // Depth-3 scan
  return depthScan(rootPath, 3);
}

function hasWorkspaceInPkg(dir: string): boolean {
  const pkgJson = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgJson)) return false;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgJson, 'utf-8')) as Record<string, unknown>;
    return 'workspaces' in pkg;
  } catch { return false; }
}

function getSubdirs(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(e => e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.'))
      .map(e => path.join(dir, e.name));
  } catch { return []; }
}

function hasCodeFiles(dir: string): boolean {
  try {
    const entries = fs.readdirSync(dir);
    const codeExts = new Set(['.ts', '.tsx', '.js', '.jsx', '.py', '.java', '.kt', '.go', '.rs', '.vue', '.svelte']);
    return entries.some(e => codeExts.has(path.extname(e).toLowerCase())) ||
      entries.some(e => ['package.json', 'build.gradle', 'pom.xml', 'Cargo.toml', 'go.mod'].includes(e));
  } catch { return false; }
}

function depthScan(rootPath: string, maxDepth: number): UnitCandidate[] {
  const candidates: UnitCandidate[] = [];

  function walk(dir: string, depth: number): void {
    if (depth === 0) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch { return; }

    const hasGit = entries.some(e => e.name === '.git' && e.isDirectory());
    if (hasGit) {
      const name = path.basename(dir);
      if (isDocsOnly(dir)) {
        candidates.push({ name, path: dir, kind: 'docs', stack: null });
      } else {
        candidates.push({ name, path: dir, kind: 'git', stack: detectStack(dir) });
      }
      return; // Don't recurse into git repos
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      walk(path.join(dir, entry.name), depth - 1);
    }
  }

  walk(rootPath, maxDepth);
  return candidates;
}
