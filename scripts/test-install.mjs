// Isolated offline install/upgrade/removal. No global installs or real host homes.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { isolated, repo } from '../p0/process.mjs';
import pkg from '../package.json' with { type: 'json' };

const cli =
  process.env.npm_execpath ?? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const out = join(repo, '.p73'),
  old = join(repo, '.p6', 'agent-rolecast-0.0.1-p6.0.tgz');
const prev = '0.0.1-p6.0';
const node = (cwd, env, args) =>
  execFileSync(process.execPath, args, { cwd, env, windowsHide: true, encoding: 'utf8', timeout: 90000 });
const npm = (cwd, env, ...args) =>
  node(cwd, env, [
    cli,
    ...args,
    '--offline',
    '--ignore-scripts',
    '--no-fund',
    '--no-audit',
    '--no-update-notifier',
    '--fetch-retries=0',
    '--loglevel=error',
  ]);
mkdirSync(out, { recursive: true });
const [manifest] = JSON.parse(npm(repo, process.env, 'pack', '--json', '--pack-destination', out));
const artifact = join(out, manifest.filename);
assert.equal(manifest.version, pkg.version);
assert.ok(existsSync(old), 'Please provide the previous P6.0 preview in .p6 for the upgrade check');
const names = manifest.files.map((f) => f.path);
for (const f of [
  'panel/budget.mjs',
  'panel/flow.mjs',
  'review/context.mjs',
  'review/time.mjs',
  'review/escalation.mjs',
  'dist/planner/engineering.js',
  'docs/P6.5.zh-CN.md',
  'docs/P7.1.zh-CN.md',
  'docs/P7.3.zh-CN.md',
  'review/work.mjs',
  'review/inbox.mjs',
  'review/recovery.mjs',
  'codex/work.mjs',
  'codex/inbox.mjs',
  'docs/evidence/p65-replay.json',
  'examples/engineering.json',
  'examples/decisions.json',
  'panel/decisions.mjs',
  'panel/compare.mjs',
  'panel/delivery.mjs',
  'review/delivery.mjs',
  'review/comparison.mjs',
  'dist/planner/delivery.js',
  'docs/P6.zh-CN.md',
  'docs/evidence/p6-replay.json',
  'review/pricing.mjs',
  'docs/P5.zh-CN.md',
  'docs/evidence/p5-budget.json',
  'dsh/install.mjs',
  'bin/doctor.mjs',
  'dist/studio.html',
])
  assert.ok(names.includes(f), f);
