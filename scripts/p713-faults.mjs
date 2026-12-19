import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { summarizeStudy } from '../panel/study.mjs';
export const faultMode = process.argv.find((s) => s.startsWith('--fault='))?.slice(8);
export async function faultClick(p, host, lab, key) {
  const kind = { save: 'revise', returnWork: 'assess', doAccept: 'assess' }[key];
  const stopped = faultMode === 'stop';
  const mode = stopped ? 'view' : faultMode;
  const lost = mode === 'write' || mode === 'lookup';
  const requests = [];
  let writes = 0,
    interrupted = false,
    commits = 0,
    checks = 0;
  const rule = '**/api/**';
  const hook = async (route) => {
    const url = new URL(route.request().url());
    assert.equal(url.origin, new URL(p.url()).origin);
    const call = url.pathname.split('/').at(-1);
    requests.push(call);
    if (call === kind) {
      writes++;
      const response = await route.fetch();
      assert.ok(response.ok(), await response.text());
      commits++;
      if (lost) return route.abort();
      return route.fulfill({ response });
    }
    if (!interrupted && call === mode) {
      interrupted = true;
      return route.abort();
    }
    if (mode === 'view' && interrupted && call === 'lookup') {
      // Lost read, then an out-of-date tab. Only the third read matches this operation.
      checks++;
      if (checks === 1) return route.abort();
      if (checks === 2) {
        const response = await route.fetch();
        const state = await response.json();
        return route.fulfill({ json: { ...state, revision: state.revision + 1 } });
      }
    }
    return route.fallback();
  };
  await p.route(rule, hook);
  try {
    await p.locator('#sheet [data-do=' + key + ']:visible').evaluate((b) => {
      b.click();
      b.click();
    });
    if (mode !== 'write') {
      const retry = p.locator('[data-do=lookupWrite]');
      await retry.waitFor();
      assert.match(await p.innerText('#sheet'), lost ? /尚未确认/ : /写入已确认/);
      assert.equal(await p.locator('#sheet [data-do=' + key + ']:visible').count(), 0);
      assert.ok(interrupted);
      if (stopped) {
        await p.locator('#sheet [data-learn=stop]').click();
        await p.locator('#current-report h1').waitFor();
        const pending = p.waitForEvent('download');
        await p.locator('[data-learn=export]').click();
        const path = await (await pending).path(),
          data = JSON.parse(await readFile(path, 'utf8'));
        const report = summarizeStudy(data);
        const last = report.rounds.at(-1);
        assert.equal(last.activeMs, null);
        assert.equal(last.done, false);
        assert.deepEqual(last.refresh, { failed: 1, restored: 0 });
        assert.deepEqual(
          report,
          JSON.parse(
            execFileSync(process.execPath, ['bin/agent-rolecast.mjs', 'compare', path], {
              encoding: 'utf8',
              windowsHide: true,
            }),
          ),
        );
        await p.setInputFiles('#read-sheet', path);
        await p.waitForFunction(() =>
          document.querySelector('#read-status').innerText.includes('与本次记录一致'),
        );
      } else {
        if (mode === 'view') {
          for (const text of ['暂时无法读取原记录', '当前版本或处置与原记录不一致']) {
            const prior = await retry.elementHandle();
            await retry.click();
            await p.waitForFunction((el) => !el.isConnected, prior);
            await retry.waitFor();
            assert.ok((await p.innerText('#sheet')).includes(text));
            assert.equal(await p.locator('#sheet [data-do=confirmRun]:visible').count(), 0);
          }
        }
        await retry.evaluate((b) => {
          b.click();
          b.click();
        });
      }
    }
    if (!stopped) {
      if (key === 'save') await p.locator('#sheet [data-do=confirmRun]').waitFor();
      else await p.locator('#sheet').waitFor({ state: 'hidden' });
    }
    if (mode === 'view' && !stopped) assert.equal(checks, 3);
    assert.equal(writes, 1);
    assert.equal(commits, 1);
    assert.equal(requests.filter((x) => ['confirm', 'start', 'revise', 'assess'].includes(x)).length, 1);
    console.log(
      'PASS 故障',
      host,
      lab ? '练习' : '普通',
      key,
      faultMode,
      requests.join('→'),
      '成功写入',
      commits,
    );
  } finally {
    await p.unroute(rule, hook);
  }
}
