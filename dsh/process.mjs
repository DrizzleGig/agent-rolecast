import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, copyFile, writeFile, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { ensure, digest } from '../review/contract.mjs';

import { bin, executable } from './install.mjs';
const profile = 'rolecast-isolated';
const providerNames = ['deepseek-account', 'deepseek-official'];
const knownModels = ['deepseek-flash', 'deepseek-v4-pro'];
export function policy(options) {
  const provider = options.provider ?? 'deepseek-account',
    models = options.models ?? [];
  ensure(
    providerNames.includes(provider) &&
      Array.isArray(models) &&
      models.length &&
      new Set(models).size === models.length &&
      models.every((m) => knownModels.includes(m)),
    'POLICY',
    '请为独立 DSH 配置明确授权模型列表',
  );
  return { provider, models: [...models].sort() };
}
async function identity(provider, fixture) {
  if (fixture) return 'local-fixture';
  if (provider === 'deepseek-account') {
    const path = resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), '.credentials.yaml');
    const s = await stat(path).catch(() => null);
    ensure(s?.isFile(), 'PROFILE', '未找到本机 DSH 账号凭据，请先在 DSH 登录');
    return digest([path, s.dev, s.ino, s.mtimeMs, s.size, s.ctimeMs]);
  }
  ensure(process.env.DEEPSEEK_API_KEY, 'PROFILE', '未配置 DeepSeek API Key');
  return digest(['rolecast-dsh', process.env.DEEPSEEK_API_KEY]);
}

function patch(config, dump, account, preset) {
  const disabled = [
    'headless-runner',
    'session-title-llm',
    'hmr',
    'skill-filesystem',
    'upstream-skills',
    'agent-instructions',
    'session-telemetry-otel',
    'llm-pi-ai',
  ];
  for (const m of dump.matchAll(/^- id: (tool-[\w-]+)\s*$/gm))
    if (!m[1].startsWith('tool-registry-') && !m[1].startsWith('tool-result-')) disabled.push(m[1]);
  return [
    ...disabled.map((id) => '- id: ' + id + '\n  disabled: true'),
    ...(account
      ? [
          '- id: authorization',
          '  disabled: false',
          '- id: deepseek-account',
          '  disabled: false',
          '- id: credentials',
          '  disabled: false',
          '  config:',
          '    path: ' +
            JSON.stringify(resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), '.credentials.yaml')),
        ]
      : []),
    '- insert:',
    '    - id: rolecast-selection',
    "      name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings'",
    '      config:',
    '        enabled: true',
    '        allowedModels: ' +
      JSON.stringify(config.models.map((model) => ({ provider: config.provider, model }))),
    '    - id: rolecast-preset',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    '        id: ' + preset,
    '        plugins: []',
    '    - id: rolecast-driver',
    '      name: rolecast-driver',
    '',
  ].join('\n');
}

