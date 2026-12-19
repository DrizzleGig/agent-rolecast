import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = fileURLToPath(new URL('../', import.meta.url));
export async function isolated(prefix, fn) {
  const base = join(repo, '.p0');
  await mkdir(base, { recursive: true });
  const home = await mkdtemp(join(base, prefix + '-'));
  const cwd = join(home, 'project');
  await mkdir(cwd);
  // Whitelist OS plumbing. Never inherit account tokens, live host homes, startup options, or global proxies.
  const env = {};
  for (const key of [
    'SystemRoot',
    'COMSPEC',
    'PATH',
    'PATHEXT',
    'WINDIR',
    'LANG',
    'ProgramFiles',
    'ProgramFiles(x86)',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    TEMP: home,
    TMP: home,
    XDG_CONFIG_HOME: home,
    XDG_DATA_HOME: home,
    XDG_CACHE_HOME: home,
    NO_PROXY: '127.0.0.1,localhost',
    CODEX_HOME: join(home, 'codex'),
    DSH_HOME: join(home, 'dsh'),
    GIT_CONFIG_NOSYSTEM: '1',
    HTTP_PROXY: 'http://127.0.0.1:1',
    HTTPS_PROXY: 'http://127.0.0.1:1',
    ROLECAST_FIXTURE: join(home, 'fixture.json'),
    ROLECAST_LOG: join(home, 'events.jsonl'),
  });
  await mkdir(env.CODEX_HOME);
  env.TMPDIR = env.TEMP = env.TMP = join(home, 'tmp');
  await mkdir(env.TMP);
  const events = async () => {
    const text = await readFile(env.ROLECAST_LOG, 'utf8').catch((e) => {
      if (e.code !== 'ENOENT') throw e;
      return '';
    });
    return text
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  };
  try {
    return await fn({
      home,
      env,
      cwd,
      events,
      fixture: (data) => writeFile(env.ROLECAST_FIXTURE, JSON.stringify(data)),
    });
  } finally {
    // Only this fresh disposable subtree, never a caller supplied home.
    if (resolve(home).startsWith(resolve(base, prefix + '-'))) {
      await rm(home, {
        recursive: true,
        force: true,
        maxRetries: process.platform === 'win32' ? 12 : 4,
        retryDelay: 150,
      });
    }
  }
}
export function launch(executable, args, ctx) {
  const child = spawn(executable, args, {
    env: ctx.env,
    cwd: ctx.cwd,
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const timeout = setTimeout(() => child.kill(), 45000);
  let stdout = '',
    stderr = '';
  child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
  child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  }).finally(() => clearTimeout(timeout));
  return { child, done };
}
export async function command(executable, args, ctx) {
  const { child, done } = launch(executable, args, ctx);
  child.stdin.end();
  return done;
}
