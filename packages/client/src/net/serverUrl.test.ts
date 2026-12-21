import { describe, expect, it } from 'vitest';
import { DEFAULT_SERVER_PORT, resolveServerUrl } from './serverUrl.js';

describe('resolveServerUrl', () => {
  it('defaults to ws://localhost:2567 on an HTTP localhost page', () => {
    expect(
      resolveServerUrl({ protocol: 'http:', hostname: 'localhost' }),
    ).toBe(`ws://localhost:${DEFAULT_SERVER_PORT}`);
    expect(DEFAULT_SERVER_PORT).toBe(2567);
  });

  it('reuses the hostname for LAN IP HTTP pages', () => {
    expect(
      resolveServerUrl({ protocol: 'http:', hostname: '192.168.1.40' }),
    ).toBe('ws://192.168.1.40:2567');
  });

  it('uses wss on HTTPS pages', () => {
    expect(
      resolveServerUrl({ protocol: 'https:', hostname: 'arena.example' }),
    ).toBe('wss://arena.example:2567');
  });

  it('preserves an explicit override, including on HTTPS', () => {
    expect(
      resolveServerUrl(
        { protocol: 'http:', hostname: '192.168.1.40' },
        'ws://10.0.0.5:9000',
      ),
    ).toBe('ws://10.0.0.5:9000');
    expect(
      resolveServerUrl(
        { protocol: 'https:', hostname: 'arena.example' },
        'wss://game.example/ws',
      ),
    ).toBe('wss://game.example/ws');
  });

  it('falls back to the derived URL for empty or undefined overrides', () => {
    const location = { protocol: 'http:', hostname: '192.168.1.40' };
    expect(resolveServerUrl(location, undefined)).toBe(
      'ws://192.168.1.40:2567',
    );
    expect(resolveServerUrl(location, '')).toBe('ws://192.168.1.40:2567');
  });

  it('honors a custom port', () => {
    expect(
      resolveServerUrl(
        { protocol: 'http:', hostname: '192.168.1.40' },
        undefined,
        3000,
      ),
    ).toBe('ws://192.168.1.40:3000');
  });

  it('falls back to localhost when the hostname is empty', () => {
    expect(resolveServerUrl({ protocol: 'http:', hostname: '' })).toBe(
      'ws://localhost:2567',
    );
  });

  it('brackets bare IPv6 hostnames and keeps existing brackets', () => {
    expect(resolveServerUrl({ protocol: 'http:', hostname: '::1' })).toBe(
      'ws://[::1]:2567',
    );
    expect(resolveServerUrl({ protocol: 'http:', hostname: '[::1]' })).toBe(
      'ws://[::1]:2567',
    );
  });
});
