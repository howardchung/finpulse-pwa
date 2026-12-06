import { spawn } from 'node:child_process';
import { createAppServer } from './index.js';

const port = Number(process.env.PORT || 3001);
const server = createAppServer();

server.listen(port, () => {
  console.log(`[API] SimpleFIN proxy running at http://localhost:${port}`);
});

const vite = spawn('npx', ['vite'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

function shutdown(): void {
  vite.kill('SIGTERM');
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
vite.on('exit', (code) => {
  server.close(() => process.exit(code ?? 0));
});
