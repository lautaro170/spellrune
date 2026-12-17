import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

for (const workspace of ['shared', 'server', 'client']) {
  const directory = fileURLToPath(
    new URL(`../packages/${workspace}/dist`, import.meta.url),
  );
  await rm(directory, { recursive: true, force: true });
}
await rm(fileURLToPath(new URL('../coverage', import.meta.url)), {
  recursive: true,
  force: true,
});
