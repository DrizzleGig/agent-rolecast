import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { command } from '../p0/process.mjs';
import { exe } from '../p0/codex.mjs';

// A host plugin with one Skill and a checker. Neither the installer nor the
// worker needs to execute third-party JavaScript to use its capabilities.
export async function installExample(host, ctx) {
  const name = 'rolecast-copy',
    market = 'fixture-market';
  const write = async (file, value) => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value));
  };
  const root = join(ctx.home, 'market');
  const profile = join(ctx.env.DSH_HOME, 'profiles', 'desktop');
  const folder = host === 'codex' ? join(root, 'plugins', name) : join(profile, 'node_modules', name);
  await write(
    join(folder, 'skills', 'copy-style', 'SKILL.md'),
    '---\nname: copy-style\ndescription: A local style example\n---\nONLY-SELECTED-PLUGIN-SKILL',
  );
  await write(join(folder, 'rolecast.plugin.json'), {
    format: 'rolecast/check-v1',
    name: '插件随附检查',
    description: '只检查文案长度',
    roles: ['writer'],
    version: '1',
    rules: { maxChars: 48 },
  });
  if (host === 'codex') {
    await write(join(root, '.agents', 'plugins', 'marketplace.json'), {
      name: market,
      interface: { displayName: 'Example market' },
      plugins: [
        {
          name,
          source: { source: 'local', path: './plugins/' + name },
          policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
          category: 'Productivity',
        },
      ],
    });
    await write(join(folder, '.codex-plugin', 'plugin.json'), {
      name,
      description: 'Writing rules',
      version: '1.0.0',
      skills: './skills/',
      interface: { displayName: 'Writing', shortDescription: 'Copy checker' },
    });
    for (const args of [
      ['plugin', 'marketplace', 'add', root],
      ['plugin', 'add', name + '@' + market],
    ]) {
      const result = await command(exe, args, ctx);
      assert.equal(result.code, 0, result.stderr.slice(-300));
    }
  } else {
    await write(join(profile, 'package.json'), {
      dependencies: { [name]: '1.0.0' },
      dsh: { profile: { bundles: [name] } },
    });
    await write(join(folder, 'package.json'), { name, version: '1.0.0' });
  }
}
