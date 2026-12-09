import { describe, expect, it } from 'vitest';
import { TerminalScreen } from './terminal-screen.js';

describe('TerminalScreen', () => {
  it('keeps the visible screen, not the raw redraw history', async () => {
    const s = new TerminalScreen(40, 5);
    s.write('first draft');
    s.write('\r\x1b[2Kfinal 한글 ✻ text');
    const snap = (await s.snapshot()).data;
    expect(snap).toContain('final 한글 ✻ text');
    expect(snap).not.toContain('first draft');
    s.dispose();
  });

  it('keeps modes set long ago (bracketed paste) so pasted text stays one block', async () => {
    const s = new TerminalScreen(40, 5);
    s.write('\x1b[?2004h');
    for (let i = 0; i < 500; i++) s.write(`line ${i}\r\n`);
    expect((await s.snapshot()).data).toContain('\x1b[?2004h');
    s.dispose();
  });

  it('includes output written before the call and nothing after it', async () => {
    const s = new TerminalScreen(40, 5);
    s.write('before');
    const pending = s.snapshot();
    s.write(' after');
    const snap = (await pending).data;
    expect(snap).toContain('before');
    expect(snap).not.toContain('after');
    s.dispose();
  });

  it('resizes in stream order', async () => {
    const s = new TerminalScreen(40, 5);
    s.write('x');
    s.resize(100, 30);
    expect(await s.snapshot()).toMatchObject({ cols: 100, rows: 30 });
    s.dispose();
  });

  it('answers a pending snapshot when disposed', async () => {
    const s = new TerminalScreen(40, 5);
    const pending = s.snapshot();
    s.dispose();
    expect(typeof (await pending).data).toBe('string');
  });
});
