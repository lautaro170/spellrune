import { describe, expect, it } from 'vitest';
import { parseClientRoute } from './route.js';

describe('parseClientRoute', () => {
  it('recognises only /test and /test/ as the test route', () => {
    expect(parseClientRoute('/test')).toEqual({ kind: 'test' });
    expect(parseClientRoute('/test/')).toEqual({ kind: 'test' });
  });

  it('falls back to Home without a code for unknown paths', () => {
    for (const pathname of [
      '/',
      '/testing',
      '/index.html',
      '/join',
      '/join/',
      '/join/a/b',
      '',
    ]) {
      expect(parseClientRoute(pathname)).toEqual({
        kind: 'home',
        joinCode: null,
      });
    }
  });

  it('extracts and normalises a valid join code', () => {
    expect(parseClientRoute('/join/ABCDEF')).toEqual({
      kind: 'home',
      joinCode: 'ABCDEF',
    });
    expect(parseClientRoute('/join/abcdef')).toEqual({
      kind: 'home',
      joinCode: 'ABCDEF',
    });
    expect(parseClientRoute('/join/%20ab23cd%20')).toEqual({
      kind: 'home',
      joinCode: 'AB23CD',
    });
    expect(parseClientRoute('/join/ABCDEF/')).toEqual({
      kind: 'home',
      joinCode: 'ABCDEF',
    });
  });

  it('decodes URL-encoded codes and rejects malformed encoding', () => {
    expect(parseClientRoute('/join/%41%42%43%44%45%46')).toEqual({
      kind: 'home',
      joinCode: 'ABCDEF',
    });
    expect(parseClientRoute('/join/%E0%A4%A')).toEqual({
      kind: 'home',
      joinCode: null,
    });
  });

  it('rejects invalid characters, wrong length, and ambiguous glyphs', () => {
    for (const code of [
      'ABCDE0',
      'ABCDEO',
      'ABCDE1',
      'ABCDEI',
      'ABCDEL',
      'ABCDE',
      'ABCDEFG',
      'ab1def',
    ]) {
      expect(parseClientRoute(`/join/${code}`)).toEqual({
        kind: 'home',
        joinCode: null,
      });
    }
  });
});
