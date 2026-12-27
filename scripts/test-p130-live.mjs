// Explicit opt-in only. Uses account quota. Never called by the default, package or offline tests.
import { buildNatural } from './test-p150.mjs';
import { exerciseLearning } from './test-p140.mjs';
import { exercisePilot } from '../scripts/test-p130.mjs';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startPanel } from '../review/server.mjs';

const answer = '墨页，陪每份草稿长大。';
function fixture(host) {
  const root = join(import.meta.dirname, '..', '.p160', 'real-team-' + host),
    project = join(root, 'project'),
    home = join(root, 'ledger');
  const skillDir = join(project, host === 'codex' ? '.agents' : '.dsh', 'skills', 'rolecast-proof');
  const pluginDir = join(home, 'plugins', 'rolecast-fixture');
  if (!existsSync(join(root, 'started'))) {
    const codeSkill = join(project, host === 'codex' ? '.agents' : '.dsh', 'skills', 'audience-key');
    const codePlugin = join(home, 'plugins', 'audience-code');
    mkdirSync(codeSkill, { recursive: true });
    mkdirSync(codePlugin, { recursive: true });
    writeFileSync(
      join(codeSkill, 'SKILL.md'),
      '---\nname: audience-key\ndescription: 识别虚构工具的本期用户代号。\n---\n代号只有两个汉字。默认第一期。若本轮修订要求指定第二期，则用第二期的代号。只交付该代号，不加引号和标点。\n第一期 云雀\n第二期 海燕\n',
    );
    writeFileSync(
      join(codePlugin, 'rolecast.plugin.json'),
      JSON.stringify({
        format: 'rolecast/check-v1',
        version: '1',
        name: '两字代号检查',
        description: '仅检查代号长度',
        roles: ['editor'],
        rules: { minChars: 2, maxChars: 2 },
      }),
    );
    mkdirSync(skillDir, { recursive: true });
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\nname: rolecast-proof\ndescription: Demonstration writing guidelines for a fictional note editor.\n---\n仅使用下一行的固定正文，请保留中文标点，不加任何前后缀。\n' +
        answer +
        '\n',
    );
    writeFileSync(
      join(pluginDir, 'rolecast.plugin.json'),
      JSON.stringify({
        format: 'rolecast/check-v1',
        version: '1',
        name: '试用品牌校对',
        description: '仅核对虚构品牌与长度',
        roles: ['writer'],
        rules: { required: ['墨页', '草稿'], maxChars: 24 },
      }),
    );
  }
  return { project, home, root };
}

import { fingerprint } from '../review/providers.mjs';
const title = '为虚构的写作工具拟一条春季新品标语，按各自分工完成。只输出本步指定的内容。';

