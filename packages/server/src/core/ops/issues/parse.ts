/**
 * Log text → records → issues (ARCHITECTURE 17).
 *
 * Records are assembled line by line. A record starts at a line that begins with a
 * timestamp or level, or ends at a "trailer" line (logback patterns that print the
 * message first, e.g. CRM's `%m | %d level line logger`). Stack frames and other
 * indented lines continue the current record.
 */
import { createHash } from 'node:crypto';
import { maskText, normalizeForFingerprint, maskSqlLiterals } from './mask.js';

export type SourceKind = 'error' | 'app' | 'jdbc';
export type IssueKind = 'app' | 'sql' | 'startup' | 'other';

export interface LogRecord {
  lines: string[];
  level: string | null;
  logger: string | null;
  at: number | null;
}

export interface ParsedIssue {
  kind: IssueKind;
  fingerprint: string;
  title: string;
  culprit: string | null;
  /** Masked sample text (stack, message). */
  text: string;
  /** Masked SQL involved, if any (literals kept; masked again on send). */
  sql: string | null;
  at: number;
}

const LEVEL_RE = /\b(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|SEVERE|FATAL)\b/;
const START_RE = /^(?:\[?\d{4}[-/.]\d{2}[-/.]\d{2}[ T]\d{2}:\d{2}|\[?\d{2}[-/.]\d{2}[-/.]\d{2,4}[ T]\d{2}:\d{2}|\[?\d{2}:\d{2}:\d{2}[.,]\d{3}|(?:TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\b)/;
/** `... | 26-11-27 09:30:52 DEBUG 368 jdbc.sqltiming` */
const TRAILER_RE = /\|\s*(\d{2,4}[-/.]\d{2}[-/.]\d{2}\s+\d{2}:\d{2}:\d{2})\s+(TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\s+\d*\s*(\S+)\s*$/;
const STACK_LINE_RE = /^(?:\s+at\s|\s*Caused by:|\s*\.\.\. \d+ (?:more|common frames omitted)|\s*Suppressed:|\s*### )/;
const EXC_START_RE = /^(?:[a-zA-Z_$][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error|Throwable)\b/;
const CONTINUATION_RE = /^(?:\s+|Caused by:|\.\.\. \d+ more|Suppressed:|\tat |at [\w$.]+\()/;

function parseTime(s: string): number | null {
  const m = /(\d{2,4})[-/.](\d{2})[-/.](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s);
  if (!m) return null;
  let y = Number(m[1]);
  if (y < 100) y += 2000;
  const t = new Date(y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])).getTime();
  return Number.isFinite(t) ? t : null;
}

export class RecordAssembler {
  private cur: string[] = [];
  private curStart: { level: string | null; at: number | null } = { level: null, at: null };
  private lastAt = 0;
  /** A trailer-closed record waits: logback prints the stack trace after the trailer line. */
  private held: LogRecord | null = null;

  constructor(private readonly emit: (r: LogRecord) => void) {}

  push(line: string): void {
    this.lastAt = Date.now();
    const l = line.replace(/\r$/, '');
    if (this.held) {
      const indented = /^\s+\S/.test(l) && !TRAILER_RE.test(l);
      if (indented || STACK_LINE_RE.test(l) || EXC_START_RE.test(l)) { this.held.lines.push(l); return; }
      this.emitHeld();
    }
    const trailer = TRAILER_RE.exec(l);
    if (trailer) {
      this.cur.push(l.slice(0, trailer.index).trimEnd());
      const rec = { lines: this.trim(this.cur), level: trailer[2]!, logger: trailer[3]!, at: parseTime(trailer[1]!) };
      this.reset();
      // Only errors are followed by a stack trace; other records go out right away
      if (rec.level === 'ERROR' || rec.level === 'WARN' || rec.level === 'FATAL') this.held = rec;
      else this.emit(rec);
      return;
    }
    if (START_RE.test(l) && this.cur.length > 0 && !CONTINUATION_RE.test(l)) this.flush();
    if (this.cur.length === 0) {
      const head = l.slice(0, 120);
      const lv = LEVEL_RE.exec(head);
      this.curStart = { level: lv ? lv[1]! : null, at: parseTime(head) };
    }
    this.cur.push(l);
    if (this.cur.length > 400) this.flush();
  }

  private emitHeld(): void {
    const h = this.held;
    this.held = null;
    if (h) this.emit(h);
  }

  /** Emit the pending record (end of input, or idle). */
  flush(): void {
    this.emitHeld();
    if (this.cur.length === 0) return;
    const lines = this.trim(this.cur);
    if (lines.some((x) => x.trim())) this.emit({ lines, level: this.curStart.level, logger: null, at: this.curStart.at });
    this.reset();
  }

  idleMs(): number {
    return this.cur.length === 0 && !this.held ? 0 : Date.now() - this.lastAt;
  }

  private reset(): void {
    this.cur = [];
    this.curStart = { level: null, at: null };
  }

  private trim(lines: string[]): string[] {
    const out = [...lines];
    while (out.length && !out[0]!.trim()) out.shift();
    while (out.length && !out[out.length - 1]!.trim()) out.pop();
    return out;
  }
}

// ── classification ──

const EXC_RE = /((?:[a-zA-Z_$][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error|Throwable|Fault))(?::\s*(.*))?/;
const FRAME_RE = /^\s*at\s+([\w$.<>/]+)\.([\w$<>]+)\(([^)]*)\)/;
const LIB_PREFIX = /^(java\.|javax\.|jakarta\.|jdk\.|sun\.|com\.sun\.|kotlin\.|kotlinx\.|scala\.|org\.springframework\.|org\.apache\.|org\.hibernate\.|org\.mybatis\.|org\.postgresql\.|com\.mysql\.|oracle\.|com\.zaxxer\.|net\.sf\.log4jdbc|org\.bgee\.|com\.fasterxml\.|io\.netty\.|reactor\.|io\.micrometer\.|ch\.qos\.|org\.slf4j\.|org\.eclipse\.|org\.junit\.|org\.gradle\.|io\.undertow\.|com\.google\.|lombok\.|feign\.|io\.github\.|org\.aspectj\.|com\.querydsl\.|org\.flywaydb\.|io\.jsonwebtoken\.)/;
const SQL_EXC = /(SQLException|PSQLException|SQLSyntaxError|SQLIntegrityConstraint|SQLTimeoutException|BadSqlGrammarException|DataIntegrityViolationException|DuplicateKeyException|QueryTimeoutException|CannotGetJdbcConnectionException|UncategorizedSQLException|InvalidDataAccessResourceUsageException|DataAccessResourceFailureException|JDBCConnectionException|SQLGrammarException|ConstraintViolationException|PersistenceException|MyBatisSystemException)/;
const SQL_START = /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH|MERGE|CALL|CREATE|ALTER|DROP)\b/i;
const NODE_ERR = /^(?:Uncaught\s+)?((?:[A-Z]\w*)?Error)(?: \[[\w-]+\])?: (.+)$/;
const JS_FRAME = /^\s+at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?$/;

function strip(line: string): string {
  // Drop a leading "timestamp level logger -" style prefix so exception regexes see the message
  return line.replace(/^.*?\b(?:ERROR|WARN|FATAL|SEVERE)\b[^:]*?(?:\s-\s|:\s|\|\s)/, '');
}

/** Split a log line into its message and source location, dropping timestamp/level/thread prefixes. */
export function cleanLine(line: string): { message: string; location: string | null } {
  let s = line.trim();
  let location: string | null = null;
  s = s.replace(/^\[?\d{2,4}[-/.]\d{2}[-/.]\d{2}[ T][\d:.,]+(?:Z|[+-]\d{2}:?\d{2})?\]?\s*/, '');
  // "| BizSettingService.java 43 |" (CRM error pattern)
  const loc = /^\|?\s*([\w$.-]+\.(?:java|kt|scala|groovy|ts|js|py))\s+(\d+)\s*\|\s*/.exec(s);
  if (loc) { location = `${loc[1]}:${loc[2]}`; s = s.slice(loc[0].length); }
  // Spring Boot: "ERROR 1234 --- [thread] logger : msg"
  s = s.replace(/^(?:TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\s+\d+\s+---\s+\[[^\]]*\]\s+(\S+)\s*:\s*/, (_m, logger: string) => { location ??= logger; return ''; });
  s = s.replace(/^\[?(?:TRACE|DEBUG|INFO|WARN|WARNING|ERROR|SEVERE|FATAL)\]?\s*[:-]?\s*/, '');
  s = s.replace(/^\[[^\]]{1,40}\]\s*/, '');
  return { message: s.trim(), location };
}

function hash(s: string): string {
  return createHash('sha1').update(s).digest('hex').slice(0, 20);
}

function firstAppFrame(lines: string[]): string | null {
  for (const l of lines) {
    const m = FRAME_RE.exec(l);
    if (m && !LIB_PREFIX.test(m[1]!)) return `${m[1]}.${m[2]}(${m[3]})`;
  }
  return null;
}

function jsAppFrame(lines: string[]): string | null {
  for (const l of lines) {
    const m = JS_FRAME.exec(l);
    if (m && !/node_modules|node:internal|^internal\//.test(m[2]!)) return `${m[1] ?? '<anonymous>'} (${m[2]!.replace(/\\/g, '/').split('/').slice(-2).join('/')}:${m[3]})`;
  }
  return null;
}

/** The SQL statement inside a record (log4jdbc puts it before `{FAILED after ...}` or `{executed in ...}`). */
function extractSql(lines: string[]): string | null {
  const text = lines.join('\n');
  const failed = /([\s\S]*?)\{FAILED after \d+ msec\}/.exec(text);
  const body = failed ? failed[1]! : text;
  const idx = body.split('\n').findIndex((l) => SQL_START.test(l.replace(/^\d+\.\s*/, '')));
  if (idx < 0) return null;
  const sql = body.split('\n').slice(idx).filter((l) => !FRAME_RE.test(l)).join('\n').trim();
  return sql ? sql.slice(0, 8000) : null;
}

/**
 * Turn a record into an issue, or null when it is not an error.
 * `source` decides how strict to be: an error-only file counts everything,
 * a jdbc file only failures, an app log only ERROR level or stack traces.
 */
export function classify(rec: LogRecord, source: SourceKind): ParsedIssue | null {
  const lines = rec.lines;
  if (lines.length === 0) return null;
  const logger = rec.logger ?? '';
  if (/jdbc\.(resultsettable|resultset|audit|connection|sqlonly)$/.test(logger)) return null;
  const text = lines.join('\n');
  const at = rec.at ?? Date.now();
  const level = rec.level?.toUpperCase() ?? null;
  const isError = level === 'ERROR' || level === 'FATAL' || level === 'SEVERE';
  const hasFrames = lines.some((l) => FRAME_RE.test(l) || JS_FRAME.test(l));
  const failedSql = /\{FAILED after \d+ msec\}|\bFAILED!/.test(text);

  // Spring Boot start-up failure banner
  if (text.includes('APPLICATION FAILED TO START')) {
    const desc = /Description:\s*\n+([\s\S]*?)(?:\n\s*\n|\nAction:|$)/.exec(text)?.[1]?.trim() ?? 'APPLICATION FAILED TO START';
    return {
      kind: 'startup', at, culprit: null, sql: null,
      title: `시작 실패: ${desc.split('\n')[0]!.slice(0, 200)}`,
      fingerprint: `startup:${hash(normalizeForFingerprint(desc))}`,
      text: maskText(text).slice(0, 20_000),
    };
  }

  if (source === 'jdbc' && !failedSql && !isError) return null;
  if (source === 'app' && !isError && !hasFrames && !failedSql) return null;

  // Java exceptions: use the root cause (last "Caused by")
  const excLines = lines.map((l, i) => ({ i, m: EXC_RE.exec(i === 0 ? strip(l) : l.replace(/^\s*Caused by:\s*/, '')) }))
    .filter((x) => x.m && (x.i === 0 || /^\s*Caused by:/.test(lines[x.i]!) || !/^\s+at\s/.test(lines[x.i]!)));
  const root = excLines[excLines.length - 1];
  const sql = extractSql(lines);
  const isSql = failedSql || SQL_EXC.test(text);

  if (root?.m) {
    const type = root.m[1]!;
    const msg = (root.m[2] ?? '').trim();
    const rootFrames = lines.slice(root.i);
    const culprit = firstAppFrame(rootFrames) ?? firstAppFrame(lines);
    const shortType = type.split('.').pop()!;
    const sqlState = /SQLState:\s*(\w+)|SQL state \[?(\w+)/i.exec(text);
    const kind: IssueKind = isSql ? 'sql' : 'app';
    const fpParts = kind === 'sql'
      ? ['sql', sqlState?.[1] ?? sqlState?.[2] ?? shortType, sql ? normalizeForFingerprint(maskSqlLiterals(sql)) : normalizeForFingerprint(msg)]
      : ['app', type, culprit ?? normalizeForFingerprint(msg)];
    return {
      kind, at, culprit, sql: sql ? maskText(sql) : null,
      title: `${shortType}: ${msg || '(메시지 없음)'}`.slice(0, 300),
      fingerprint: `${kind}:${hash(fpParts.join('|'))}`,
      text: maskText(text).slice(0, 20_000),
    };
  }

  // log4jdbc failure without a parsable exception line
  if (failedSql) {
    const first = lines.find((l) => l.trim()) ?? '';
    return {
      kind: 'sql', at, culprit: null, sql: sql ? maskText(sql) : null,
      title: `SQL 실패: ${(sql ?? first).replace(/\s+/g, ' ').slice(0, 160)}`,
      fingerprint: `sql:${hash(normalizeForFingerprint(maskSqlLiterals(sql ?? first)))}`,
      text: maskText(text).slice(0, 20_000),
    };
  }

  // Node.js errors
  const nodeIdx = lines.findIndex((l) => NODE_ERR.test(strip(l).trim()));
  if (nodeIdx >= 0) {
    const m = NODE_ERR.exec(strip(lines[nodeIdx]!).trim())!;
    const culprit = jsAppFrame(lines.slice(nodeIdx + 1));
    return {
      kind: 'app', at, culprit, sql: null,
      title: `${m[1]}: ${m[2]}`.slice(0, 300),
      fingerprint: `app:${hash(['node', m[1], culprit ?? normalizeForFingerprint(m[2]!)].join('|'))}`,
      text: maskText(text).slice(0, 20_000),
    };
  }

  // Any other error-level record (or anything in an error-only file)
  if (isError || source === 'error') {
    const { message, location } = cleanLine(lines[0]!);
    const first = message || lines[0]!.trim();
    return {
      kind: 'other', at, culprit: location, sql: null,
      title: first.slice(0, 200),
      fingerprint: `other:${hash(`${location ?? ''}|${normalizeForFingerprint(first)}`)}`,
      text: maskText(text).slice(0, 20_000),
    };
  }
  return null;
}
