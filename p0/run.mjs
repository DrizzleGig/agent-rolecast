import { writeFile, mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { summarize, summarizeReceipts } from '../dist/index.js';
import { command, isolated, repo } from './process.mjs';
import { exe, cli } from './codex.mjs';
import { runtime, bin, env, dsh } from './dsh.mjs';
import { codexCases, dshCases, checkCase } from './cases.mjs';

const suites = { codex: codexCases, dsh: dshCases };
const [filter, ...extra] = process.argv.slice(2);
if (filter && !Object.hasOwn(suites, filter)) throw Error('Choose codex or dsh');
const roots = filter ? [filter] : Object.keys(suites);
const out =
  process.env.ROLECAST_CANDIDATE === '0.7.13'
    ? join(repo, '.p713', 'p0-results')
    : join(repo, '.p0', 'results');
await mkdir(out, { recursive: true });
const runId = randomUUID();
const reports = {};
const work = [];
for (const host of roots) {
  const version = await isolated('version', async (ctx) => {
    const codex = host === 'codex';
    if (!codex) env(ctx, 'http://127.0.0.1:1');
    const result = await command(codex ? exe : runtime, codex ? ['--version'] : [bin, '--version'], ctx);
    if (result.code !== 0) throw Error('Cannot probe ' + host + ' version');
    return result.stdout.trim();
  });
  console.log(host, version);
  reports[host] = {
    runId,
    host,
    version,
    platform: process.platform,
    node: process.version,
    time: new Date().toISOString(),
    scope: 'Isolated loopback HTTP and synthetic tasks only. No proof of provider internals.',
    keySets: [],
    cases: [],
  };
  for (const test of suites[host]) {
    if (extra.length && !extra.some((prefix) => test.id.startsWith(prefix))) continue;
    const index = reports[host].cases.push(null) - 1;
    work.push({ host, test, index });
  }
}
if (!work.length) throw Error('No matching cases');

let failures = 0;
async function worker() {
  while (work.length) {
    const { host, test, index } = work.shift();
    const report = reports[host];
    const { id, options, run } = test;
    try {
      const result = await run(options);
      const { expected, target } = checkCase(test, result);
      const observed = summarize(expected, target, target.length);
      const hookReceipts =
        run === cli
          ? summarizeReceipts(
              expected,
              result.events
                .filter(
                  (e) =>
                    e.event === 'PostModelRequest' &&
                    (options.single || result.spawned.includes(e.thread)),
                )
                .map((e) => ({ id: e.id, observed: { model: e.model, effort: e.effort } })),
              target.length,
            )
          : undefined;
      const rows = result.events.map(({ keys, ...e }) => {
        if (keys) {
          const tag = keys.join(',');
          if (!report.keySets.includes(tag)) report.keySets.push(tag);
          e.keySet = report.keySets.indexOf(tag);
        }
        return e;
      });
      // IDs are synthetic. Map to short per-case labels, preserving equality across sources.
      const ids = new Map();
      const snapshot = {
        id,
        entry: run === cli ? 'codex exec' : run === dsh ? 'dsh headless' : 'codex app-server',
        options,
        expected,
        wire: { sequence: target.map((x) => x.seq), ...observed },
        hookReceipts,
        ...result,
        events: rows,
      };
      report.cases[index] = JSON.parse(
        JSON.stringify(snapshot, (k, v) => {
          if (typeof v !== 'string' || !/^(?:session-)?[0-9a-f-]{36}$/i.test(v)) return v;
          if (!ids.has(v)) ids.set(v, 'id' + (ids.size + 1));
          return ids.get(v);
        }),
      );
      console.log('PASS', id, 'target', target.length, 'all', result.received.length);
    } catch (error) {
      failures++;
      console.error('FAIL', id, error.message?.slice(0, 300), error.actual, error.expected);
      process.exitCode = 1;
    }
  }
}
await Promise.all(Array.from({ length: 3 }, worker));
for (const report of Object.values(reports)) {
  if (!report.cases.length || report.cases.includes(null)) continue;
  const file = 'p0-' + report.host + (extra.length ? '-subset' : '') + '.json';
  await writeFile(join(out, file), JSON.stringify(report, null, 2) + '\n');
  console.log('Verified', report.cases.length, 'cases in', file);
}
if (failures) console.error(failures, 'case(s) failed. Incomplete reports not written.');