for (const f of names) {
  assert.doesNotMatch(
    f,
    /(^|\/)(\.p\d|node_modules|\.env|\.git|auth\.json|\.credentials|test|scripts|p0)(\/|$)|\.(log|sqlite|db|tgz|lock)$/i,
  );
  const s = readFileSync(join(repo, f), 'utf8');
  assert.ok(
    !s.includes(process.env.USERPROFILE ?? 'USER_PROFILE_UNSET') &&
      !s.includes(repo) &&
      !/sk-[A-Za-z0-9_-]{28,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(s),
    'private material in ' + f,
  );
}
console.log('PASS package allowlist and local path/key scan', names.length, 'files');
const checks = [];
for (const beat of [false, true]) {
  await isolated('p6-upgrade', async ({ home, cwd, env }) => {
    const run = (...args) => node(cwd, env, args);
    const install = (...args) => npm(cwd, env, 'install', '--install-links=false', ...args);
    const roles = (env.ROLECAST_HOME = join(home, 'roles')),
      mod = join(cwd, 'node_modules', 'agent-rolecast');
    const rc = (...args) => run(join(mod, 'bin', 'agent-rolecast.mjs'), ...args);
    const probe = (src) =>
      run(
        '--input-type=module',
        '-e',
        "import {Engine} from './node_modules/agent-rolecast/review/engine.mjs';const e=new Engine();try{" +
          src +
          '}finally{e.close()}',
      ).trim();
    const configs = [join(home, 'codex', 'config.toml'), join(home, 'dsh', 'cordis.patch.yml')];
    mkdirSync(join(home, 'dsh'), { recursive: true });
    for (const f of configs) writeFileSync(f, '# fixture kept unchanged\n');
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({ name: 'isolated-rolecast-check', version: '0.0.0', private: true }),
    );
    if (beat) {
      const dir = join(home, 'beat-local');
      mkdirSync(dir);
      for (const f of ['package.json', 'src', 'dsh', 'skills', 'bin', 'locale', 'icon.svg'])
        cpSync(join(repo, '..', 'agent-beat', f), join(dir, f), { recursive: true });
      cpSync(join(repo, '..', 'agent-beat', 'node_modules'), join(dir, 'node_modules'), {
        recursive: true,
        filter: (f) => !f.endsWith('.cache'),
      });
      install('file:../beat-local');
    }
    const checkBeat = () => {
      assert.equal(existsSync(join(cwd, 'node_modules', 'agent-beat', 'package.json')), beat);
      if (beat)
        assert.equal(
          run(
            '--input-type=module',
            '-e',
            "import {apply} from 'agent-beat';console.log(typeof apply)",
          ).trim(),
          'function',
        );
    };
    checkBeat();
    install(old);
    assert.equal(JSON.parse(readFileSync(join(mod, 'package.json'))).version, prev);
    rc('role', 'create', 'personal/preview', '--from', 'editor', '--name', 'Preview', '--save');
    const id = probe(
      "const id=e.create({host:'codex',draft:{goal:'preview',tasks:[{id:'R',kind:'document',title:'preview',delivery:{format:'text'}}]}});const s='a'.repeat(40),q=e.review(s,id,1,['R']);e.confirm(s,q.key,q.seal);console.log(id)",
    );
    assert.match(id, /^[\da-f-]{36}$/i);
    install(artifact);
    checkBeat();
    const report = JSON.parse(rc('doctor', '--json'));
    assert.equal(report.version, pkg.version);
    assert.equal(report.agentBeat, beat);
    assert.ok(report.ok);
    assert.ok(!JSON.stringify(report).includes(home));
    assert.ok(rc('role', 'show', 'personal/preview').includes('Preview'));
    if (!beat) {
      // Presence-only fixtures for doctor. No discovered client is ever launched here.
      const blank = join(home, 'empty'),
        codexOnly = join(home, 'only-codex'),
        dshOnly = join(home, 'only-dsh');
      mkdirSync(blank);
      mkdirSync(codexOnly);
      mkdirSync(join(dshOnly, 'lib'), { recursive: true });
      writeFileSync(join(codexOnly, process.platform === 'win32' ? 'codex.exe' : 'codex'), '');
      writeFileSync(join(dshOnly, 'lib', 'bin.js'), "throw Error('do not run')");
      for (const mode of ['none', 'codex', 'dsh', 'both']) {
        const hasCodex = ['codex', 'both'].includes(mode),
          hasDsh = ['dsh', 'both'].includes(mode);
        const local = {
          ...env,
          PATH: hasCodex ? codexOnly : blank,
          DSH_INSTALL_DIR: hasDsh ? dshOnly : blank,
        };
        const status = JSON.parse(
          node(cwd, local, [join(mod, 'bin', 'agent-rolecast.mjs'), 'doctor', '--json']),
        );
        assert.ok(status.ok && !status.agentBeat);
        for (const [key, present] of [
          ['codex', hasCodex],
          ['dsh', hasDsh],
        ])
          assert.equal(status.checks.find((x) => x.id === key).status, present ? 'ok' : 'notice');
        const check = node(cwd, local, [
          '--input-type=module',
          '-e',
          `
          import {plan} from 'agent-rolecast/planner';
          import {apply} from 'agent-rolecast';
          let registered;
          globalThis.window={__ModuleLoader__:{load(value){registered=value.id}}};
          await import('agent-rolecast/client');
          if(registered!=='agent-rolecast')throw Error('missing client');
          import {startPanel} from './node_modules/agent-rolecast/review/server.mjs';
          const p=await startPanel({});
          try { console.log(typeof apply,plan({goal:'offline',tasks:[{id:'A',title:'doc'}]},'codex').canExecute); }
          finally{await p.close()}
        `,
        ]);
        assert.equal(check.trim(), 'function false');
        console.log('PASS isolated visibility', mode, 'planner, root, client, doctor, offline panel');
      }
    }
    const result = JSON.parse(
      probe(
        "const id='" +
          id +
          "',v=e.view(id),r=v.rows[0];const a=e.start(id,1,r.permit.id),b=e.start(id,1,r.permit.id);console.log(JSON.stringify([r.state,!!r.estimate,a.id===b.id,e.view(id).runs.length]))",
      ),
    );
    assert.deepEqual(result, ['approved', true, true, 1]);
    writeFileSync(join(cwd, 'proof.txt'), '示例公告\n本机草稿\n依据 F1 F2');
    assert.ok(
      JSON.parse(rc('verify-delivery', join(mod, 'examples', 'notice-rule.json'), 'proof.txt')).ok,
    );
    rc('codex-bundle', '--project', cwd, '--out', join(home, 'catalog'));
    assert.equal(
      run(
        '--input-type=module',
        '-e',
        "import {apply} from 'agent-rolecast';console.log(typeof apply)",
      ).trim(),
      'function',
    );
    npm(cwd, env, 'uninstall', 'agent-rolecast');
    assert.ok(!existsSync(mod));
    assert.ok(existsSync(join(roles, 'personal', 'preview', '1.json')));
    checkBeat();
    for (const f of configs) assert.equal(readFileSync(f, 'utf8'), '# fixture kept unchanged\n');
    install(artifact);
    assert.equal(probe("console.log(e.view('" + id + "').runs.length)"), '1');
    checkBeat();
    npm(cwd, env, 'uninstall', 'agent-rolecast');
    checks.push({
      beat,
      upgrade: prev,
      version: pkg.version,
      savedRoles: true,
      configPreserved: true,
      restoredRuns: 1,
    });
    console.log(
      'PASS offline install, P6.0 permit, upgrade, bundle, uninstall, restore, agent-beat =',
      beat,
    );
  });
}
const smoke = join(out, 'package-smoke');
mkdirSync(smoke, { recursive: true });
writeFileSync(
  join(smoke, 'package.json'),
  JSON.stringify({ private: true, name: 'rolecast-package-test', version: '0.0.0' }),
);
npm(smoke, process.env, 'install', '--no-save', artifact);
for (const f of names)
  assert.deepEqual(
    readFileSync(join(smoke, 'node_modules', 'agent-rolecast', f)),
    readFileSync(join(repo, f)),
    f,
  );
writeFileSync(
  join(out, 'install.json'),
  JSON.stringify(
    {
      file: manifest.filename,
      sha256: createHash('sha256').update(readFileSync(artifact)).digest('hex'),
      bytes: manifest.size,
      files: names.length,
      checks,
    },
    null,
    2,
  ) + '\n',
);
console.log('PASS installed package matches source files');