export async function runDSH(options, job, handle = () => false, stop = () => false) {
  const config = policy(options),
    fixture = options.fixture;
  if (fixture)
    ensure(
      config.provider === 'deepseek-official' && /^http:\/\/127\.0\.0\.1:\d+$/.test(fixture.url),
      'SCOPE',
      '测试端点必须为本机',
    );
  const binding = await identity(config.provider, fixture);
  const home = await mkdtemp(join(tmpdir(), 'rolecast-dsh-')),
    cwd = join(home, 'empty');
  try {
    const env = {
      HOME: home,
      USERPROFILE: home,
      APPDATA: home,
      LOCALAPPDATA: home,
      TEMP: home,
      TMP: home,
      TMPDIR: home,
      XDG_CONFIG_HOME: home,
      XDG_DATA_HOME: home,
      XDG_CACHE_HOME: home,
      DSH_HOME: join(home, 'harness'),
      GIT_CONFIG_NOSYSTEM: '1',
    };
    for (const key of [
      'SystemRoot',
      'WINDIR',
      'PATH',
      'PATHEXT',
      'COMSPEC',
      'ProgramFiles',
      'ProgramFiles(x86)',
      'LANG',
    ])
      if (process.env[key]) env[key] = process.env[key];
    if (/\.exe$/i.test(executable) && !/node\.exe$/i.test(executable)) env.ELECTRON_RUN_AS_NODE = '1';
    if (fixture) {
      env.DEEPSEEK_API_KEY = 'local-fixture-only';
      env.DEEPSEEK_BASE_URL = fixture.url;
    } else if (config.provider === 'deepseek-official')
      env.DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY;
    await mkdir(cwd);
    const preset = job?.preset ?? 'rolecast-preview';
    ensure(/^rolecast-[a-z0-9]{1,32}$/.test(preset), 'INPUT', '预设无效');
    const args = [bin, '--profile', profile];
    const launch = (extra) =>
      spawn(executable, [...args, ...extra], {
        cwd,
        env,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    const init = launch(['--from-default-profile', 'headless', '--dump-config']);
    let dump = '';
    init.stdout.setEncoding('utf8').on('data', (d) => (dump += d));
    init.stderr.resume();
    // Cold Electron startup can take longer than 15 s on a busy desktop.
    // Only the isolated config dump gets this window, never the worker or a retry.
    const initCode = await exited(init, 45000);
    ensure(!init.killed, 'PROFILE', 'DSH 启动配置读取超时，本次尚未启动执行进程。请稍后核对宿主状态。');
    ensure(
      initCode === 0 && dump.includes('- id: headless-runner'),
      'PROFILE',
      '无法加载 DSH headless 配置',
    );
    const dir = join(env.DSH_HOME, 'profiles', profile),
      mod = join(dir, 'node_modules', 'rolecast-driver');
    await mkdir(mod, { recursive: true });
    await writeFile(
      join(mod, 'package.json'),
      JSON.stringify({
        name: 'rolecast-driver',
        type: 'module',
        main: 'index.js',
        version: '0.0.0',
        private: true,
      }),
    );
    await copyFile(new URL('./driver.mjs', import.meta.url), join(mod, 'index.js'));
    await copyFile(new URL('./versions.mjs', import.meta.url), join(mod, 'versions.mjs'));
    await copyFile(new URL('./transport.mjs', import.meta.url), join(mod, 'transport.js'));
    const withProbe = !!fixture && Object.keys(fixture).some((k) => k !== 'url');
    if (withProbe)
      await copyFile(new URL('../scripts/dsh-faults.mjs', import.meta.url), join(mod, 'probe.js'));
    await writeFile(
      join(dir, 'cordis.patch.yml'),
      patch(config, dump, config.provider === 'deepseek-account', preset),
    );
    const child = launch(['--json', 'ROLECAST']);
    let error,
      result,
      settled = false,
      diagnostic = '';
    child.stderr.on('data', (chunk) => {
      if (fixture) diagnostic = (diagnostic + chunk).slice(-1800);
    });
    child.stdin.on('error', () => {});
    const send = (v) => child.stdin.write(JSON.stringify(v) + '\n');
    const close = exited(child, options.timeout ?? 120000);
    // The child may fail to start before its stdout iterator closes.
    close.catch(() => {});
    const timer = setInterval(() => {
      try {
        if (!settled && stop()) {
          settled = true;
          send({ cancel: true });
        }
      } catch {
        child.kill();
      }
    }, 200);
    send({ config, job, preset, fixture, withProbe });
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        if (!line.startsWith('ROLECAST ')) continue;
        const packet = JSON.parse(line.slice(9));
        if (packet.failure) {
          error = packet.failure;
          continue;
        }
        if (packet.done) {
          result = packet.done;
          continue;
        }
        if (!packet.event) throw Error('Invalid event');
        ensure(binding === (await identity(config.provider, fixture)), 'PROFILE', 'DSH 登录信息发生变化');
        const value = await handle(packet.event, { binding });
        send({ ack: packet.id, value });
      }
      const code = await close;
      if (fixture?.debug) console.log('DSH', code, error, diagnostic);
      ensure(
        code === 0 && result && !error,
        'HOST',
        'DSH 未返回可靠终态。' + (error ?? '请核对安装与配置'),
      );
      return { ...result, account: binding };
    } finally {
      clearInterval(timer);
      if (child.exitCode === null) child.kill();
      await close.catch(() => {});
    }
  } finally {
    if (dirname(home) === resolve(tmpdir()))
      await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
  }
}
function exited(child, ms) {
  const timeout = setTimeout(() => child.kill(), ms);
  return new Promise((resolve, reject) =>
    child
      .once('error', () => reject(Object.assign(Error('找不到 DSH 运行程序'), { code: 'HOST' })))
      .once('close', resolve),
  ).finally(() => clearTimeout(timeout));
}
