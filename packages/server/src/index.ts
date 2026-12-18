import { ROOM_NAME, TEST_ROOM_NAME } from '@spellrune/shared';
import { Server } from 'colyseus';
import { ArenaRoom } from './room/ArenaRoom.js';

const port = Number(process.env.PORT ?? 2567);

const server = new Server({ greet: true });
server.define(ROOM_NAME, ArenaRoom);
server.define(TEST_ROOM_NAME, ArenaRoom);

await server.listen(port, '0.0.0.0');
console.log(`Spellrune arena server listening on ws://localhost:${port}`);
