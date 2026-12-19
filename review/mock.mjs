// Separate durable receiver. It never opens a network connection, executes a script or reads project material.
import { join } from 'node:path';
import { connect, transact } from './storage.mjs';
import { digest, ensure } from './contract.mjs';
export const scenarios = [
  'normal',
  'afterClaim',
  'beforeSend',
  'lostReceipt',
  'noReceipt',
  'late',
  'interruptible',
  'unavailable',
  'overridden',
  'rerouted',
  'modelChanged',
  'missing',
  'twoRequests',
];
export class MockHost {
  constructor(dir, scope, exercise) {
    if (exercise) ensure(dir === null, 'SCOPE', '练习只使用内存回执');
    this.exercise = exercise;
    this.db = connect(
      exercise ? ':memory:' : join(dir, 'mock.sqlite'),
      scope,
      `
     CREATE TABLE IF NOT EXISTS deliveries(id TEXT PRIMARY KEY,stamp TEXT,signature TEXT,scenario TEXT,receipt TEXT) STRICT;
   `,
    );
  }
  count() {
    return this.db.prepare('SELECT COUNT(*) n FROM deliveries').get().n;
  }
  check(scope) {
    ensure(!this.db.prepare('PRAGMA query_only').get().query_only, 'STORAGE', '模拟接收端已进入只读模式');
    const binding = this.db.prepare('SELECT * FROM binding WHERE slot=1').get();
    ensure(binding?.version === 1 && binding.scope === scope, 'BINDING', '模拟接收端与工作区不符');
    this.db.prepare('SELECT id FROM deliveries LIMIT 1').get();
  }
  lookup(id) {
    const saved = this.db.prepare('SELECT * FROM deliveries WHERE id=?').get(id);
    return saved?.receipt ? JSON.parse(saved.receipt) : null;
  }
  prepare(envelope, scenario) {
    const proposed = structuredClone(envelope);
    if (proposed.route && scenario === 'unavailable') return null;
    if (proposed.route && scenario === 'overridden')
      proposed.route.effort = proposed.route.effort === 'max' ? 'low' : 'max';
    return proposed;
  }
  send(envelope, scenario) {
    const { id, stamp, route, task, inputs, mode, speed, method } = envelope;
    ensure(
      mode === 'mock-only' && speed === 'standard' && ['agent', 'script'].includes(method),
      'SCOPE',
      '模拟器不接受该操作',
    );
    const signature = digest(envelope);
    return transact(this.db, () => {
      const previous = this.db.prepare('SELECT * FROM deliveries WHERE id=?').get(id);
      if (previous) {
        ensure(previous.signature === signature, 'CONFLICT', '同一运行编号的内容不同');
        return this.lookup(id);
      }
      let receipt = null;
      if (scenario !== 'noReceipt') {
        const state = ['late', 'interruptible'].includes(scenario) ? 'running' : 'completed';
        const count = method === 'script' ? 0 : scenario === 'twoRequests' ? 2 : 1;
        const events = Array.from({ length: count }, (_, i) => ({
          host: 'mock',
          session: id,
          sourceId: 'request-' + (i + 1),
          sequence: i + 1,
          kind: i === 0 ? 'initial' : 'retry',
          provider: route.provider,
          model: scenario === 'modelChanged' ? 'other-model' : route.model,
          effort:
            scenario === 'missing'
              ? null
              : scenario === 'rerouted'
                ? route.effort === 'max'
                  ? 'low'
                  : 'max'
                : route.effort,
          speed,
          units: 10 + i,
        }));
        receipt = {
          id,
          stamp,
          signature,
          state,
          events,
          total: events.length,
          result: {
            type: 'accepted-facts',
            text: '模拟交付 ' + task + ' · 仅验证流程 · 已绑定 ' + inputs.length + ' 份前序摘要',
          },
        };
      }
      if (this.exercise && receipt) this.exercise(envelope, receipt);
      this.db
        .prepare('INSERT INTO deliveries VALUES(?,?,?,?,?)')
        .run(id, stamp, signature, scenario, receipt ? JSON.stringify(receipt) : null);
      return receipt;
    });
  }
  reconcile(id, stop) {
    return transact(this.db, () => {
      const current = this.lookup(id);
      if (!current || current.state !== 'running') return current;
      const row = this.db.prepare('SELECT scenario FROM deliveries WHERE id=?').get(id);
      if (stop) {
        current.state = row.scenario === 'late' ? 'completed' : 'stopped';
        this.db.prepare('UPDATE deliveries SET receipt=? WHERE id=?').run(JSON.stringify(current), id);
      }
      return current;
    });
  }
  close() {
    this.db.close();
  }
}
