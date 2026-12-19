#!/usr/bin/env node
import { readFileSync } from 'node:fs';

if (process.argv.length === 3 && ['--version', '-v'].includes(process.argv[2])) {
  console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
} else if (process.argv[2] !== 'check') {
  try {
    if (process.argv[2] === 'verify-delivery') {
      const { checkDelivery } = await import('../dist/planner/index.js');
      const { readJSON } = await import('../review/contract.mjs');
      const [, , , file, target] = process.argv;
      if (!file || !target || process.argv.length !== 5)
        throw Error('用法 verify-delivery 规范.json 原稿.txt');
      const spec = readJSON(readFileSync(file, 'utf8'));
      const result = checkDelivery(spec.delivery ?? spec, readFileSync(target, 'utf8'));
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exitCode = 1;
    } else if (process.argv[2] === 'doctor')
      await (await import('./doctor.mjs')).doctor(process.argv.slice(3));
    else if (process.argv[2] === 'evaluate')
      await (await import('./evaluate.mjs')).evaluate(process.argv.slice(3));
    else if (process.argv[2] === 'ledger')
      await (await import('./ledger.mjs')).ledgerCommand(process.argv.slice(3));
    else if (process.argv[2] === 'compare')
      await (await import('./compare.mjs')).compareTrials(process.argv.slice(3));
    else if (process.argv[2] === 'panel')
      await (await import('../review/server.mjs')).launch(process.argv.slice(3));
    else if (process.argv[2] === 'mcp')
      await (await import('../codex/mcp.mjs')).serveMCP(process.argv.slice(3));
    else if (['codex-doctor', 'codex-bundle'].includes(process.argv[2]))
      await (await import('../codex/plugin.mjs')).pluginCommand(process.argv[2], process.argv.slice(3));
    else
      (await import('./planner.mjs')).run(process.argv.slice(2).map((s) => (s === '-h' ? '--help' : s)));
  } catch (e) {
    console.error('agent-rolecast · ' + e.message);
    process.exitCode = 2;
  }
} else {
  try {
    const { compare, pin } = await import('../dist/index.js');
    const input = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    const result = compare(pin(input.approved), input.observed);
    console.log(JSON.stringify(result));
    if (result.decision !== 'allow') process.exitCode = 1;
  } catch {
    console.error('Invalid input or unresolved approval.');
    process.exitCode = 2;
  }
}
