import { existsSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
const install = process.env.DSH_INSTALL_DIR && resolve(process.env.DSH_INSTALL_DIR);
const desktop =
  [
    process.env.DSH_NODE_EXECUTABLE && dirname(process.env.DSH_NODE_EXECUTABLE),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'DeepSeek Harness'),
    'D:/DeepSeek Harness',
  ].find((dir) => dir && existsSync(join(dir, 'DeepSeek Harness.exe'))) ?? 'D:/DeepSeek Harness';
const executable =
  process.env.DSH_NODE_EXECUTABLE || (install ? process.execPath : join(desktop, 'DeepSeek Harness.exe'));
const bin = join(
  install || join(desktop, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh'),
  'lib/bin.js',
);
export { bin, executable, install, desktop };
