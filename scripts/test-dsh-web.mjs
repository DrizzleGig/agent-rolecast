// Installed DSH Web + local Rolecast panel. Every model endpoint is a fixture.
import { chromium } from 'playwright-core';
import { mkdir, writeFile, readFile, cp } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { isolated, command, repo } from '../p0/process.mjs';
import { bin, env, runtime } from '../p0/dsh.mjs';
import { lab } from '../p0/wire.mjs';
import { pathToFileURL } from 'node:url';
const withBeat = process.argv.includes('--beat');
if (withBeat && !(await import('node:fs')).existsSync(join(repo, '..', 'agent-beat', 'package.json'))) {
  console.log('SKIP 未找到相邻 Agent Beat，未验证 DSH 联用');
  process.exit(0);
}
const source = process.argv.includes('--installed')
  ? join(repo, '.p120', 'package-smoke', 'node_modules', 'agent-rolecast')
  : repo;
const { startPanel } = await import(pathToFileURL(join(source, 'review', 'server.mjs')));
const { version } = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));

await isolated('p4web', async (ctx) =>
  lab(
    'messages',
    async ({ rec, body, headers }) => {
      rec.session = headers['x-deepseek-harness-session-id'];
      rec.source = body.tools?.length ? 'ordinary' : 'managed';
      return { replyModel: rec.model, text: body.tools?.length ? 'P4 ordinary' : 'P4 child' };
    },
    async (url, requests) => {
      env(ctx, url);
      const home = (ctx.env.ROLECAST_HOME = join(ctx.home, 'rolecast'));
      const testHome = ctx.env.DSH_HOME;
      const { CapabilityRegistry } = await import(
        pathToFileURL(join(source, 'review', 'capabilities.mjs'))
      );
      const { identity } = await import(pathToFileURL(join(source, 'review', 'storage.mjs')));
      const directory = new CapabilityRegistry(
        { home, project: ctx.cwd, dshHome: testHome, agentsHome: join(ctx.home, 'agents') },
        home,
        identity(ctx.cwd, 'rolecast-bindings-v1').scope,
        'dsh',
      );
      const { id, hash } = (await directory.scan('dsh')).items.find((x) => x.name === '短文案检查');
      directory.save({ host: 'dsh', role: 'writer', refs: [{ id, hash, host: 'dsh', required: true }] });
      const profile = 'rolecast-web';
      const init = await command(
        runtime,
        [bin, '--profile', profile, '--from-default-profile', 'web', '--dump-config'],
        ctx,
      );
      assert.equal(init.code, 0);
      const dir = join(testHome, 'profiles', profile),
        mod = join(dir, 'node_modules', 'agent-rolecast');
      await mkdir(mod, { recursive: true });
      for (const f of ['package.json', 'dist', 'bin', 'codex', 'dsh', 'review', 'panel'])
        await cp(join(source, f), join(mod, f), { recursive: true });
      const file = join(dir, 'package.json'),
        pkg = JSON.parse(await readFile(file));
      pkg.dependencies = { ...pkg.dependencies, 'agent-rolecast': version };
      let beatPatch = '';
      if (withBeat) {
        const beat = join(repo, '..', 'agent-beat'),
          dest = join(dir, 'node_modules', 'agent-beat');
        await mkdir(dest, { recursive: true });
        for (const f of ['package.json', 'src', 'dsh', 'skills', 'bin', 'locale', 'icon.svg'])
          await cp(join(beat, f), join(dest, f), { recursive: true });
        pkg.dependencies['agent-beat'] = JSON.parse(
          await readFile(join(dest, 'package.json'), 'utf8'),
        ).version;
        beatPatch = await readFile(join(dest, 'dsh', 'cordis.patch.yml'), 'utf8');
      }
      await writeFile(file, JSON.stringify(pkg));
      await writeFile(
        join(dir, 'cordis.patch.yml'),
        [
          '- id: ui-settings-general',
          '  config:',
          '    welcomeNoticeVersion: 2026-09-28.1',
          '- id: session-title-llm',
          '  disabled: true',
          beatPatch,
          await readFile(join(mod, 'dsh', 'cordis.patch.yml'), 'utf8'),
        ].join('\n'),
      );
      const workspaceId = randomUUID(),
        now = new Date().toISOString();
      await mkdir(join(testHome, 'storages'), { recursive: true });
      await writeFile(
        join(testHome, 'storages', 'workspace.json'),
        JSON.stringify({
          unit: { name: 'workspace', version: 2 },
          global: {
            initialized: true,
            workspaceIds: [workspaceId],
            archivedSessionIds: [],
            pinnedSessionIds: [],
            defaultWorkspaceId: workspaceId,
          },
          tables: {
            workspaces: {
              [workspaceId]: {
                path: ctx.cwd,
                title: 'Rolecast Lab',
                sessionIds: [],
                createdAt: now,
                updatedAt: now,
              },
            },
          },
        }),
      );
      const child = spawn(
        runtime,
        [bin, '--profile', profile, '--no-open', '--host', '127.0.0.1', '--port', '0'],
        { env: ctx.env, cwd: ctx.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let out = '',
        err = '',
        browser,
        panel,
        web,
        p;
      const errors = [];
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err = (err + d).slice(-900)));
      try {
        for (let i = 0; i < 160 && !out.match(/dsh web:\s*http/) && child.exitCode === null; i++)
          await delay(150);
        const webUrl = out.match(/dsh web:\s*(http:\/\/127\.0\.0\.1:\d+\/\S+)/)?.[1];
        assert.ok(webUrl, 'web failed');
        browser = await chromium.launch(
          process.env.BROWSER_BIN
            ? { executablePath: process.env.BROWSER_BIN, headless: true }
            : { channel: 'msedge', headless: true },
        );
        web = await browser.newPage({ viewport: { width: 1460, height: 912 }, locale: 'zh-CN' });
        web.on('pageerror', (e) => errors.push(e.message));
        web.on('console', (m) => {
          if (m.type() === 'error') errors.push(m.text().slice(0, 170));
        });
        web.setDefaultTimeout(6500);
        // Cold DSH Web + two local bundles can take longer than an individual UI action.
        await web.goto(webUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        for (let i = 0; i < 90; i++) {
          const button = web.getByText('继续', { exact: true }).first();
          if (await button.isVisible()) {
            await button.click();
            continue;
          }
          if (await web.locator('[contenteditable="true"]').first().isVisible()) break;
          await delay(160);
        }
        await web.locator('[contenteditable="true"]').first().click();
        await web.keyboard.insertText('ordinary');
        await web.locator('button[aria-label="发送消息"]').click();
        await web.getByText('P4 ordinary').first().waitFor();
        const open = async (label) => {
          await web.locator('button,[role="button"],[title]').evaluateAll((a, q) => {
            const target = a.find(
              (e) =>
                e.getClientRects().length &&
                [e.title, e.getAttribute('aria-label'), e.innerText?.trim()].some((v) => v?.includes(q)),
            );
            if (!target) throw Error(q);
            target.click();
          }, label);
        };
        await open('打开右侧边栏');
        await delay(500);
        if (withBeat) {
          await open('Agent Beat');
          await web.locator('.ab-workbench').first().waitFor();
          console.log('PASS Agent Beat mounted');
          await delay(450);
          await open('分栏');
          await delay(450);
        }
        await open('Agent Rolecast');
        const side = web.locator('.rc-pane');
        await side.getByLabel('描述任务').fill('检查本次变更');
        await side.getByLabel('负责身份').selectOption('team/review');
        await side.getByText(/变更分析 · 工程师/).waitFor();
        await side.getByText(/独立复核 · 审阅员/).waitFor();
        await side.getByText('提交到待审草稿').click();
        await side.getByText(/draft\/studio-reviewer-s2@1/).waitFor();
        assert.equal(requests.length, 1);
        console.log('PASS DSH team preset, two member routes and draft without dispatch');
        await side.getByLabel('描述任务').fill('写一段文案');
        await side.getByLabel('负责身份').selectOption('writer');
        await side.getByText(/deepseek-flash · low · 已锁定/).waitFor();
        await side.getByText('提交到待审草稿').click();
        await side.getByText(/draft\/writer@1/).waitFor();
        assert.equal(requests.length, 1);
        await side.getByText(/已绑定 1 项能力，待核对/).waitFor();
        console.log('PASS DSH locked writer and bound checker submitted without dispatch');
        await side.getByText('自定义多项', { exact: true }).click();
        await side.getByLabel('工作目标').fill('验证 DSH 草稿');
        await side.getByLabel('推荐倾向').selectOption('speed');
        await side.getByLabel('要做什么').fill('编写说明');
        await side.getByText('添加任务', { exact: true }).click();
        await side.getByLabel('要做什么').last().fill('撰写公告');
        await side.getByText('提交到待审草稿').click();
        await side.getByText(/已提交 · 尚未批准/).waitFor();
        await side.getByText('人设', { exact: true }).last().click();
        await side.getByText(/人设工作室/).waitFor();
        await side.getByText('分工', { exact: true }).click();
        assert.equal(requests.length, 1);
        console.log('PASS ordinary DSH session and owner sidebar');
        panel = await startPanel({
          home,
          project: ctx.cwd,
          dsh: true,
          provider: 'deepseek-official',
          models: ['deepseek-flash'],
          fixture: { url },
          capabilityOptions: { dshHome: testHome, agentsHome: join(ctx.home, 'agents') },
        });
        p = await browser.newPage({ viewport: { width: 1330, height: 900 } });
        p.setDefaultTimeout(10000);
        p.on('pageerror', (e) => errors.push(e.message));
        await p.goto(panel.url);
        const click = (action, id) =>
          p
            .locator('[data-do="' + action + '"]' + (id ? '[data-id="' + id + '"]' : ''))
            .first()
            .click();
        await click('inbox');
        await click('proposal');
        assert.equal(await p.locator('#choose-host').inputValue(), 'dsh');
        assert.equal(JSON.parse(await p.locator('#source').inputValue()).preference, 'speed');
        assert.equal(await p.locator('#retry-limit').inputValue(), '0');
        await p.locator('#limit').fill('2');
        await click('create');
        await click('budget');
        await p.locator('#budget-requests').fill('2');
        await click('budgetPreview');
        await click('save');
        await p.locator('[data-pick="T1"]').check();
        await p.locator('[data-pick="T2"]').check();
        await click('review');
        await p.locator('#ack-live').check();
        assert.equal(requests.length, 1);
        await click('confirmRun');
        await p.locator('#sheet').waitFor({ state: 'hidden' });
        await web.locator('[contenteditable="true"]').first().click();
        await web.keyboard.insertText('ordinary in parallel');
        await web.locator('button[aria-label="发送消息"]').click();
        await p.locator('[data-do="accept"]').nth(1).waitFor({ timeout: 30000 });
        assert.equal(requests.length, 4);
        assert.equal(requests.filter((r) => r.source === 'ordinary').length, 2);
        assert.equal(requests.filter((r) => r.session === requests[0].session).length, 2);
        assert.equal(new Set(requests.map((r) => r.session)).size, 3);
        await click('tab', 'stats');
        await p.getByText('剩余 0 次方案请求').first().waitFor();
        await p.getByText('220', { exact: true }).first().waitFor();
        await click('tab', 'runs');
        await p.locator('details summary').first().click();
        await p.getByText('出站前参数', { exact: true }).first().waitFor();
        await side.getByText('记录', { exact: true }).click();
        await side
          .getByText(/^查看 /)
          .first()
          .click();
        await side
          .getByText(/放行 1 次/)
          .nth(1)
          .waitFor();
        assert.equal(errors.filter((e) => e.includes('rolecast')).length, 0);
        console.log('PASS paired panel, explicit approval, per-request audit, sidebar status');
      } catch (e) {
        const redact = (s) =>
          s.replace(/https?:\/\/\S+/g, '[url]').replace(/token=[^\s&]+/gi, '[redacted]');
        console.log(redact(err), redact(errors.slice(-3).join(' ')));
        for (const page of [web, p])
          if (page) console.log(redact((await page.locator('body').innerText()).slice(-430)));
        throw Error(redact(e.message.slice(0, 390)));
      } finally {
        await browser?.close();
        await panel?.close();
        if (child.exitCode === null) {
          const done = once(child, 'close');
          child.kill();
          await done;
        }
      }
    },
  ),
);
