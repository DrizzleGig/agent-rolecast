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
const out = join(repo, '.p230'),
  old = join(repo, '.p6', 'agent-rolecast-0.0.1-p6.0.tgz');
const prev = '0.0.1-p6.0';
const released = join(repo, 'releases', '0.7.12', 'agent-rolecast-0.7.12.tgz');
const preview = join(repo, '.p714', 'agent-rolecast-0.7.14.tgz');
const include714 = existsSync(preview);
const stable210 = join(repo, 'releases', '0.21.0', 'agent-rolecast-0.21.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable210)).digest('hex'),
  '3c54d1915184f1b118b869c562d950020173606a5e59b840cc142152fee69ba3',
);
const stable200 = join(repo, 'releases', '0.20.0', 'agent-rolecast-0.20.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable200)).digest('hex'),
  'dbbbd90a96cd581a03bc68029e2c39b8aae86c04723b4fbd9699e16d0c825c91',
);
const stable190 = join(repo, 'releases', '0.19.0', 'agent-rolecast-0.19.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable190)).digest('hex'),
  'b9bc0046311966135ddb4024aabfe1d293f78c2925be190275ac2c61f637333d',
);
const stable180 = join(repo, 'releases', '0.18.0', 'agent-rolecast-0.18.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable180)).digest('hex'),
  '14b0bd3ff063c897acc6a2644905392d50831c14163ccafbc801c5c9b6d3ed36',
);
const stable170 = join(repo, 'releases', '0.17.0', 'agent-rolecast-0.17.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable170)).digest('hex'),
  'e7cd5c10a9c7ad162492508517803ec0139cd5dc4833f7a6c1a5c36d2c45d8b8',
);
const stable160 = join(repo, 'releases', '0.16.0', 'agent-rolecast-0.16.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable160)).digest('hex'),
  '82c5bb3eeb758517cefff7ae015d2a90c95ee489d2fa3dd79cc281ba5ca5bc60',
);
const stable150 = join(repo, 'releases', '0.15.0', 'agent-rolecast-0.15.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable150)).digest('hex'),
  '81b4e5c475d09bb1856097e4c701e97209408211693491e36dfc8a2c9267da96',
);
const stable140 = join(repo, 'releases', '0.14.0', 'agent-rolecast-0.14.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable140)).digest('hex'),
  '85398fb31c291cbed28e8b9c8dccb2ca3a4e7866f486480e9e39846dfc880eae',
);
const stable130 = join(repo, 'releases', '0.13.0', 'agent-rolecast-0.13.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable130)).digest('hex'),
  'e15942bf820a31fcb93f47f79d4cc9ab812fee6f3a1d85a709645b5c837b1d62',
);
const stable120 = join(repo, 'releases', '0.12.0', 'agent-rolecast-0.12.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable120)).digest('hex'),
  'f3db4e13c932d1e2d24ecb26d7c2edf3223f287669cd80833c0b0253a64c0c43',
);
const stable110 = join(repo, 'releases', '0.11.0', 'agent-rolecast-0.11.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable110)).digest('hex'),
  '0a62a763dfea0f5492c51471f5a4bb17ffaa4bbe3b01f96e62871ac3c2c1789b',
);
const stable100 = join(repo, 'releases', '0.10.0', 'agent-rolecast-0.10.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable100)).digest('hex'),
  '17c687e9dd0b117a3fbbd80d758e93e890c2a3ef7816da7a036933eccf5574ad',
);
const stable90 = join(repo, 'releases', '0.9.0', 'agent-rolecast-0.9.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable90)).digest('hex'),
  '878febfc4cc20135c8544a1299d25cd91c10e456f048b251f15d5d4246148bb9',
);
const stable80 = join(repo, 'releases', '0.8.0', 'agent-rolecast-0.8.0.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(stable80)).digest('hex'),
  '0b3020c4cd945dc5e841dc434dbae9c35e74b283fd0c25b6e77fa7688de7dae5',
);
if (include714)
  assert.equal(
    createHash('sha256').update(readFileSync(preview)).digest('hex'),
    'c12d34cdf9acd129ef6d9ab12b30c7173ffe4acbcd20bf51a032f6c9263aab1f',
  );
