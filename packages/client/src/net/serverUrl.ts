export const DEFAULT_SERVER_PORT = 2567;

export interface ServerUrlLocation {
  readonly protocol: string;
  readonly hostname: string;
}

/**
 * Resolves the Colyseus server URL for the page's location.
 *
 * An explicit `VITE_SERVER_URL` override always wins. Otherwise the hostname
 * the page was opened with (e.g. the host's LAN IP) is reused so remote
 * devices connect back to the same machine, with `wss` on HTTPS pages.
 */
export function resolveServerUrl(
  location: ServerUrlLocation,
  explicitUrl?: string,
  port = DEFAULT_SERVER_PORT,
): string {
  if (explicitUrl !== undefined && explicitUrl !== '') {
    return explicitUrl;
  }
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const rawHost = location.hostname === '' ? 'localhost' : location.hostname;
  const host =
    rawHost.includes(':') && !rawHost.startsWith('[')
      ? `[${rawHost}]`
      : rawHost;
  return `${scheme}://${host}:${port}`;
}
