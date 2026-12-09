import { afterEach, describe, expect, it } from 'vitest';
import { childEnv, ptyEnv } from './index.js';

const saved = { ...process.env };

afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});

describe('ptyEnv', () => {
  it('drops color-disabling and foreign terminal vars inherited from the launching shell', () => {
    process.env.NO_COLOR = '1';
    process.env.FORCE_COLOR = '0';
    process.env.TERM = 'dumb';
    process.env.TERM_PROGRAM = 'mintty';
    process.env.CLAUDECODE = '1';

    const env = ptyEnv();
    expect(env.NO_COLOR).toBeUndefined();
    expect(env.FORCE_COLOR).toBeUndefined();
    expect(env.TERM_PROGRAM).toBeUndefined();
    expect(env.CLAUDECODE).toBeUndefined();
    expect(env.TERM).toBe('xterm-256color');
    expect(env.COLORTERM).toBe('truecolor');
  });

  it('lets explicit extras win', () => {
    expect(ptyEnv({ COLORTERM: '24bit' }).COLORTERM).toBe('24bit');
  });

  it('sets UTF-8 defaults for DB clients and Python, but keeps values the user set', () => {
    delete process.env.PGCLIENTENCODING;
    process.env.NLS_LANG = 'AMERICAN_AMERICA.KO16MSWIN949';
    const env = ptyEnv();
    expect(env.PGCLIENTENCODING).toBe('UTF8');
    expect(env.PYTHONUTF8).toBe('1');
    expect(env.PYTHONIOENCODING).toBe('utf-8');
    expect(env.NLS_LANG).toBe('AMERICAN_AMERICA.KO16MSWIN949');
  });

  it('leaves childEnv (oneshot) untouched', () => {
    process.env.NO_COLOR = '1';
    expect(childEnv().NO_COLOR).toBe('1');
  });
});
