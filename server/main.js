// npm start [-- folder]
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTinyvibes } from './server.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const given = process.argv[2];
// A folder given is relative to where the command was typed, which npm tells.
const folder = given ? resolve(process.env.INIT_CWD ?? process.cwd(), given) : join(root, 'widgets');
const port = Number(process.env.PORT ?? 4747);

if (!existsSync(folder)) console.warn(`No folder ${folder}: the page will be empty.`);

const { server } = createTinyvibes({ folder });
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is taken: set PORT to another.` : error.message);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log(`tinyvibes: http://localhost:${server.address().port}/ (widgets from ${folder})`);
});
