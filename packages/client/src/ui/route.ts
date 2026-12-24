import { normalizeRoomCode } from '@spellrune/shared';

export type ClientRoute =
  | { readonly kind: 'test' }
  | { readonly kind: 'home'; readonly joinCode: string | null };

/**
 * Maps a URL pathname onto a client route. Only the test route and
 * `/join/<code>` deep links are recognised; anything else lands on Home with
 * no pre-filled code.
 */
export function parseClientRoute(pathname: string): ClientRoute {
  if (pathname === '/test' || pathname === '/test/') {
    return { kind: 'test' };
  }
  if (pathname.startsWith('/join/')) {
    const rest = pathname.slice('/join/'.length);
    const segment = rest.split('/')[0] ?? '';
    let decoded: string | null = null;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      decoded = null;
    }
    return { kind: 'home', joinCode: normalizeRoomCode(decoded) };
  }
  return { kind: 'home', joinCode: null };
}