const previous = join(repo, 'releases', '0.7.13', 'agent-rolecast-0.7.13.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(previous)).digest('hex'),
  '345289670f6fc8dd69bc111eb55e15a7e7b24fc2858406a7209b03f1cdac9df1',
);
assert.equal(
  createHash('sha256').update(readFileSync(released)).digest('hex'),
  'f057b31c8263a67133dcf5feec67656ee110a3b5401082433932726330da1257',
);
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
  'dist/planner/records.js',
  'panel/trace.mjs',
  'docs/P7.11.zh-CN.md',
  'docs/P7.12.zh-CN.md',
  'docs/P7.13.zh-CN.md',
  'docs/P7.14.zh-CN.md',
  'docs/P8.zh-CN.md',
  'docs/P9.zh-CN.md',
  'docs/P10.zh-CN.md',
  'docs/P11.zh-CN.md',
  'docs/P20.zh-CN.md',
  'docs/P21.zh-CN.md',
  'docs/P22.zh-CN.md',
  'docs/P23.zh-CN.md',
  'docs/P12.zh-CN.md',
  'docs/P13.zh-CN.md',
  'review/learning.mjs',
  'review/planning.mjs',
  'review/adviser.mjs',
  'review/memory.mjs',
  'panel/change-sets.mjs',
  'panel/change-sets.css',
  'review/change-sets.mjs',
  'review/project-checks.mjs',
  'review/hunks.mjs',
  'review/repair-cycles.mjs',
  'panel/project-flow.mjs',
  'panel/project-flow.css',
  'review/project-flow.mjs',
  'review/project-files.mjs',
  'review/output-archive.mjs',
  'panel/outputs.mjs',
  'panel/outputs.css',
  'panel/output-text.mjs',
  'review/outputs.mjs',
  'panel/workbench.mjs',
  'panel/workbench.css',
  'panel/governance.mjs',
  'panel/governance.css',
  'panel/memory.mjs',
  'panel/memory.css',
  'panel/conversation.mjs',
  'panel/conversation.css',
  'panel/dialogue.mjs',
  'panel/planning.mjs',
  'panel/planning.css',
  'panel/learning.mjs',
  'panel/learning.css',
  'review/autopilot.mjs',
  'review/outcomes.mjs',
  'panel/pilot.mjs',
  'panel/pilot.css',
  'review/rework.mjs',
  'review/transfer.mjs',
  'panel/console.mjs',
  'panel/console.css',
  'review/teams.mjs',
  'review/workflow.mjs',
  'panel/teams.mjs',
  'panel/teams.css',
  'review/studio.mjs',
  'panel/studio.mjs',
  'panel/studio.css',
  'review/capabilities.mjs',
  'review/providers.mjs',
  'dsh/bundled.mjs',
  'panel/capabilities.mjs',
  'dist/planner/assignments.js',
  'dist/planner/match.js',
  'panel/roles.mjs',
  'review/proof.mjs',
  'review/dispatch.mjs',
  'review/extensions.mjs',
  'codex/versions.mjs',
  'panel/proof.mjs',
  'panel/judgment.mjs',
  'examples/strict-records.json',
  'examples/records.json',
  'panel/budget.mjs',
  'panel/flow.mjs',
  'review/context.mjs',
  'review/time.mjs',
  'review/trials.mjs',
  'review/practice.mjs',
  'review/portfolio.mjs',
  'review/transition.mjs',
  'panel/overview.mjs',
  'dist/evaluation.html',
  'Rolecast-Evaluation.cmd',
  'docs/P7.5.zh-CN.md',
  'docs/P7.6.zh-CN.md',
  'docs/P7.4.zh-CN.md',
  'docs/evidence/p74-replay.json',
  'examples/trials-v2.json',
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
  'panel/exercise.mjs',
  'panel/lessons.mjs',
  'panel/study.mjs',
  'panel/exercise.css',
  'review/exercise.mjs',
  'Rolecast-Practice-Codex.cmd',
  'Rolecast-Practice-DSH.cmd',
  'docs/P7.7.zh-CN.md',
  'docs/P7.8.zh-CN.md',
  'docs/P7.9.zh-CN.md',
  'docs/P7.10.zh-CN.md',
  'panel/intervals.mjs',
  'panel/quality.mjs',
  'panel/operations.mjs',
  'panel/report.mjs',
  'panel/results.mjs',
  'review/json.mjs',
  'panel/inspection.mjs',
  'panel/quick.mjs',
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
  'dsh/versions.mjs',
  'bin/ledger.mjs',
  'bin/evaluate.mjs',
  'bin/doctor.mjs',
  'dist/studio.html',
])
  assert.ok(names.includes(f), f);
