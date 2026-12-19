// 普通面板固定回执，禁止外部请求。不依赖练习答案。
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { practiceStore } from '../review/ledger.mjs';
import { startPanel } from '../review/server.mjs';
const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
);
const legacy = process.argv.includes('--legacy');
try {
  for (const host of ['codex', 'dsh'])
    for (const width of legacy ? [390] : [390, 1360]) {
      const ids = host === 'codex' ? ['721', '722', '723'] : ['751', '752', '753'];
      const line = (id) => id + '｜已提供｜重放检查共 3 项，失败 0 项';
      const full = ids.map(line).join('\n'),
        short = ids.slice(0, 2).map(line).join('\n');
      let raw;
      const calls = [],
        sent = [],
        errors = [];
      const server = await startPanel({
        [practiceStore]: (env, rec) => {
          sent.push(env.task);
          rec.result.text = env.task === 'B' ? raw : '本地摘要';
        },
      });
      const p = await browser.newPage({ viewport: { width, height: 850 } });
      p.setDefaultTimeout(6000);
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('**/*', (route) => {
        const u = new URL(route.request().url());
        if (u.origin !== server.origin) {
          errors.push(u.origin);
          return route.abort();
        }
        if (u.pathname.startsWith('/api/')) calls.push(u.pathname.slice(5));
        return route.continue();
      });
      const el = (k, id) =>
        p.locator('[data-do="' + k + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first();
      const press = (k, id) => el(k, id).press('Enter');
      const sheet = p.locator('#sheet');
      const close = () => sheet.waitFor({ state: 'hidden' });
      const api = (action, body) =>
        p.evaluate(
          async ([action, body]) => {
            const res = await fetch('/api/' + action, {
              method: 'POST',
              headers: {
                Authorization: 'Bearer ' + sessionStorage.rolecast,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(body),
            });
            return res.json();
          },
          [action, body],
        );
      const view = async () => api('view', { id: await p.evaluate(() => sessionStorage.activePlan) });
      const create = async (delivery) => {
        await press(sent.length ? 'new' : 'import');
        await p.selectOption('#choose-host', host);
        await p.fill(
          '#source',
          JSON.stringify({
            goal: '核验证据',
            tasks: [
              { id: 'A', title: '说明任务' },
              { id: 'B', title: '核对清单', delivery, acceptance: '须附编号 ' + ids.join('、') },
              { id: 'C', title: '汇总', dependsOn: ['A', 'B'], receiveFrom: [] },
              { id: 'M', title: '本人处理', method: 'manual', delivery },
            ],
          }),
        );
        await press('create');
        await close();
      };
      const decide = async (id) => {
        await press('accept', id);
        await el('doAccept').waitFor();
      };
      const run = async (id) => {
        await press('reviewTask', id);
        await press('confirmRun');
        await close();
      };
      try {
        await p.goto(server.url);
        await p.selectOption('#host', host);
        const spec = legacy
          ? { evidenceIds: { required: ids } }
          : { evidenceRecords: ids.map((id) => ({ id, mode: 'provide' })) };
        for (const tail of [
          '',
          '未附 ' + ids[2],
          '缺少 ' + ids[2],
          '应有编号清单 ' + ids.join('、'),
          line(ids[2]),
        ]) {
          raw = short + '\n' + tail;
          await create(spec);
          await run('B');
          await decide('B');
          const blocked = legacy ? !tail : raw !== full;
          assert.equal(await el('doAccept').isDisabled(), blocked, tail);
          const v = await view(),
            b = v.rows[1].run,
            m = v.rows[3];
          const scope = { id: v.id, rev: v.revision },
            target = { ...scope, run: b.id, resultHash: b.resultHash };
          const pass = { reason: 'pass', severe: false };
          assert.ok((await api('accept', { ...target, check: { ok: true } })).message);
          assert.ok((await api('assess', { ...target, rev: 0, feedback: pass })).message);
          if (blocked) {
            for (const action of ['accept', 'assess'])
              assert.equal(
                (await api(action, action === 'assess' ? { ...target, feedback: pass } : target)).code,
                'DELIVERY',
              );
          } else assert.equal((await api('accept', target)).state, 'accepted');
          const r = await api('manual', {
            ...scope,
            task: 'M',
            stamp: m.stamp,
            result: { type: 'accepted-facts', text: raw },
            ack: true,
          });
          assert.equal(blocked ? r.code : r.check.ok, blocked ? 'DELIVERY' : true);
          const after = await view();
          assert.equal(after.rows[1].state, blocked ? 'completed' : 'accepted');
          assert.equal(after.rows[2].waiting.includes('B'), blocked);
          assert.equal(after.runs.length, 1);
          assert.equal(after.approvals.length, 1);
          await press('close');
          await close();
          console.log(
            host,
            width,
            legacy ? '格式7' : '格式8',
            tail || '缺项',
            blocked ? '拦截' : '通过',
            after.rows[2].waiting,
          );
        }
        if (!legacy) {
          raw = short + '\n未附 ' + ids[2];
          const n = sent.length;
          await create(undefined);
          await run('A');
          await decide('A');
          await press('doAccept');
          await close();
          await press('reviewTask', 'B');
          await press('reviewEvidence', 'B');
          await p.locator('[data-provide]').press('Enter');
          assert.equal(await p.inputValue('[name=dc-provide]'), ids.join(' '));
          await p.check('[name=dc-recordReview]');
          await press('prepareRow');
          await el('save').waitFor();
          assert.match(await sheet.innerText(), /必须提供记录/);
          await press('save');
          await el('confirmRun').waitFor();
          assert.match(await sheet.innerText(), /必须提供记录/);
          await press('confirmRun');
          await close();
          await decide('B');
          assert.equal(await el('doAccept').isDisabled(), true);
          assert.match(await sheet.innerText(), /第 1 行/);
          await press('materials');
          assert.match(await sheet.innerText(), /受影响的下游 C/);
          await press('cancelMaterials');
          await press('materials');
          await press('returnWork');
          await close();
          await press('reviewTask', 'B');
          await el('confirmRun').waitFor();
          await p.locator('#ack').waitFor();
          assert.ok(
            await p
              .locator('.retry-consent')
              .evaluate(
                (e) =>
                  e.scrollWidth <= e.clientWidth + 2 &&
                  e.getBoundingClientRect().bottom <= innerHeight &&
                  e.scrollHeight <= e.clientHeight + 2,
              ),
          );
          assert.equal(await p.isChecked('#ack'), false);
          const before = calls.length;
          await press('confirmRun');
          assert.ok(await p.locator('#ack').evaluate((e) => e === document.activeElement));
          assert.equal(calls.slice(before).includes('confirm'), false);
          assert.deepEqual(sent.slice(n), ['A', 'B']);
          await p.locator('#ack').press('Space');
          await el('confirm').evaluate((e) => {
            e.click();
            e.click();
          });
          await close();
          const approved = await view();
          assert.equal(approved.approvals.length, 3);
          assert.equal(approved.runs.length, 2);
          raw = full;
          await el('start', 'B').evaluate((e) => {
            e.click();
            e.click();
          });
          await close();
          await decide('B');
          assert.equal(await p.isChecked('#record-ack'), false);
          await p.check('#record-ack');
          await press('doAccept');
          await close();
          await p.check('[data-pick=C]');
          await press('context', 'C');
          await p.check('[name=receive][value=B]');
          await press('previewContext');
          await press('save');
          await el('confirmRun').waitFor();
          assert.match(await sheet.innerText(), /C 等待 A、B，只接收 B/);
          assert.equal(await p.isChecked('[data-pick=C]'), true);
          const saved = await view();
          assert.equal(saved.runs.length, 3);
          assert.equal(saved.approvals.length, 3);
          assert.equal(saved.rows[2].permit, null);
          // Lose a successful confirmation response. Look up the existing grant without starting.
          await p.route(
            '**/api/confirm',
            async (route) => {
              await route.fetch();
              await route.abort();
            },
            { times: 1 },
          );
          await press('confirmRun');
          await p.getByText(/已查到原确认记录/).waitFor();
          assert.equal((await view()).approvals.length, 4);
          assert.deepEqual(sent.slice(n), ['A', 'B', 'B']);
          await press('refresh');
          await close();
          await press('start', 'C');
          await close();
          await el('accept', 'C').waitFor();
          const final = await view();
          assert.deepEqual(
            final.rows[2].run.inputs.map((x) => [x.from, x.hash]),
            [['B', final.rows[1].run.resultHash]],
          );
          assert.deepEqual(sent.slice(n), ['A', 'B', 'B', 'C']);
          await create({ ...spec, recordReview: true });
          // Editing an unselected card preserves other explicit selections without opening a review.
          await p.check('[data-pick=A]');
          await press('context', 'C');
          await p.check('[name=receive][value=B]');
          await press('previewContext');
          await press('save');
          await close();
          assert.equal(await p.isChecked('[data-pick=A]'), true);
          assert.equal(await p.isChecked('[data-pick=C]'), false);
          assert.equal((await view()).approvals.length, 0);
          await press('manual', 'M');
          await p.fill('#manual-text', short);
          assert.equal(await el('doManual').isDisabled(), true);
          await p.fill('#manual-text', full);
          await p.check('#record-ack');
          await p.check('#manual-ack');
          await press('doManual');
          await close();
          assert.equal((await view()).rows[3].state, 'accepted');
          console.log(
            'PASS',
            host,
            width,
            '键盘补交、仅确认、连点、复核、交接保存后继续、丢包查原许可，实际来源 B，人工核验',
          );
        }
        assert.deepEqual(errors, []);
      } catch (e) {
        console.error(errors, calls.slice(-10), (await p.innerText('body')).slice(-420));
        throw e;
      } finally {
        await p.close();
        await server.close();
      }
    }
} finally {
  await browser.close();
}
