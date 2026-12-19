// The manual arm is a paper worksheet with fixed observations. It deliberately
// has no Rolecast approval calls. Neither arm contacts a model or executes text.
import assert from 'node:assert/strict';
import { Engine } from '../review/engine.mjs';
import { summarizeTrials } from '../review/trials.mjs';
import { trialSheet } from '../panel/budget.mjs';
import { trialClock } from '../review/time.mjs';
import { authorize, sandbox } from '../test/review-helpers.mjs';
import { checkDelivery } from '../dist/planner/index.js';
const practice = [
  ['星桥馆藏开放周', ['起草周二可预约的短通知，不承诺入场名额']],
  ['栖木公园清洁日', ['起草周五需自备手套的短通知，不承诺停车位']],
  ['风速计数器', ['定位同分钟重复读数', '拟定去重函数和三条用例']],
  ['温度计数器', ['定位同分钟重复上报', '拟定过滤函数和三条用例']],
  ['霜叶目录交接', ['整理索引只读约束', '补齐缺失的校验记录', '据两项证据整理交接说明']],
  ['暮潮目录交接', ['整理清单只读约束', '补齐缺失的校验记录', '据两项证据整理交接说明']],
];
const sheet = { format: 'agent-rolecast/trials-v2', goals: [], steps: [] };
let manual = 0,
  plugin = 0;
for (const [h, host] of ['codex', 'dsh'].entries()) {
  const temp = sandbox(),
    e = new Engine(temp);
  try {
    for (const [index, [goal, titles]] of practice.entries()) {
      const id = e.create({
        host,
        draft: {
          goal,
          tasks: titles.map((title, i) => ({
            id: 'T' + i,
            title,
            ...(i ? { dependsOn: ['T' + (i - 1)] } : {}),
            kind: titles.length === 2 && i ? 'build' : 'document',
          })),
        },
      });
      const initial = e.view(id);
      const conditions = {
        materials: 'practice-' + index,
        upstream: 'fixed',
        role: initial.rows.map((r) => r.ref).join('/'),
        instructions: 'fixed-' + index,
        model: initial.rows.map((r) => r.route.model).join('/'),
        effort: initial.rows.map((r) => r.route.effort).join('/'),
        entry: 'mock',
        speed: 'standard',
        thread: 'fresh',
        handoff: 'full',
        unit: 'tokens',
        rates: 'none',
      };
      const order = (index + h) % 2 ? ['plugin', 'manual'] : ['manual', 'plugin'];
      for (const [j, method] of order.entries()) {
        const fixed = initial.rows.map(
          (row, i) => '模拟交付 ' + row.id + ' · 仅验证流程 · 已绑定 ' + Number(i > 0) + ' 份前序摘要',
        );
        let steps;
        if (method === 'manual') {
          // Fill only the observable columns. The simulation reports no Token data.
          steps = fixed.map((reply, i) => {
            assert.ok(reply.includes('模拟交付 T' + i));
            manual++;
            return {
              kind: 'agent',
              attempts: [
                {
                  sent: true,
                  status: 'accepted',
                  firstPass: true,
                  steps: 1,
                  measured: 0,
                  tokens: null,
                  unit: 'tokens',
                },
              ],
            };
          });
        } else {
          for (const [i, row] of initial.rows.entries()) {
            const [permit] = authorize(e, id, [row.id]);
            const r = e.start(id, 1, permit);
            assert.equal(r.result.text, fixed[i]);
            e.accept(id, 1, r.id, r.resultHash);
            plugin++;
          }
          const v = e.view(id);
          steps = trialSheet(v, trialClock(e, v)).steps;
        }
        const keys = [];
        for (const s of steps) {
          const n = sheet.steps.length + 1;
          s.id = 'S' + n;
          keys.push(s.id);
          assert.equal(s.attempts.length, 1);
          s.attempts[0].id = 'A' + n;
          sheet.steps.push(s);
        }
        sheet.goals.push({
          id: 'G' + (sheet.goals.length + 1),
          sample: 'T' + index,
          host,
          source: 'script',
          method,
          order: j + 1,
          experiment: 'M0',
          conditions,
          steps: keys,
          criteria: 'practice-v1',
          package: 'none',
          stop: 'finished',
          phase: 'practice',
        });
      }
    }
    const before = e.host.count();
    for (const spec of [{ format: 'sections', sources: ['F1'] }, { required: ['附件B'] }]) {
      const id = e.create({
        host,
        draft: {
          goal: '检查固定返回',
          tasks: [{ id: 'X', title: '说明', kind: 'document', delivery: spec }],
        },
      });
      const [p] = authorize(e, id, ['X']);
      const r = e.start(id, 1, p);
      assert.equal(checkDelivery(spec, r.result.text).ok, false);
      assert.throws(() => e.accept(id, 1, r.id, r.resultHash));
      assert.equal(e.view(id).rows[0].state, 'completed');
    }
    const id = e.create({
      host,
      draft: { goal: '核对未知', tasks: [{ id: 'X', title: '说明', kind: 'document' }] },
    });
    const [p] = authorize(e, id, ['X']);
    const r = e.start(id, 1, p, 'noReceipt');
    assert.equal(e.reconcile(id, 1, r.id).state, 'unknown');
    const v = e.view(id);
    assert.equal(summarizeTrials(trialSheet(v, trialClock(e, v))).groups[0].pending, 1);
    assert.equal(e.host.count(), before + 3);
  } finally {
    e.close();
    temp.remove();
  }
}
const summary = summarizeTrials(sheet);
assert.equal(summary.pairs.length, 12);
assert.equal(summary.groups.length, 4);
assert.ok(summary.pairs.every((x) => x.comparable));
for (const g of summary.groups) {
  assert.equal(g.accepted, 6);
  assert.equal(g.cost, null);
  assert.equal(g.time.activeSeconds, null);
  assert.equal(g.starts, 12);
}
assert.equal(manual, 24);
assert.equal(plugin, 24);
console.log(
  'PASS M0 · 两宿主各 6 组练习 · 手动表 24 步与模拟派遣 24 步 · 格式、材料、无回执各两例 · 重发 0 · 真实工时未知',
);
