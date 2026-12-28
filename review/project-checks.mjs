import { spawn } from 'node:child_process';
import { join, delimiter, dirname } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { choose } from '../dist/planner/schema.js';
import { digest, ensure, readJSON } from './contract.mjs';
import { snapshot } from './project-files.mjs';
import { risks } from '../panel/output-text.mjs';

const jobs = new WeakMap();
export const running = (e) => jobs.has(e);
export const kinds = ['build', 'test', 'lint'];
export function manifest(e, kind) {
  choose(kind, kinds, '检查类型');
  const packageFile = snapshot(e, 'package.json');
  ensure(packageFile.text !== null, 'FILES', '当前项目缺少 package.json，不能运行 npm 脚本。');
  const pkg = readJSON(packageFile.text);
  const command = pkg?.scripts?.[kind];
  ensure(
    typeof command === 'string' && command.trim() && command.length <= 4096 && !command.includes('\0'),
    'INPUT',
    '未找到可执行的 ' + kind + ' 脚本。',
  );
  return { kind, command, token: packageFile.token, risk: risks(command) };
}
// Keep the original log out of the ledger and any rework brief. Attribute a location
// only when output identifies a file in the approved set.
export function diagnose(text, items, project = '') {
  const lines = stripVTControlCharacters(text)
    .replaceAll('\\', '/')
    .replaceAll(project ? project.replaceAll('\\', '/') + '/' : '\0', '')
    .split(/\r?\n/);
  for (const line of lines) {
    for (const [i, { path }] of items.entries()) {
      const at = line.toLowerCase().indexOf(path.toLowerCase());
      if (at === -1 || (at > 0 && /[\w./-]/.test(line[at - 1]))) continue;
      const match = /^(?::|\()(\d{1,7})(?:[:,](\d{1,6}))?/.exec(line.slice(at + path.length));
      if (match) return { index: i, line: Number(match[1]), column: Number(match[2] ?? 0) };
    }
  }
  return null;
}
export function stopChecks(e, session, host) {
  const job = jobs.get(e);
  if (session)
    ensure(job && session === job.session && host === job.host, 'STALE', '没有本次会话可停止的检查。');
  job?.stop('cancelled');
}
export function runCheck(e, job, items, session, host) {
  ensure(!running(e), 'BUSY', '已有检查正在执行。');
  const win = process.platform === 'win32',
    started = Date.now();
  const env = {};
  for (const name of [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'ComSpec',
    'PATHEXT',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
  ])
    if (process.env[name]) env[name] = process.env[name];
  env.CI = 'true';
  env.NO_COLOR = '1';
  // Execute exactly the reviewed package script. Never reopen package.json in a lifecycle runner.
  env.PATH = [dirname(process.execPath), join(e.who.actual, 'node_modules', '.bin'), env.PATH].join(
    delimiter,
  );
  const shell = win ? join(process.env.SystemRoot, 'System32', 'cmd.exe') : '/bin/sh';
  const proc = spawn(job.command, {
    cwd: e.who.actual,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell,
    detached: !win,
    windowsHide: true,
  });
  return new Promise((resolve) => {
    let output = '',
      reason = null,
      settled = false;
    const capture = (chunk) => {
      output = (output + chunk.toString('utf8')).slice(-65536);
    };
    proc.stdout.on('data', capture);
    proc.stderr.on('data', capture);
    function stop(status) {
      if (reason || settled) return;
      reason = status;
      if (!proc.pid) return;
      if (win) {
        const kill = spawn(
          join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
          ['/PID', String(proc.pid), '/T', '/F'],
          { windowsHide: true, stdio: 'ignore' },
        );
        kill.on('error', () => proc.kill());
        kill.on('close', (code) => {
          if (code !== 0 && !settled) proc.kill();
        });
      } else
        try {
          process.kill(-proc.pid, 'SIGKILL');
        } catch {
          proc.kill();
        }
    }
    const timeout = setTimeout(() => stop('timeout'), 60000);
    jobs.set(e, { stop, session, host });
    function finish(code) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      jobs.delete(e);
      const status = reason ?? (code === 0 ? 'passed' : 'failed');
      resolve({
        kind: job.kind,
        scriptHash: digest(job.command),
        manifestHash: job.token,
        status,
        code,
        ms: Date.now() - started,
        at: e.now(),
        location: status === 'passed' ? null : diagnose(output, items, e.who.actual),
      });
    }
    proc.on('error', () => {
      reason = 'error';
      finish(null);
    });
    proc.on('close', (code) => finish(code));
  });
}
