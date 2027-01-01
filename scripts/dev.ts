/** Runs the API with reload and the Vite dev server together. */
import { spawn } from 'node:child_process';
const run = (cmd: string, args: string[]) => spawn(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
const procs = [run('npx', ['tsx', 'watch', 'server/main.ts']), run('npx', ['vite'])];
const stop = () => { for (const p of procs) p.kill('SIGTERM'); };
for (const p of procs) p.on('exit', (c) => { stop(); process.exitCode = c ?? 0; });
process.on('SIGINT', stop); process.on('SIGTERM', stop);
