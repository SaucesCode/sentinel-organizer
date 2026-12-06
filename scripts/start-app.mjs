import { spawn, execFileSync } from 'child_process';
import http from 'http';

const isWin = process.platform === 'win32';
const npxBin = isWin ? 'npx.cmd' : 'npx';

function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (isWin) {
    try {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      return;
    } catch {}
  }
  try {
    child.kill();
  } catch {}
}

console.log('⚡ Starting SentinelFS Development Suite...');

// 1. Spawn Vite dev server
const vite = spawn(npxBin, ['vite'], {
  stdio: 'inherit',
  shell: isWin
});

function checkViteReady() {
  return new Promise((resolve) => {
    const check = () => {
      const req = http.get('http://localhost:5173', (res) => {
        if (res.statusCode === 200 || res.statusCode === 304) {
          resolve(true);
        } else {
          setTimeout(check, 300);
        }
      });
      req.on('error', () => {
        setTimeout(check, 300);
      });
    };
    check();
  });
}

// 2. Wait for Vite server, then launch Electron
await checkViteReady();
console.log('✅ Vite Dev Server Ready on http://localhost:5173');
console.log('🚀 Launching Electron Desktop Window...');

const electron = spawn(npxBin, ['electron', '.'], {
  stdio: 'inherit',
  shell: isWin,
  env: { ...process.env, NODE_ENV: 'development' }
});

electron.on('close', (code) => {
  console.log(`Electron closed with code ${code}. Stopping Vite...`);
  killProcessTree(vite);
  process.exit(code || 0);
});

process.on('SIGINT', () => {
  killProcessTree(electron);
  killProcessTree(vite);
  process.exit(0);
});