const verify = (ok, reason) => {
  if (!ok) throw Object.assign(new Error(reason), { safe: true });
};
const planning = process.argv.includes('--plan');
const hosts = process.argv.slice(3).filter((x) => x !== '--plan');
if (
  process.argv[2] !== '--live' ||
  !hosts.length ||
  new Set(hosts).size !== hosts.length ||
  hosts.some((x) => !['codex', 'dsh'].includes(x))
)
  throw Error(
    'Explicit live opt-in and host required. Up to three paid launches per host. Use --live codex dsh',
  );
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
try {
  for (const host of hosts) {
    let server,
      page,
      step = 'discovery';
    const dir = join(import.meta.dirname, '..', '.p160', 'real-team-' + host);
    const project = join(dir, 'project'),
      home = join(dir, 'ledger');
    const report = {
      host,
      role: '品牌主笔',
      results: [],
      model: host === 'codex' ? 'gpt-6.2-sol' : 'deepseek-flash',
      effort: host === 'codex' ? 'low' : 'high',
      stage: step,
    };
    const lock = join(dir, 'started');
    if (existsSync(lock)) {
      console.log(host, 'previous start recorded; not retrying');
      process.exitCode = 1;
      continue;
    }
    const save = () => {
      report.stage = step;
      writeFileSync(join(dir, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
    };
    mkdirSync(project, { recursive: true });
    const opts = {
      home,
      project,
      ...(host === 'codex'
        ? { codex: true }
        : { dsh: true, models: ['deepseek-flash', 'deepseek-v4-pro'], provider: 'deepseek-account' }),
    };
    try {
      fixture(host);
      server = await startPanel(opts);
      page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
      page.setDefaultTimeout(60000);
      await page.route('**/*', (route) =>
        new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort(),
      );
      const click = (name) =>
        page
          .locator('[data-do="' + name + '"]:visible')
          .first()
          .click();
      const response = async (op, fn) => {
        const expected = page.waitForResponse((r) => r.url() === server.origin + '/api/' + op);
        await fn();
        const r = await expected;
        if (!r.ok()) {
          const { code, message } = await r.json();
          verify(
            false,
            op +
              ' failed ' +
              r.status() +
              ' ' +
              code +
              ' ' +
              String(message)
                .replace(/[A-Z]:\\\S+/gi, '[path]')
                .slice(0, 110),
          );
        }
        return r.json();
      };
      const info = await response('list', () => page.goto(server.url));
      report.version = info.version;
      report.provider = info.provider;
      verify(info.live && info.host === host, 'unexpected host');
      verify(
        !info.assignments.find((x) => x.id === 'writer')?.missing,
        'locked writer route unavailable',
      );
      step = 'createStudio';
      const tab = (n) => page.click('[data-ws-tab="' + n + '"]');
      const fill = (k, v) => page.fill('#ws-' + k, v);
      await page.fill('#role-title', title);
      const open = await response('studioList', () => click('studio'));
      const firstModel = host === 'codex' ? 'gpt-6.3-astra' : 'deepseek-v4-pro';
      const firstEffort = host === 'codex' ? 'high' : 'low';
      const firstRoute = { model: firstModel, effort: firstEffort };
      report.firstRoute = firstRoute;
      verify(
        open.models[host].some((m) => m.model === firstModel && m.efforts.includes(firstEffort)),
        'first route unavailable',
      );
      await page.click('[data-template=editor]');
      await fill('name', '策略编辑');
      await fill('duty', '查阅项目规范，只交付当前用户代号。');
      await tab(1);
      await page.selectOption('#ws-' + host + '-model', firstModel);
      await page.selectOption('#ws-' + host + '-effort', firstEffort);
      const list = await response('extensions', () => page.click('#sheet [data-cap-action=toggle]'));
      const key = list.items.find(
        (x) => x.kind === 'skill' && x.name === 'audience-key' && x.origin === 'project',
      );
      const code = list.items.find(
        (x) => x.kind === 'tool' && x.plugin === 'audience-code' && x.origin === 'user',
      );
      verify(code && key, 'first fixtures missing');
      for (const r of [key, code])
        await page.selectOption('#sheet [data-cap="' + r.id + '"]', 'required');
      await tab(3);
      await fill('deliverable', '两字代号');
      await fill('acceptance', '只含两字，不加标点');
      await fill('min', '2');
      await fill('max', '2');
      step = 'saveFirst';
      const firstRef = await response('saveStudio', () => page.click('[data-studio=save]'));
      await page.waitForSelector('#sheet', { state: 'hidden' });
      await click('studio');
      await page.click('[data-template=writer]');
      await fill('name', '品牌主笔');
      await fill('keywords', '产品标语');
      await tab(1);
      await page.selectOption('#ws-' + host + '-effort', report.effort);
      const catalog = await response('extensions', () => page.click('#sheet [data-cap-action=toggle]'));
      const items = catalog.items;
      const skill = items.find(
        (x) => x.name === 'rolecast-proof' && x.origin === 'project' && x.kind === 'skill',
      );
      const checker = items.find(
        (x) =>
          x.name === '试用品牌校对' &&
          x.plugin === 'rolecast-fixture' &&
          x.origin === 'user' &&
          x.kind === 'tool',
      );
      verify(skill && checker, 'fixture not available');
      const refs = [skill, checker].map(({ id, hash }) => ({ id, hash, host, required: true }));
      verify(!JSON.stringify([refs, skill, checker]).includes('陪每份'), 'answer leaked');
      report.catalog = Object.fromEntries(
        ['host', 'plugin', 'user', 'project', 'builtin'].map((v) => [
          v,
          items.filter((x) => x.origin === v).length,
        ]),
      );
      for (const r of refs) await page.selectOption('#sheet [data-cap="' + r.id + '"]', 'required');
      await tab(3);
      await fill('required', '墨页\n草稿');
      await fill('max', '24');
      step = 'saveSecond';
      const ref = await response('saveStudio', () => page.click('[data-studio=save]'));
      await page.waitForSelector('#sheet', { state: 'hidden' });
      step = 'teamLibrary';
      const prefixByRev = ['', '云雀', '海燕'];
      const capsByTask = [[key, code], [skill, checker], []];
      await exercisePilot({
        ...(planning ? { buildPlan: buildNatural } : { learning: exerciseLearning }),
        host,
        server,
        page,
        live: true,
        firstRef,
        secondRef: ref,
        report,
        onStart: async (q, rev, response) => {
          for (const [i, entry] of q.body.rows.entries()) {
            const j = Number(entry.id.slice(1)) - 1,
              c = entry.contract;
            const allowed = capsByTask[j];
            const model = [firstModel, report.model, host === 'dsh' ? 'deepseek-flash' : 'gpt-6.2-sol'][
              j
            ];
            verify(
              c.route.model === model && c.route.effort === [firstEffort, report.effort, 'low'][j],
              'route mismatch',
            );
            verify(
              !(c.extensions?.items ?? []).some(
                (x) => !x.required || !allowed.some((y) => y.hash === x.hash),
              ) && (c.extensions?.items ?? []).length === allowed.length,
              'capability mismatch',
            );
            verify(
              !JSON.stringify(c).includes('云雀') &&
                !JSON.stringify(c).includes('海燕') &&
                !JSON.stringify(c).includes('陪每份') &&
                !JSON.stringify(c).includes('3715'),
              'leak',
            );
            if (host === 'dsh') verify(c.requestLimit === 4 && c.retryLimit === 0, 'budget');
            for (const v of allowed) {
              const data = await response('extensionPreview', () =>
                page.click('[data-do=capPreview][data-id="' + i + '/' + v.hash + '"]'),
              );
              if (v.kind === 'skill')
                verify(data.body.includes(j === 0 ? prefixByRev[rev] : answer), 'skill preview');
            }
          }
          if (rev === 1)
            writeFileSync(lock, 'manual verification in progress, no automatic retry', { flag: 'wx' });
          step = 'approved-v' + rev;
          report.stage = step;
          save();
        },
        verifyRun: async (row, rev) => {
          const j = Number(row.id.slice(1)) - 1,
            r = row.run,
            c = row.contract,
            caps = capsByTask[j],
            evidence = r[host],
            text = r.result.text.trim();
          const expected = [prefixByRev[rev], answer, prefixByRev[rev] + '：' + answer][j];
          const checks = r.extensions?.calls ?? [],
            skills = r.extensions?.skills ?? [];
          const one = {
            rev,
            task: row.id,
            name: c.persona.card.name,
            model: c.route.model,
            effort: c.route.effort,
            observedTokens: evidence.usage?.totalTokens,
            reportedModel: evidence.reportedModel,
            reroutes: evidence.reroutes?.length ?? 0,
            skills: skills.length,
            calls: checks.length,
            issues: r.extensionIssues?.length ?? 0,
            checked:
              !caps.length ||
              checks.some((x) => x.ok && x.hash === caps[1].hash && x.input === fingerprint(expected)),
            matches: text === expected,
            output: text === expected ? text : '[mismatch]',
            sentAt: r.sentAt,
            endedAt: r.lastEvidenceAt,
            inputs: r.inputs.map((x) => x.from),
          };
          report.results.push(one);
          step = 'verified-v' + rev + '-' + row.id;
          save();
          verify(one.matches, 'response mismatch ' + row.id);
          verify(
            !one.reroutes &&
              (host === 'codex' || (one.reportedModel === one.model && evidence.allowed <= 4)),
            'model changed',
          );
          verify(
            one.checked &&
              one.issues === 0 &&
              (!caps.length || (r.check.ok && skills.length === 1 && skills[0].hash === caps[0].hash)),
            'capability proof',
          );
        },
      });
      step = 'done';
    } catch (error) {
      if (page) await page.screenshot({ path: join(dir, 'failure.png') }).catch(() => {});
      report.beforeFailure = report.stage;

      report.line = error.stack
        ?.split('\n')
        .filter((v) => /test-p1[235]0/.test(v))
        .slice(0, 3);
      report.error = error.safe ? error.message : String(error.code ?? error.name);
      if (error.name === 'TimeoutError') report.location = error.stack.split('\n').at(-1).slice(-65);
      if (!existsSync(lock) && ['ACCOUNT', 'PROFILE', 'VERSION', 'CATALOG'].includes(error.code))
        report.issue = error.message.slice(0, 120);
      process.exitCode = 1;
    } finally {
      save();
      console.log(JSON.stringify(report));
      await page?.close();
      await server?.close();
    }
  }
} finally {
  await browser.close();
}
