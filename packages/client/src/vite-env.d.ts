/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Colyseus WebSocket URL, baked into the bundle at build time. */
  readonly VITE_SERVER_URL?: string;
}
