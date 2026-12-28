import { stopChecks, running } from './project-checks.mjs';
import { changeSet } from './change-sets.mjs';
import { projectFlow } from './project-flow.mjs';
import { outputAction } from './outputs.mjs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { exportTeam, importTeam } from './transfer.mjs';
import { prepareAuto, grantAuto, advanceAuto, stopAuto } from './autopilot.mjs';
import { listMemory, changeMemory } from './memory.mjs';
import { quoteAdvice, askAdvice, adviceHistory } from './adviser.mjs';
import { previewPlan, savePlanned } from './planning.mjs';
import { learning, rateDelivery } from './learning.mjs';
import { outcomes } from './outcomes.mjs';
import { teamItems, saveTeam, archiveTeam } from './teams.mjs';
import { studioList, studioItems, saveStudio, archiveStudio, resolveAssignment } from './studio.mjs';
import { example, refOf, assignments } from '../dist/planner/index.js';
import { integer, shape, str } from '../dist/planner/schema.js';
import { Engine } from './engine.mjs';
import { transition } from './transition.mjs';
import { portfolio, portfolioList } from './portfolio.mjs';
import { trialClock } from './time.mjs';
import { trialSheet } from '../panel/budget.mjs';
import { summarizeTrials } from './trials.mjs';

import { inbox } from './inbox.mjs';
import { token, digest, readJSON, ensure, fail } from './contract.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/project-flow.mjs', ['project-flow.mjs', 'text/javascript']],
  ['/project-flow.css', ['project-flow.css', 'text/css']],
  ['/change-sets.mjs', ['change-sets.mjs', 'text/javascript']],
  ['/change-sets.css', ['change-sets.css', 'text/css']],
  ['/outputs.mjs', ['outputs.mjs', 'text/javascript']],
  ['/output-text.mjs', ['output-text.mjs', 'text/javascript']],
  ['/outputs.css', ['outputs.css', 'text/css']],
  ['/workbench.mjs', ['workbench.mjs', 'text/javascript']],
  ['/workbench.css', ['workbench.css', 'text/css']],
  ['/governance.mjs', ['governance.mjs', 'text/javascript']],
  ['/governance.css', ['governance.css', 'text/css']],
  ['/memory.mjs', ['memory.mjs', 'text/javascript']],
  ['/memory.css', ['memory.css', 'text/css']],
  ['/conversation.mjs', ['conversation.mjs', 'text/javascript']],
  ['/dialogue.mjs', ['dialogue.mjs', 'text/javascript']],
  ['/conversation.css', ['conversation.css', 'text/css']],
  ['/planning.mjs', ['planning.mjs', 'text/javascript']],
  ['/planning.css', ['planning.css', 'text/css']],
  ['/learning.mjs', ['learning.mjs', 'text/javascript']],
  ['/learning.css', ['learning.css', 'text/css']],
  ['/pilot.mjs', ['pilot.mjs', 'text/javascript']],
  ['/pilot.css', ['pilot.css', 'text/css']],
  ['/console.mjs', ['console.mjs', 'text/javascript']],
  ['/console.css', ['console.css', 'text/css']],
  ['/teams.mjs', ['teams.mjs', 'text/javascript']],
  ['/teams.css', ['teams.css', 'text/css']],
  ['/studio.mjs', ['studio.mjs', 'text/javascript']],
  ['/studio.css', ['studio.css', 'text/css']],
  ['/panel.css', ['panel.css', 'text/css']],
  ['/capabilities.mjs', ['capabilities.mjs', 'text/javascript']],
  ['/roles.mjs', ['roles.mjs', 'text/javascript']],
  ['/match.js', ['../dist/planner/match.js', 'text/javascript']],
  ['/proof.mjs', ['../review/proof.mjs', 'text/javascript']],
  ['/delivery.mjs', ['delivery.mjs', 'text/javascript']],
  ['/engineering.js', ['../dist/planner/engineering.js', 'text/javascript']],
  ['/records.js', ['../dist/planner/records.js', 'text/javascript']],
  ['/delivery.js', ['../dist/planner/delivery.js', 'text/javascript']],
  ['/schema.js', ['../dist/planner/schema.js', 'text/javascript']],
  ['/inspection.mjs', ['inspection.mjs', 'text/javascript']],
  ['/quick.mjs', ['quick.mjs', 'text/javascript']],
  ['/decisions.mjs', ['decisions.mjs', 'text/javascript']],
  ['/flow.mjs', ['flow.mjs', 'text/javascript']],
  ['/compare.mjs', ['compare.mjs', 'text/javascript']],
  ['/overview.mjs', ['overview.mjs', 'text/javascript']],
  ['/budget.mjs', ['budget.mjs', 'text/javascript']],
  ['/panel.mjs', ['panel.mjs', 'text/javascript']],
]);
const common = ['id', 'rev'];
const fields = {
  list: [],
  projectFlow: ['spec'],
  changeSet: ['spec'],
  outputs: ['spec'],
  assignment: ['spec'],
  exportTeam: ['ref'],
  importTeam: ['text'],
  teamList: [],
  saveTeam: ['spec'],
  archiveTeam: ['spec'],
  studioList: [],
  saveStudio: ['spec'],
  archiveStudio: ['spec'],
  extensions: ['host'],
  extensionPreview: ['spec'],
  saveExtensions: ['spec'],
  proposal: ['id'],
  view: ['id'],
  lookup: ['id'],
  outcomes: [],
  listMemory: ['host'],
  changeMemory: ['spec', 'ack'],
  quoteAdvice: ['spec'],
  askAdvice: ['key', 'seal', 'ack'],
  adviceHistory: [],
  previewPlan: ['spec'],
  savePlanned: ['key', 'ack'],
  learning: ['host'],
  learningHints: ['host'],
  rateDelivery: [...common, 'spec'],
  prepareAuto: common,
  grantAuto: [...common, 'key', 'spec'],
  advanceAuto: [...common, 'key'],
  stopAuto: [...common, 'grant'],
  compare: [...common, 'spec'],
  previewAdoption: [...common, 'spec', 'comparisonHash', 'selection'],
  adopt: [...common, 'spec', 'comparisonHash', 'selection', 'hash'],
  transition: ['target'],
  portfolioList: [],
  portfolio: ['spec'],
  trials: common,
  clock: [...common, 'spec'],
  saveBaseline: [...common, 'spec', 'hash'],
  parse: ['text'],
  create: ['input'],
  previewRework: [...common, 'spec'],
  rework: [...common, 'spec', 'hash'],
  previewRecovery: [...common, 'ids'],
  recoverDraft: [...common, 'ids', 'hash'],
  preview: [...common, 'input'],
  revise: [...common, 'input', 'hash'],
  review: [...common, 'ids'],
  confirm: ['key', 'seal', 'ackRetry'],
  start: [...common, 'permit', 'scenario'],
  accept: [...common, 'run', 'resultHash'],
  assess: [...common, 'run', 'resultHash', 'feedback'],
  recordTest: [...common, 'run', 'resultHash', 'spec'],
  resume: [...common, 'run'],
  reconcile: [...common, 'run'],
  manual: [...common, 'task', 'stamp', 'result', 'ack'],
  revoke: [...common, 'permit'],
  abandon: [...common, 'run', 'ack'],
};
async function inProject(engine, session, action, b) {
  if (
    action === 'projectFlow' &&
    running(engine) &&
    ['apply', 'rollback', 'restore'].includes(b?.spec?.op)
  )
    ensure(false, 'BUSY', '请等待项目检查结束。');
  const caps = engine.capabilities;
  let host;
  if (
    ['create', 'preview', 'revise'].includes(action) &&
    Object.values(b?.input?.draft?.roles ?? {}).some((card) => card?.bindings?.length)
  )
    host = b.input.host;
  if (
    engine.runtime &&
    [
      'review',
      'advanceAuto',
      'prepareAuto',
      'grantAuto',
      'start',
      'resume',
      'previewRework',
      'rework',
      'previewRecovery',
      'recoverDraft',
    ].includes(action) &&
    typeof b?.id === 'string' &&
    Number.isInteger(b.rev)
  ) {
    const { doc } = engine.current(b.id, b.rev);
    if (doc.rows.some((r) => r.contract.extensions)) host = engine.runtime.host;
  }
  if (action === 'extensionPreview') host = b?.spec?.host;
  if (['create', 'preview', 'revise'].includes(action) && Array.isArray(b?.input?.draft?.tasks)) {
    for (const t of b.input.draft.tasks)
      if (typeof t?.role === 'string' && /^(personal|project)\//.test(t.role)) {
        try {
          if (engine.roles.load(t.role).card.bindings?.length) {
            host = b.input.host;
            break;
          }
        } catch {
          /* Let the planner report an invalid or missing card. */
        }
      }
  }
  if (host && !caps.catalogs.has(host)) await caps.refresh(host);
  return dispatch(engine, session, action, b);
}
function dispatch(engine, session, action, b) {
  ensure(Object.hasOwn(fields, action), 'INPUT', '未知动作');
  const required =
    action === 'confirm' && engine.runtime ? [...fields.confirm, 'ackLive'] : fields[action];
  if (action === 'confirm') {
    for (const key of ['ackContext', 'ackExtensions'])
      if (Object.hasOwn(b, key)) ensure(typeof b[key] === 'boolean', 'INPUT', '请明确确认发送范围');
    shape(b, [...required, 'ackContext', 'ackExtensions'], '操作');
  } else if (action === 'savePlanned') {
    shape(b, [...required, 'memorySeal', 'warningAck'], '操作');
  } else if (action === 'previewPlan') {
    shape(b, [...required, 'rescan'], '操作');
  } else if (['accept', 'assess', 'manual'].includes(action) && Object.hasOwn(b, 'recordAck')) {
    shape(b, [...required, 'recordAck'], '操作');
    str(b.recordAck, '原稿复核摘要', 64);
  } else shape(b, required, '操作');
  for (const key of required) {
    ensure(Object.hasOwn(b, key), 'INPUT', '缺少字段 ' + key);
    if (key === 'rev') integer(b.rev, '修订号');
    else if (['ack', 'ackRetry', 'ackLive'].includes(key))
      ensure(typeof b[key] === 'boolean', 'INPUT', '请明确选择是否承担重试风险');
    else if (!['ids', 'input', 'text', 'result', 'feedback', 'spec', 'selection'].includes(key))
      str(b[key], key, 128);
  }
  const { id, rev, run, permit } = b;
  switch (action) {
    case 'projectFlow':
      return projectFlow(engine, session, b.spec);
    case 'changeSet':
      return changeSet(engine, session, b.spec);
    case 'outputs':
      return outputAction(engine, b.spec);
    case 'listMemory':
      return listMemory(engine, b.host);
    case 'changeMemory':
      return changeMemory(engine, b.spec, b.ack);
    case 'quoteAdvice':
      return quoteAdvice(engine, session, b.spec);
    case 'askAdvice':
      return askAdvice(engine, session, b.key, b.seal, b.ack);
    case 'adviceHistory':
      return adviceHistory(engine);
    case 'previewPlan':
      return previewPlan(engine, session, b.spec, b.rescan);
    case 'savePlanned':
      return savePlanned(engine, session, b.key, b.ack, b.memorySeal, b.warningAck);
    case 'learningHints': {
      if (!engine.one("SELECT 1 FROM journal WHERE action='delivery-rating' LIMIT 1")) return [];
      return learning(engine, b.host).signals;
    }
    case 'learning':
      return learning(engine, b.host);
    case 'rateDelivery':
      return rateDelivery(engine, id, rev, b.spec);
    case 'outcomes':
      return outcomes(engine);
    case 'prepareAuto':
      return prepareAuto(engine, session, id, rev);
    case 'grantAuto':
      return grantAuto(engine, session, id, rev, b.key, b.spec);
    case 'stopAuto':
      return stopAuto(engine, id, rev, b.grant);
    case 'advanceAuto':
      return advanceAuto(engine, session, id, rev, b.key);
    case 'assignment':
      return resolveAssignment(engine.roles, b.spec, engine.capabilities);
    case 'exportTeam':
      return exportTeam(engine, b.ref);
    case 'importTeam':
      return importTeam(b.text);
    case 'teamList': {
      const defaults = Object.fromEntries(
        (engine.runtime ? [engine.runtime.host] : ['codex', 'dsh']).map((h) => [
          h,
          engine.capabilities.defaults(h),
        ]),
      );
      return {
        teams: teamItems(engine.roles, engine.capabilities, true, defaults),
        members: studioItems(engine.roles, false, defaults),
        defaults,
      };
    }
    case 'saveTeam':
      return saveTeam(engine, b.spec);
    case 'archiveTeam':
      return archiveTeam(engine, b.spec);
    case 'studioList':
      return studioList(engine);
    case 'saveStudio':
      return saveStudio(engine, b.spec);
    case 'archiveStudio':
      return archiveStudio(engine, b.spec);
    case 'extensions':
      return engine.capabilities.scan(b.host);
    case 'extensionPreview':
      return engine.capabilities.preview(b.spec);
    case 'saveExtensions':
      return engine.capabilities.save(b.spec);
    case 'list':
      return {
        teams:
          engine.capabilities && engine.roles.teamDir ? teamItems(engine.roles, engine.capabilities) : [],
        custom: engine.capabilities ? studioItems(engine.roles) : [],
        extensionDefaults: Object.fromEntries(
          (engine.runtime ? [engine.runtime.host] : ['codex', 'dsh']).map((host) => [
            host,
            engine.capabilities?.defaults(host) ?? {},
          ]),
        ),
        assignments: assignments.map(({ id, summary, card, related }) => {
          const route = engine.runtime && card.policy.routes?.[engine.runtime.host];
          const missing =
            !!route &&
            !engine.profile.models.some(
              (m) => m.model === route.model && m.efforts.includes(route.effort),
            );
          return {
            id,
            summary,
            name: card.name,
            delivery: card.deliverable,
            acceptance: card.acceptance,
            routes: card.policy.routes,
            related,
            missing,
          };
        }),
        live: !!engine.runtime,
        host: engine.runtime?.host,
        provider: engine.profile?.provider,
        proposals: engine.inbox?.list() ?? [],
        version: engine.profile?.version,
        plans: engine.list(),
        project: engine.who.logical,
        scope: engine.who.scope,
        demo: example(),
        roles: engine.roles
          .list()
          .filter((r) => !r.studio)
          .map((r) => ({ ref: refOf(r), name: r.card.name })),
      };
    case 'parse':
      return readJSON(b.text);
    case 'proposal':
      ensure(engine.inbox, 'SCOPE', '仅真实面板提供项目收件箱');
      return engine.inbox.read(id);
    case 'lookup':
      // Do not publish inbox status, write a ticket or contact either host during recovery.
      return engine.view(id);
    case 'view': {
      const v = engine.view(id);
      if (engine.inbox && !v.bindingStatus?.changed) {
        try {
          engine.inbox.publish(engine.doc(id, 1).proposalId, v);
        } catch {
          v.statusWarning = '草稿收件箱无法更新，MCP 查询结果可能滞后。';
        }
      }
      return v;
    }
    case 'transition':
      return {
        ...transition(engine, b.target),
        dir: engine.dir,
        cli: fileURLToPath(new URL('../bin/agent-rolecast.mjs', import.meta.url)),
      };
    case 'portfolioList':
      return portfolioList(engine);
    case 'portfolio':
      return portfolio(engine, b.spec);
    case 'trials': {
      const plan = engine.view(id);
      ensure(plan.revision === rev, 'PLAN_STALE', '请刷新后重新汇总');
      const sheet = trialSheet(plan, trialClock(engine, plan));
      return { sheet, summary: summarizeTrials(sheet) };
    }
    case 'clock':
      return engine.clock(id, rev, b.spec);
    case 'compare':
      return engine.comparison(id, rev, b.spec);
    case 'previewAdoption':
    case 'adopt':
      return engine.adopt(id, rev, b.spec, b.comparisonHash, b.selection, b.hash);
    case 'saveBaseline':
      return engine.comparison(id, rev, b.spec, b.hash);
    case 'previewRework':
      return engine.rework(id, rev, b.spec);
    case 'rework':
      return engine.rework(id, rev, b.spec, b.hash);
    case 'previewRecovery':
    case 'recoverDraft':
      return engine.recoverDraft(id, rev, b.ids, b.hash);
    case 'create':
      return engine.create(b.input);
    case 'preview':
      return engine.revise(id, rev, b.input);
    case 'revise':
      return engine.revise(id, rev, b.input, b.hash);
    case 'review':
      return engine.review(session, id, rev, b.ids);
    case 'confirm':
      return engine.confirm(session, b.key, b.seal, b.ackRetry, b.ackLive, b.ackContext, b.ackExtensions);
    case 'start':
      return engine.start(id, rev, permit, b.scenario);
    case 'revoke':
      return engine.revoke(id, rev, permit);
    case 'resume':
      return engine.resume(id, rev, run);
    case 'recordTest':
      return engine.recordTest(id, rev, run, b.resultHash, b.spec);
    case 'assess':
      return engine.accept(id, rev, run, b.resultHash, b.feedback, b.recordAck);
    case 'accept':
      return engine.accept(id, rev, run, b.resultHash, undefined, b.recordAck);
    case 'manual':
      return engine.acceptManual(id, rev, b.task, b.stamp, b.result, b.ack, b.recordAck);
    case 'reconcile':
      return engine.reconcile(id, rev, run);
    case 'abandon':
      return engine.abandon(id, rev, run, b.ack);
  }
}
async function body(req, limit = 2000000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    ensure(size <= limit, 'INPUT', '输入过大');
    chunks.push(chunk);
  }
  return readJSON(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}
