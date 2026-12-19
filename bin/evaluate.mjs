import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
export async function evaluate(args) {
  const { values } = parseArgs({
    args,
    options: {
      panel: { type: 'string' },
      open: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help)
    return console.log(
      'agent-rolecast evaluate [--panel codex|dsh] [--open] · 默认打开同题预填练习，--panel 使用本机隔离面板。点击开始才计时，结果由参与者选择是否导出。',
    );
  if (values.panel !== undefined) {
    if (!['codex', 'dsh'].includes(values.panel)) throw Error('请指定 --panel codex 或 --panel dsh');
    if (!values.open && !process.stdout.isTTY) throw Error('请使用交互终端或 --open 在本机配对');
    return (await import('../review/server.mjs')).launchPanel({
      exercise: values.panel,
      open: values.open,
    });
  }
  const file = fileURLToPath(new URL('../dist/evaluation.html', import.meta.url));
  accessSync(file);
  if (values.open) {
    const [cmd, ...params] =
      process.platform === 'win32'
        ? ['rundll32.exe', 'url.dll,FileProtocolHandler', pathToFileURL(file).href]
        : process.platform === 'darwin'
          ? ['open', file]
          : ['xdg-open', file];
    const child = spawn(cmd, params, { windowsHide: true, stdio: 'ignore', shell: false });
    const [code] = await once(child, 'exit');
    if (code) throw Error('请在浏览器打开 ' + file);
  }
  console.log(file);
}
