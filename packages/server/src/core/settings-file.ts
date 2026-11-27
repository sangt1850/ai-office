import fs from 'node:fs';
import path from 'node:path';

export interface JsonFile {
  exists: boolean;
  /** Parsed object ({} when missing). */
  data: Record<string, unknown>;
  /** Original text ('' when missing). */
  text: string;
}

/** Read a JSON settings file. Throws with a readable message if it is not valid JSON. */
export function readJsonFile(filePath: string): JsonFile {
  if (!fs.existsSync(filePath)) return { exists: false, data: {}, text: '' };
  const text = fs.readFileSync(filePath, 'utf-8');
  if (!text.trim()) return { exists: true, data: {}, text };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${(err as Error).message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Expected a JSON object in ${filePath}`);
  }
  return { exists: true, data: parsed as Record<string, unknown>, text };
}

export function serializeJson(data: Record<string, unknown>): string {
  return JSON.stringify(data, null, 2) + '\n';
}

export function writeJsonFile(filePath: string, data: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, serializeJson(data), 'utf-8');
}
