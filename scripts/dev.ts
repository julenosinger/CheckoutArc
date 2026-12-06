/**
 * Starts the checkout API (Bun, port 3001) and the Vite dev server (port 5173) together.
 * Vite proxies /api to the API. Stopping this process stops both.
 */
import { spawn, type ChildProcess } from 'node:child_process'

const children: ChildProcess[] = [
  spawn('bun', ['--watch', 'run', 'server/index.ts'], { stdio: 'inherit' }),
  spawn('bunx', ['vite', '--host'], { stdio: 'inherit' }),
]

function stop(code: number): void {
  for (const c of children) c.kill('SIGTERM')
  process.exit(code)
}

for (const c of children) c.on('exit', (code) => stop(code ?? 0))
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
