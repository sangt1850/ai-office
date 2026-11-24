import fs from 'node:fs';
import path from 'node:path';

const MAX_CHARS = 12000;
const MAX_DEPTH = 4;

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'build', 'dist', '.gradle', 'Pods',
  '.next', '.nuxt', '__pycache__', 'target', 'vendor', 'coverage',
  '.turbo', '.cache',
]);

const SKIP_EXTS = new Set([
  '.lock', '.log', '.bin', '.exe', '.dll', '.so', '.dylib',
  '.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.woff', '.woff2', '.ttf',
  '.mp4', '.mp3', '.zip', '.tar', '.gz',
]);

interface TreeEntry {
  name: string;
  isDir: boolean;
  children?: TreeEntry[];
  fileCount?: number;
}

function buildTree(dir: string, depth: number): { entries: TreeEntry[]; totalFiles: number } {
  if (depth === 0) return { entries: [], totalFiles: 0 };
  let dirent: fs.Dirent[];
  try {
    dirent = fs.readdirSync(dir, { withFileTypes: true });
  } catch { return { entries: [], totalFiles: 0 }; }

  const entries: TreeEntry[] = [];
  let totalFiles = 0;

  const dirs = dirent.filter(e => e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.'));
  const files = dirent.filter(e => e.isFile() && !SKIP_EXTS.has(path.extname(e.name).toLowerCase()));

  totalFiles += files.length;

  for (const d of dirs.slice(0, 20)) {
    const sub = buildTree(path.join(dir, d.name), depth - 1);
    totalFiles += sub.totalFiles;
    entries.push({ name: d.name, isDir: true, children: sub.entries, fileCount: sub.totalFiles });
  }
  for (const f of files.slice(0, 30)) {
    entries.push({ name: f.name, isDir: false });
  }

  return { entries, totalFiles };
}

function renderTree(entries: TreeEntry[], prefix = '', depth = 0): string {
  if (entries.length === 0 || depth > MAX_DEPTH) return '';
  const lines: string[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const isLast = i === entries.length - 1;
    const connector = isLast ? '└── ' : '├── ';
    const childPrefix = prefix + (isLast ? '    ' : '│   ');

    if (entry.isDir) {
      const countNote = entry.fileCount ? ` (${entry.fileCount} files)` : '';
      lines.push(`${prefix}${connector}${entry.name}/${countNote}`);
      if (entry.children && depth < MAX_DEPTH - 1) {
        lines.push(renderTree(entry.children, childPrefix, depth + 1));
      }
    } else {
      lines.push(`${prefix}${connector}${entry.name}`);
    }
  }

  return lines.filter(Boolean).join('\n');
}

function extractTsExports(filePath: string): string[] {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const exportLines: string[] = [];
    const exportRegex = /^export\s+(default\s+)?(function|class|const|type|interface|enum)\s+(\w+)/gm;
    let match: RegExpExecArray | null;
    while ((match = exportRegex.exec(content)) !== null) {
      exportLines.push(`  ${match[2]} ${match[3]}`);
    }
    return exportLines;
  } catch { return []; }
}

function extractJavaClasses(filePath: string): string[] {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const results: string[] = [];

    // Class names
    const classRegex = /(?:public\s+)?(?:class|interface|enum|record)\s+(\w+)/g;
    let match: RegExpExecArray | null;
    while ((match = classRegex.exec(content)) !== null) {
      results.push(`  class ${match[1]}`);
    }

    // @RestController / @Controller routes
    const routeRegex = /@(?:GetMapping|PostMapping|PutMapping|DeleteMapping|RequestMapping)\s*\(\s*["']([^"']+)/g;
    while ((match = routeRegex.exec(content)) !== null) {
      results.push(`  route ${match[1]}`);
    }

    return results;
  } catch { return []; }
}

function extractReactComponents(filePath: string): string[] {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const components: string[] = [];
    const regex = /^(?:export\s+)?(?:default\s+)?function\s+([A-Z]\w+)\s*\(/gm;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      components.push(`  ${match[1]}`);
    }
    return components;
  } catch { return []; }
}

