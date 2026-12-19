import { Engine } from './engine.mjs';
import { practiceStore } from './ledger.mjs';
import { canonical, ensure, digest } from './contract.mjs';
import { plan } from '../dist/planner/index.js';
import { shape, choose, integer } from '../dist/planner/schema.js';
import {
  currentFormat,
  newCourses,
  subjects,
  diagnostics,
  hosts,
  schedule,
  material,
  validDesign,
} from '../panel/lessons.mjs';

function same(a, b) {
  const copy = structuredClone(a);
  if (copy?.context && canonical(copy.context) === '{}') delete copy.context;
  return canonical(copy) === canonical(b);
}

// No adapters, import, file chooser, caller-supplied receipt or persistent stores.
export function createExercise(host) {
  choose(host, hosts, '练习宿主');
  let lesson, round, id, deliveries;
  const fresh = () =>
    new Engine({
      [practiceStore]: (envelope, receipt) => {
        const step = lesson.steps.find((x) => x.task.id === envelope.task);
        ensure(step && round.method === 'panel' && !round.fault, 'SCOPE', '无可用练习回执');
        const n = deliveries.get(envelope.task) ?? 0;
        ensure(n <= (step.again ? 2 : step.incomplete ? 1 : 0), 'SCOPE', '不能重发已有回执');
        receipt.result.text = [step.incomplete, step.again][n] ?? step.reply;
        if (step.tool) {
          ensure(host === 'dsh' && receipt.events.length === 2, 'SCOPE', '续步超出练习预算');
          receipt.events[1].kind = 'tool';
        }
        deliveries.set(envelope.task, n + 1);
      },
    });
  let engine = fresh();
  function reset() {
    const old = engine;
    engine = fresh();
    id = null;
    lesson = round = deliveries = null;
    old.close();
  }
  function begin(input) {
    const { course, first, variant, index } = shape(
      input,
      ['course', 'first', 'variant', 'index', 'baseline', 'rotation', 'bank', 'format'],
      '题组',
    );
    choose(
      course,
      [...Object.keys(subjects), ...Object.keys(diagnostics), 'resubmit', 'all', 'audit', 'quick'],
      '练习',
    );
    choose(first, course === 'quick' ? ['compact', 'full'] : ['manual', 'panel'], '顺序');
    if (course === 'quick' || Object.hasOwn(diagnostics, course) || Object.hasOwn(newCourses, course))
      ensure(validDesign(input), 'INPUT', '核对题型无效');
    integer(variant, '材料', 0, 1);
    if (
      Object.hasOwn(input, 'baseline') ||
      Object.hasOwn(input, 'rotation') ||
      Object.hasOwn(input, 'bank')
    )
      ensure(validDesign(input), 'INPUT', '手选基线或题序不符');
    if (input.format !== undefined) choose(input.format, [currentFormat], '评测格式');
    const list = schedule(input);
    integer(index, '轮次', 0, list.length - 1);
    const q = list[index];
    const exercise = material(host, q);
    const reference = plan(exercise.target.draft, host).rows.map((r) => ({
      id: r.id,
      title: r.title,
      person: r.role.card.name,
      ...(input.baseline ? { provider: r.route.provider } : {}),
      model: r.route.model,
      effort: r.route.effort,
      receive: r.receiveFrom,
    }));
    reset();
    id = q.method === 'panel' ? engine.create(exercise.initial) : null;
    deliveries = new Map();
    lesson = exercise;
    round = q;
    return { id, reference };
  }
  const requireMatch = (test, message) => ensure(test, 'LAB_MISMATCH', message);
  function handle(dispatch, session, action, b) {
    const call = (input = b) => dispatch(engine, session, action, input);
    if (action === 'list') {
      // The regular catalog contains the real project path and old plans.
      shape(b, [], '练习');
      return {
        live: false,
        exercise: host,
        project: '独立离线练习',
        roles: call().roles,
        plans: id ? [{ id, host, goal: lesson.title }] : [],
      };
    }
    if (action === 'clearLesson') {
      shape(b, [], '结束练习');
      reset();
      return { cleared: true };
    }
    if (action === 'lesson') return begin(b);
    ensure(
      id &&
        [
          'view',
          'lookup',
          'review',
          'confirm',
          'preview',
          'revise',
          'start',
          'assess',
          'reconcile',
        ].includes(action),
      'SCOPE',
      '练习只开放指定的核对步骤',
    );
    if (action === 'confirm') {
      // A ticket from a prior exercise cannot authorize the current round.
      const ticket = engine.one('SELECT plan,body FROM tickets WHERE key=?', digest(b.key));
      ensure(ticket?.plan === id, 'PLAN_STALE', '本轮练习已切换');
      if (
        (round.topic === 'evidence' || round.condition === 'repair') &&
        !JSON.parse(ticket.body).rows.some((x) => x.id === 'C')
      )
        return call();
      requireMatch(
        same(engine.view(id).source, lesson.target),
        round.topic === 'evidence' || round.condition === 'repair'
          ? '请先在 C 的上下文与交接中仅勾选 B，预览并保存。'
          : '仍有分工与约定不符，请关闭核对页，检查人设、档位和接收来源。',
      );
      return call();
    }
    ensure(b.id === id, 'PLAN_STALE', '请在当前题目内操作');
    if (action === 'view' || action === 'lookup') return call();
    if (action === 'review') {
      if (round.fault) requireMatch(b.ids?.length === 2, '本组须一起核对 A 和 B。');
      return call();
    }
    if (action === 'preview' || action === 'revise') {
      ensure(
        round.fault || round.topic === 'evidence' || round.condition === 'repair',
        'SCOPE',
        '本题使用固定分工',
      );
      requireMatch(same(b.input, lesson.target), '请仅纠正与约定不同的设置，保留其他分工。');
      return call();
    }
    ensure(!round.fault, 'SCOPE', '核验题不允许启动');
    const v = engine.view(id);
    if (action === 'start') {
      const row = v.rows.find((x) => x.permit?.id === b.permit);
      ensure(row, 'NO_PERMISSION', '未找到本轮许可');
      const step = lesson.steps.find((x) => x.task.id === row.id);
      const scenario = step.lost ? 'lostReceipt' : step.tool ? 'twoRequests' : 'normal';
      const run = call({ ...b, scenario });
      if (run.state === 'sending') return engine.ingest(run.id, null);
      return run;
    }
    const run = v.runs.find((x) => x.id === b.run);
    ensure(run, 'MISSING', '未找到本轮运行');
    if (action === 'reconcile') {
      ensure(run.state === 'unknown', 'SCOPE', '仅核对未决的原运行');
      return call();
    }
    const step = lesson.steps.find((x) => x.task.id === run.task);
    const missing = step.incomplete && [step.incomplete, step.again].includes(run.result?.text);
    if (missing && b.feedback?.reason !== 'pass' && b.feedback?.reason !== 'materials')
      ensure(false, 'LAB_MISMATCH', '本次退回原因与约定不符。请选择“缺少资料”，再确认退回。', {
        reason: 'wrongReason',
      });
    requireMatch(
      b.feedback?.reason === (missing ? 'materials' : 'pass'),
      missing
        ? b.feedback?.reason === 'pass'
          ? '当前缺少约定的材料，不能验收。核对证据后选择“缺少资料，退回补证”。'
          : '本次退回原因与约定不符。请选择“缺少资料”，再确认退回。'
        : '请按本项要求核对已给出的事实和范围。',
    );
    // Do not retain optional free text, manual minutes or other unrelated fields.
    const feedback = { reason: b.feedback.reason, severe: false };
    if (step.again && !missing) {
      const proof = b.feedback.proof;
      requireMatch(
        proof?.scope === '独立回放三项' && proof.basis === '固定回执三项均通过',
        '请核对练习实测声明。',
      );
      feedback.proof = proof;
    }
    return call({ ...b, feedback });
  }
  return {
    get engine() {
      return engine;
    },
    handle,
    close: () => engine.close(),
  };
}