for (const f of names) {
  assert.doesNotMatch(
    f,
    /(^|\/)(\.p\d|node_modules|\.env|\.git|auth\.json|\.credentials|test|scripts|p0)(\/|$)|\.(log|sqlite|db|tgz|lock)$/i,
  );
  assert.doesNotMatch(
    f,
    /^docs\/HANDOFF|experiments|(?:REVIEW|PLAN)\.zh-CN|rolecast-panel-evaluation-|^\.p\d+|^releases\//i,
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
const hasBeat = existsSync(join(repo, '..', 'agent-beat', 'package.json'));
if (!hasBeat) console.log('SKIP 未找到相邻 Agent Beat，单独验证独立安装');
for (const beat of hasBeat ? [false, true] : [false]) {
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
    install(released);
    assert.equal(rc('--version').trim(), '0.7.12');
    assert.equal(probe("console.log(e.view('" + id + "').rows[0].state)"), 'approved');
    const oldId = probe(
      "const id=e.create({host:'dsh',draft:{goal:'old',tasks:[{id:'V',title:'核验',delivery:{evidenceIds:{advisory:['V4']}}}]}});const s='a'.repeat(40),t=e.review(s,id,1,['V']);e.confirm(s,t.key,t.seal);console.log(id)",
    );
    install(previous);
    assert.equal(rc('--version').trim(), '0.7.13');
    const prior = probe(
      "const id=e.create({host:'codex',draft:{goal:'prior',tasks:[{id:'A',title:'核对说明',delivery:{requirePass:true}}]}});const s='a'.repeat(40),t=e.review(s,id,1,['A']);e.confirm(s,t.key,t.seal);console.log(id)",
    );
    let format11;
    if (include714) {
      install(preview);
      assert.equal(rc('--version').trim(), '0.7.14');
      format11 = probe(
        "const id=e.create({host:'codex',draft:{goal:'format11',tasks:[{id:'A',title:'核对说明',delivery:{requirePass:true,testTotal:3}}]}});const s='a'.repeat(40),t=e.review(s,id,1,['A']);e.confirm(s,t.key,t.seal);console.log(id)",
      );
    }
    install(stable80);
    assert.equal(rc('--version').trim(), '0.8.0');
    const format12 = probe(
      "const {roleDraft}=await import('./node_modules/agent-rolecast/dist/planner/index.js');const host='dsh',catalog=await e.capabilities.scan(host),{id,hash}=catalog.items.find(x=>x.origin==='builtin'&&x.kind==='tool');const key=e.create({host,draft:roleDraft({title:'写一句文案',bindings:[{id,hash,host,required:true}]})});const s='a'.repeat(40),t=e.review(s,key,1,['T1']);e.confirm(s,t.key,t.seal,false,false,false,true);console.log(key)",
    );
    install(stable90);
    assert.equal(rc('--version').trim(), '0.9.0');
    const legacyRef = probe(`
      const {assignments}=await import('./node_modules/agent-rolecast/dist/planner/index.js');
      const {saveStudio}=await import('./node_modules/agent-rolecast/review/studio.mjs');
      const card=structuredClone(assignments.find(r=>r.id==='writer').card);
      const host='dsh',catalog=await e.capabilities.scan(host),{id,hash}=catalog.items.find(x=>x.origin==='builtin'&&x.kind==='tool');
      card.name='Legacy author';card.bindings=[{host,id,hash,required:true}];card.delivery={format:'text',required:['published']};
      const studio={template:'writer',keywords:['legacy'],steps:[{name:'Research',instruction:'Notes',carry:false},{name:'Write',instruction:'Story',carry:true}]};
      console.log(await saveStudio(e,{ref:null,card,studio}));
    `);
    const previousDraft = JSON.parse(rc('assign', 'legacy copy', '--role', legacyRef));
    install(stable100);
    assert.equal(rc('--version').trim(), '0.10.0');
    const multiRef = probe(`
      const {assignments}=await import('./node_modules/agent-rolecast/dist/planner/index.js');
      const {saveStudio}=await import('./node_modules/agent-rolecast/review/studio.mjs');
      const card=structuredClone(assignments.find(r=>r.id==='editor').card);
      card.name='Paired delivery';
      const studio={template:'editor',keywords:[],steps:[{name:'Research',actor:'self',instruction:'Read',carry:false},{name:'Review',actor:'reviewer',carry:true,instruction:'Report'}]};
      console.log(await saveStudio(e,{ref:null,card,studio}));
    `);
    const multi = JSON.parse(rc('assign', 'team handoff', '--role', multiRef));
    install(stable110);
    assert.equal(rc('--version').trim(), '0.11.0');
    const oldTeam = probe(`
     const {saveTeam}=await import('./node_modules/agent-rolecast/review/teams.mjs');
     console.log(await saveTeam(e,{ref:null,team:{name:'Serial team',keywords:[],summary:'Older project',steps:[{actor:'${multiRef}',name:'Brief',instruction:'Read',carry:false},{actor:'reviewer',name:'Check',instruction:'Report',carry:true}]}}));
    `);
    const serial = JSON.parse(rc('assign', 'serial team handoff', '--role', oldTeam));
    install(stable120);
    assert.equal(rc('--version').trim(), '0.12.0');
    const parallel = JSON.parse(rc('assign', 'parallel transfer', '--role', 'team/parallel'));
    assert.ok(parallel.tasks.some((t) => t.dependsOn?.length === 2));
    install(stable130);
    assert.equal(rc('--version').trim(), '0.13.0');
    const originPlan = probe(`
     const {teamDraft}=await import('./node_modules/agent-rolecast/review/teams.mjs');
     const role='team/parallel',draft=teamDraft(e.roles,{role,title:'parallel handover'},e.capabilities);
     const id=e.create({host:'codex',draft,teamRef:role});const s='m'.repeat(40),q=e.review(s,id,1,['T1','T2','T3','T4']);const a=e.confirm(s,q.key,q.seal);const r=e.start(id,1,a.permits[0].id);e.accept(id,1,r.id,r.resultHash);console.log(id);
    `);
    install(stable140);
    assert.equal(rc('--version').trim(), '0.14.0');
    install(stable150);
    assert.equal(rc('--version').trim(), '0.15.0');
    install(stable160);
    assert.equal(rc('--version').trim(), '0.16.0');
    install(stable170);
    assert.equal(rc('--version').trim(), '0.17.0');
    install(stable180);
    assert.equal(rc('--version').trim(), '0.18.0');
    install(stable190);
    assert.equal(rc('--version').trim(), '0.19.0');
    install(stable200);
    assert.equal(rc('--version').trim(), '0.20.0');
    install(stable210);
    assert.equal(rc('--version').trim(), '0.21.0');
    install(artifact);
    assert.equal(
      probe(
        "const p=e.view('" +
          originPlan +
          "');console.log(p.rows[0].state,p.launch.ids.join(','),p.automation,p.journal.some(j=>j.action==='team-origin'))",
      ),
      'accepted T2,T3 null true',
    );
    console.log('PASS v0.13.0 approved team, origin, acceptance and no inherited automation');
    assert.deepEqual(JSON.parse(rc('assign', 'parallel transfer', '--role', 'team/parallel')), parallel);
    console.log('PASS v0.12.0 parallel team and handoff unchanged on ' + pkg.version);
    checkBeat();
    assert.deepEqual(JSON.parse(rc('assign', 'serial team handoff', '--role', oldTeam)), serial);
    console.log('PASS v0.11.0 serial teams, member pins and handoffs unchanged on ' + pkg.version);
    assert.deepEqual(JSON.parse(rc('assign', 'team handoff', '--role', multiRef)), multi);
    console.log('PASS v0.10.0 multi-role assignments unchanged on ' + pkg.version);
    const restoredDraft = JSON.parse(rc('assign', 'legacy copy', '--role', legacyRef));
    assert.deepEqual(restoredDraft, previousDraft);
    const [preparation, delivery] = Object.values(restoredDraft.roles);
    assert.ok(
      !preparation.bindings &&
        !preparation.delivery &&
        delivery.bindings.length === 1 &&
        delivery.delivery.required[0] === 'published',
    );
    console.log('PASS v0.9.0 role, bindings and handoff unchanged on ' + pkg.version);
    assert.equal(
      probe(
        "const r=e.view('" +
          format12 +
          "').rows[0]; console.log(r.contract.format,r.state,r.contract.extensions.items.length)",
      ),
      '12 approved 1',
    );
    console.log('PASS 0.8.0 format 12 extension consent survives upgrade to ' + pkg.version);
    if (format11) {
      assert.equal(
        probe(
          "const id='" +
            format11 +
            "',r=e.view(id).rows[0];console.log(r.contract.format,r.state,e.start(id,1,r.permit.id).state)",
        ),
        '11 approved completed',
      );
      console.log('PASS 0.7.14 format 11 approved before upgrade, completed on ' + pkg.version);
    }
    assert.equal(
      probe(
        "const id='" +
          prior +
          "',r=e.view(id).rows[0];console.log(r.contract.format,r.state,e.start(id,1,r.permit.id).state)",
      ),
      '10 approved completed',
    );
    assert.equal(JSON.parse(rc('assign', '写一段文案')).tasks[0].role, 'draft/writer@1');
    assert.equal(rc('--version').trim(), pkg.version);
    assert.equal(
      probe(
        "const id='" +
          oldId +
          "',row=e.view(id).rows[0];console.log(row.contract.format,e.start(id,1,row.permit.id).state)",
      ),
      '7 completed',
    );
    const report = JSON.parse(rc('doctor', '--json'));
    assert.equal(report.version, pkg.version);
    assert.ok(existsSync(rc('evaluate').trim()));
    assert.match(rc('evaluate', '--help'), /--panel codex\|dsh/);
    const training = run(
      '--input-type=module',
      '-e',
      `
      import assert from 'node:assert/strict';
      import {startPanel} from './node_modules/agent-rolecast/review/server.mjs';
      for (const exercise of ['codex','dsh']) {
        const server=await startPanel({exercise});
        try{
          let session='';
          const request=async(action,body={})=>{
            const res=await fetch(server.origin+'/api/'+action,{method:'POST',headers:{Origin:server.origin,Authorization:'Bearer '+session,'Content-Type':'application/json'},body:JSON.stringify(body)});
            assert.equal(res.status,200);return res.json();
          };
          session=(await request('pair',{key:server.url.split('#')[1]})).session;
          const x=await request('list');
          assert.equal(x.live,false);
          assert.equal(x.exercise,exercise);
          assert.equal(x.plans.length,0);
          for(const file of ['exercise.mjs','exercise.css','study.mjs','trace.mjs','records.js','lessons.mjs','report.mjs','intervals.mjs','results.mjs','review/json.mjs'])assert.ok((await fetch(server.origin+'/'+file)).ok);
          const {id}=await request('lesson',{course:'all',first:'manual',variant:0,index:0});
          const v=await request('view',{id});
          assert.equal(v.rows[0].contract.mode,'mock-only');
          assert.equal(v.approvals.length,0);
          await request('clearLesson');
        }finally{await server.close();}
      }
      console.log('ok');
    `,
    );
    assert.equal(training.trim(), 'ok');
    console.log('PASS packaged offline panels codex and dsh, agent-beat =', beat);
    assert.match(rc('ledger', '--help'), /rehearse/);
    // The v0.13 parallel team executed T1 only. T4 is approved even while it waits on T2 and T3.
    const unspent = [
      id + '/R',
      format12 + '/T1',
      ...['T2', 'T3', 'T4'].map((t) => originPlan + '/' + t),
    ].sort();
    assert.deepEqual(
      JSON.parse(
        probe(
          `console.log(JSON.stringify(e.all("SELECT plan,task FROM permits WHERE state='approved'").map(x=>x.plan+'/'+x.task).sort()))`,
        ),
      ),
      unspent,
    );
    const archive = join(home, 'rolecast-backup');
    assert.equal(JSON.parse(rc('ledger', 'backup', '--json', '--out', archive)).verified, true);
    assert.equal(
      JSON.parse(rc('ledger', 'verify', '--from', archive, '--json')).report.counts.validPermits,
      unspent.length,
    );
    assert.equal(JSON.parse(rc('compare', '--template')).format, 'agent-rolecast/trials-v1');
    assert.equal(JSON.parse(rc('compare', '--template-v2')).format, 'agent-rolecast/trials-v2');
    const trials = JSON.parse(rc('compare', join(mod, 'examples', 'trials-v2.json')));
    assert.equal(trials.groups[0].time.waitUnionSeconds, 15);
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
    assert.equal(probe("console.log(e.view('" + format12 + "').rows[0].state)"), 'approved');
    checkBeat();
    npm(cwd, env, 'uninstall', 'agent-rolecast');
    checks.push({
      beat,
      upgrade: prev,
      via: [
        '0.7.12',
        '0.7.13',
        ...(include714 ? ['0.7.14'] : []),
        '0.8.0',
        '0.9.0',
        '0.10.0',
        '0.11.0',
        '0.12.0',
        '0.13.0',
        '0.14.0',
        '0.15.0',
        '0.16.0',
        '0.17.0',
        '0.18.0',
        '0.19.0',
        '0.20.0',
        '0.21.0',
      ],
      version: pkg.version,
      savedRoles: true,
      configPreserved: true,
      restoredRuns: 1,
    });
    console.log(
      'PASS offline install, P6.0 + v0.7.12 + v0.7.13 permits, upgrade, bundle, uninstall, restore, agent-beat =',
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
