import { ROOM_NAME, TEST_ROOM_NAME } from '@spellrune/shared';
import { Server, WebSocketTransport } from 'colyseus';
import { ArenaRoom } from './room/ArenaRoom.js';

const port = Number(process.env.PORT ?? 2567);

const transport = new WebSocketTransport();
const server = new Server({ greet: true, transport });
server.define(ROOM_NAME, ArenaRoom);
server.define(TEST_ROOM_NAME, ArenaRoom);

let listening = false;
// The installed Colyseus transport swallows HTTP bind errors, so Server.listen()
// never rejects on EADDRINUSE. Reject from the transport's first error instead,
// and stay inert once the server is already listening.
const listenError = new Promise<never>((_, reject) => {
  transport.server?.once('error', (error: Error) => {
    if (!listening) {
      reject(error);
    }
  });
});

try {
  await Promise.race([
    server.listen(port, '0.0.0.0').then(() => {
      listening = true;
    }),
    listenError,
  ]);
  console.log(`Spellrune arena server listening on ws://localhost:${port}`);
} catch (error) {
  console.error(error);
  process.exit(1);
}