function walkFiles(dir: string, maxDepth: number, exts: string[]): string[] {
  const results: string[] = [];
  const extSet = new Set(exts);

  function walk(current: string, depth: number): void {
    if (depth === 0) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); }
    catch { return; }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
          walk(path.join(current, entry.name), depth - 1);
        }
      } else if (entry.isFile() && extSet.has(path.extname(entry.name).toLowerCase())) {
        results.push(path.join(current, entry.name));
      }
    }
  }

  walk(dir, maxDepth);
  return results;
}

export function generateMap(unitPath: string): string {
  const sections: string[] = [];
  const name = path.basename(unitPath);

  sections.push(`# ${name} — Map`);
  sections.push(`Generated: ${new Date().toISOString()}\n`);

  // Folder tree
  sections.push('## Folder Structure\n```');
  const { entries, totalFiles } = buildTree(unitPath, MAX_DEPTH);
  sections.push(`${name}/ (${totalFiles} files)`);
  sections.push(renderTree(entries));
  sections.push('```\n');

  // Detect stack
  const hasTsJs = fs.existsSync(path.join(unitPath, 'tsconfig.json')) ||
    fs.existsSync(path.join(unitPath, 'package.json'));
  const hasJava = fs.existsSync(path.join(unitPath, 'pom.xml')) ||
    fs.existsSync(path.join(unitPath, 'build.gradle'));

  let currentLen = sections.join('\n').length;

  // TS/JS exports
  if (hasTsJs && currentLen < MAX_CHARS) {
    const tsFiles = walkFiles(unitPath, 3, ['.ts', '.tsx', '.js', '.jsx']);
    const exportLines: string[] = [];

    for (const f of tsFiles.slice(0, 50)) {
      const rel = path.relative(unitPath, f).replace(/\\/g, '/');
      const isReact = ['.tsx', '.jsx'].includes(path.extname(f));
      const exports = isReact ? extractReactComponents(f) : extractTsExports(f);
      if (exports.length > 0) {
        exportLines.push(`${rel}:`);
        exportLines.push(...exports.slice(0, 10));
      }
    }

    if (exportLines.length > 0) {
      const block = `## Exports & Components\n\`\`\`\n${exportLines.slice(0, 100).join('\n')}\n\`\`\`\n`;
      if (currentLen + block.length < MAX_CHARS) {
        sections.push(block);
        currentLen += block.length;
      }
    }
  }

  // Java/Kotlin
  if (hasJava && currentLen < MAX_CHARS) {
    const javaFiles = walkFiles(unitPath, 4, ['.java', '.kt']);
    const javaLines: string[] = [];

    for (const f of javaFiles.slice(0, 30)) {
      const rel = path.relative(unitPath, f).replace(/\\/g, '/');
      const extracted = extractJavaClasses(f);
      if (extracted.length > 0) {
        javaLines.push(`${rel}:`);
        javaLines.push(...extracted.slice(0, 8));
      }
    }

    if (javaLines.length > 0) {
      const block = `## Java/Kotlin Classes\n\`\`\`\n${javaLines.slice(0, 80).join('\n')}\n\`\`\`\n`;
      if (currentLen + block.length < MAX_CHARS) {
        sections.push(block);
        currentLen += block.length;
      }
    }
  }

  // Package info
  const pkgPath = path.join(unitPath, 'package.json');
  if (fs.existsSync(pkgPath) && currentLen < MAX_CHARS) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as Record<string, unknown>;
      const scripts = pkg['scripts'] as Record<string, string> | undefined;
      if (scripts) {
        const scriptLines = Object.entries(scripts).slice(0, 15).map(([k, v]) => `  ${k}: ${v}`);
        const block = `## Scripts\n\`\`\`\n${scriptLines.join('\n')}\n\`\`\`\n`;
        if (currentLen + block.length < MAX_CHARS) {
          sections.push(block);
        }
      }
    } catch { /* ignore */ }
  }

  return sections.join('\n');
}