const headers = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
export async function startPanel({ port = 0, ...options } = {}) {
  integer(port, '端口', 0, 65535);
  ensure(!(options.codex && options.dsh), 'SCOPE', '每次只能选择一个宿主');
  let course;
  if (Object.hasOwn(options, 'exercise')) {
    ensure(Object.keys(options).length === 1, 'SCOPE', '练习不能与宿主、项目或自定义目录一起启动');
    course = (await import('./exercise.mjs')).createExercise(options.exercise);
  }
  const engine = course
    ? course.engine
    : options.dsh
      ? await (await import('../dsh/engine.mjs')).createDSHEngine(options)
      : options.codex
        ? await (await import('../codex/engine.mjs')).createCodexEngine(options)
        : new Engine(options);
  if (engine.runtime) engine.inbox = inbox(options);
  const shutdown = () => (course ? course.close() : engine.runtime ? engine.shutdown() : engine.close());
  // The one-use pairing secret is in the fragment, never in an HTTP path, cookie, stored plan or log.
  const pairKey = token(),
    until = engine.now() + 120000;
  let paired = false,
    sessionHash,
    expires,
    origin;
  const server = createServer({ requestTimeout: 10000, headersTimeout: 8000 }, async (req, res) => {
    function send(status, value, mime = 'application/json') {
      res.writeHead(status, { ...headers, 'Content-Type': mime + '; charset=utf-8' });
      res.end(mime === 'application/json' ? JSON.stringify(value) : value);
    }
    try {
      ensure(origin && 'http://' + req.headers.host === origin, 'AUTH', '地址不匹配');
      if (course && req.method === 'GET' && req.url === '/review/json.mjs')
        return send(200, readFileSync(new URL('./json.mjs', import.meta.url)), 'text/javascript');
      if (
        course &&
        req.method === 'GET' &&
        [
          '/exercise.mjs',
          '/lessons.mjs',
          '/judgment.mjs',
          '/study.mjs',
          '/exercise.css',
          '/intervals.mjs',
          '/quality.mjs',
          '/operations.mjs',
          '/trace.mjs',
          '/report.mjs',
          '/results.mjs',
        ].includes(req.url)
      )
        return send(
          200,
          readFileSync(new URL('../panel' + req.url, import.meta.url)),
          req.url.endsWith('.css') ? 'text/css' : 'text/javascript',
        );
      if (req.method === 'GET' && assets.has(req.url)) {
        const [file, mime] = assets.get(req.url);
        return send(200, readFileSync(new URL('../panel/' + file, import.meta.url)), mime);
      }
      ensure(
        req.method === 'POST' &&
          req.url.startsWith('/api/') &&
          req.headers.origin === origin &&
          (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin') &&
          req.headers['content-type']?.split(';')[0] === 'application/json',
        'AUTH',
        '仅接受本机面板的操作',
      );
      const action = req.url.slice(5);
      const b = await body(
        req,
        action === 'projectFlow' && sessionHash && digest(req.headers.authorization ?? '') === sessionHash
          ? 25000000
          : 2000000,
      );
      if (action === 'pair') {
        shape(b, ['key'], '配对');
        ensure(
          !paired && engine.now() < until && b.key === pairKey,
          'AUTH',
          '配对链接已失效，请重新打开面板',
        );
        paired = true;
        const session = token();
        sessionHash = digest('Bearer ' + session);
        expires = engine.now() + 8 * 3600000;
        return send(200, { session });
      }
      ensure(
        paired &&
          engine.now() < expires &&
          req.headers.authorization &&
          digest(req.headers.authorization) === sessionHash,
        'AUTH',
        '请从本地启动器重新打开面板。已确认的记录会保留',
      );
      send(
        200,
        course
          ? course.handle(dispatch, sessionHash, action, b)
          : await inProject(engine, sessionHash, action, b),
      );
    } catch (err) {
      const code = err.code ?? 'INPUT';
      const storage = String(code).startsWith('ERR_SQLITE');
      send(code === 'AUTH' ? 403 : storage ? 503 : code === 'INPUT' ? 400 : 409, {
        code,
        message: storage ? '本地账本不可用，请恢复存储后刷新。系统不会自动重发' : err.message,
        details: err.details,
      });
    }
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
  } catch (error) {
    await shutdown();
    throw error;
  }
  origin = 'http://127.0.0.1:' + server.address().port;
  const close = () => {
    stopChecks(engine);
    return new Promise((resolve) => {
      server.close(async () => {
        await shutdown();
        resolve();
      });
      server.closeAllConnections();
    });
  };
  return { origin, url: origin + '/#' + pairKey, close };
}

export async function launch(args) {
  const { values } = parseArgs({
    args,
    options: {
      project: { type: 'string' },
      home: { type: 'string' },
      port: { type: 'string' },
      open: { type: 'boolean' },
      codex: { type: 'boolean' },
      dsh: { type: 'boolean' },
      models: { type: 'string' },
      provider: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help)
    return console.log(
      'agent-rolecast panel [--codex | --dsh --models deepseek-flash [--provider deepseek-account]] [--open] [--project 目录] [--home 目录] [--port 0]  · 默认模拟',
    );
  if (!values.open && !process.stdout.isTTY)
    fail('AUTH', '请从交互终端打开面板，或使用 --open 在本机浏览器配对');
  ensure(values.dsh || (!values.models && !values.provider), 'SCOPE', '授权模型和提供方仅适用于 --dsh');
  return launchPanel(values);
}
export async function launchPanel(values) {
  const panel = await startPanel(
    values.exercise
      ? { exercise: values.exercise }
      : {
          ...values,
          models: values.models?.split(','),
          port: Number(values.port ?? 0),
        },
  );
  const stop = () => void panel.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  if (values.open) {
    const [app, ...params] =
      process.platform === 'win32'
        ? ['rundll32.exe', 'url.dll,FileProtocolHandler']
        : process.platform === 'darwin'
          ? ['open']
          : ['xdg-open'];
    const child = spawn(app, [...params, panel.url], {
      shell: false,
      windowsHide: true,
      stdio: 'ignore',
    });
    const problem = () => {
      console.error('打开失败，请在交互终端中运行 agent-rolecast panel');
      stop();
    };
    child.once('error', problem);
    child.once('exit', (code) => {
      if (code) problem();
    });
  } else console.log('请勿分享此一次性链接，2 分钟内在本机打开\n' + panel.url);
  if (values.exercise)
    return console.log(
      'Rolecast · ' +
        values.exercise.toUpperCase() +
        ' 离线真人练习，仅内存账本。按 Ctrl+C 结束并丢弃本次记录。',
    );
  console.log(
    'Rolecast · ' +
      (values.dsh
        ? '真实 DSH，批准启动后可能消耗额度'
        : values.codex
          ? '真实 Codex，批准启动后可能消耗额度'
          : '仅本地模拟') +
      '，按 Ctrl+C 关闭。再次打开会保留记录。',
  );
}
