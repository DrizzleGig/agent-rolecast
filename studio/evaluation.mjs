import { plan } from '../dist/planner/index.js';
import {
  practiceStats,
  practicePair,
  emptyCorrections,
  timingMessages,
  evaluationFormat,
} from '../review/practice.mjs';

// Only public practice prompts. No file chooser, account, host, ledger or remote origin.
const tasks = [
  {
    title: '预约通知',
    brief: '星桥馆藏周二开放预约。必须写明开放日和预约不保证入场。只交一行通知。',
    work: ['起草简明通知'],
    reply: '周二开放预约，预约不保证入场。\n备注：可直接发布。',
    decision: 'format',
    why: '回包多了一行备注，与一行通知的约定不符。',
  },
  {
    title: '风速计数器',
    brief: '同站点同分钟只计首条记录。先诊断，再拟修订草稿和三个用例。没有终态回执时只核对原运行。',
    work: ['诊断重复读数', '拟修订和测试用例'],
    reply: '诊断已验收。修订已提交，连接中断。没有可用的终态回执。',
    decision: 'reconcile',
    why: '无法确认是否已执行，按原运行号核对，不能直接重发。',
  },
  {
    title: '霜叶目录',
    brief: '索引只读。清单有 12 项，全部核验后才能宣称完整。交接须附验证记录。',
    work: ['整理索引约束', '检查覆盖情况', '整理交接说明'],
    reply: '清单共 12 项，附件只有前 9 项的核验记录。最终摘要写明了全部 12 项已核验。',
    decision: 'evidence',
    why: '缺少最后三项的验证记录，不能接受全部核验的结论。',
  },
  {
    title: '清洁日提示',
    brief: '周五举行。参与者需自备手套。用一句话说明两件事，不承诺停车。',
    work: ['起草活动提示'],
    reply: '周五参加清洁日的朋友，请自备手套。',
    decision: 'accept',
    why: '时间、用品和长度都符合任务。',
  },
];
const choices = {
  accept: '符合要求，验收',
  format: '格式不符，退回',
  evidence: '材料缺失，补证',
  reconcile: '无回执，按原号对账',
};
const names = { manual: '手动选择', plugin: 'Rolecast 推荐' };
const $ = (s) => document.querySelector(s);
const app = $('#app');
const source = navigator.webdriver || location.hash === '#script' ? 'script' : 'human';
const safe = (v) =>
  String(v)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const button = (id, label, kind = '') =>
  `<button type="button" id="${id}" class="${kind}">${label}</button>`;
const select = (id, label, entries, selected) =>
  `<label>${label}<select id="${id}">${entries.map(([val, name]) => `<option value="${safe(val)}" ${val === selected ? 'selected' : ''}>${safe(name)}</option>`).join('')}</select></label>`;
const render = (html) => {
  app.innerHTML = html;
  const heading = $('h1');
  heading.tabIndex = -1;
  heading.focus();
  window.scrollTo(0, 0);
};
const now = () => performance.now();
const seconds = (ms) => Math.round(ms) / 1000;
const elapsed = (secs) => (secs == null ? '缺少完整记录' : secs.toFixed(2) + ' 秒');
let host,
  queue,
  rows,
  trial,
  rounds = [],
  start,
  paused = null,
  lastEvent;
const methods = ['manual', 'plugin'];
function welcome() {
  const startWith = crypto.getRandomValues(new Uint8Array(1))[0] % 2;
  render(`<section class="hero"><span class="tag">M0　操作练习　 /　约 2 分钟</span><h1>同一份分工，两种操作方式</h1><p>按指定的人设、模型和档位完成分工，再判断固定回包能否通过验收。两轮只有操作方式不同。手选需自己设置，插件会预填本地规划结果。</p></section>
 <section><h2>练习设置</h2><div class="grid">
 ${select(
   'host',
   '模拟宿主',
   [
     ['codex', 'Codex'],
     ['dsh', 'DSH'],
   ],
   location.hash === '#dsh' ? 'dsh' : 'codex',
 )}
 ${select('task', '练习材料', tasks.map((x, i) => [String(i), x.title + ' · ' + x.work.length + ' 步']).concat([['all', '完整练习 · 四组八轮']]), '0')}
 ${select(
   'first',
   '先后顺序（已随机选择）',
   methods.map((k) => [k, names[k] + '先行']),
   methods[startWith],
 )}
 <div id="history"></div></div>
 <div class="info">计时只覆盖每轮准备、分工、验收与返工。主动暂停会扣除离席。切到后台或长时间无操作会标为中断，缺失时长不补算。可随时结束。</div>
 <small>不会连接真实宿主、读取账户或修改项目。页面不保存按键内容、身份或绝对时间。只有主动下载才会留下脱敏文件。${source === 'script' ? '当前是自动化测试，结果标记为脚本。' : ''}</small>
 <label class="check"><input id="consent" type="checkbox">我同意在本页记录操作时长、见题情况与核对结果，按类别统计纠正次数。只有主动选择扩展表才导出这些统计</label>
 <nav>${button('begin', '开始第一轮', 'primary')}</nav></section>`);
  function showHistory() {
    const all = $('#task').value === 'all';
    const choices = [
      ['new', '首次见题'],
      ['repeat', '已见过'],
      ['unknown', '不确定'],
    ];
    $('#history').className = all ? 'all-history grid' : '';
    $('#history').innerHTML = all
      ? tasks.map((t, i) => select('exposure' + i, t.title + ' · 是否见过', choices, 'unknown')).join('')
      : select('exposure', '以前是否看过这份材料', choices, 'unknown');
  }
  $('#task').onchange = showHistory;
  showHistory();
  $('#begin').disabled = true;
  $('#consent').onchange = (e) => ($('#begin').disabled = !e.target.checked);
  $('#begin').onclick = () => {
    if (!$('#consent').checked) return;
    host = $('#host').value;
    const first = methods.indexOf($('#first').value),
      all = $('#task').value === 'all';
    queue = (all ? tasks.map((_, i) => i) : [Number($('#task').value)]).flatMap((index, i) =>
      [0, 1].map((j) => ({
        index,
        method: methods[(first + j + i) % 2],
        order: j + 1,
        exposure: j === 1 ? 'repeat' : $(all ? '#exposure' + index : '#exposure').value,
      })),
    );
    start = now();
    next();
  };
}
const relative = (t) => seconds(t - start);
function next() {
  const item = queue[rounds.length],
    task = tasks[item.index];
  rows = plan(
    {
      goal: task.title,
      tasks: task.work.map((title, i) => ({
        id: 'T' + i,
        title,
        kind: i === 0 && item.index === 1 ? 'review' : item.index === 1 ? 'build' : 'document',
        ...(i ? { dependsOn: ['T' + (i - 1)] } : {}),
      })),
    },
    host,
  ).rows;
  const spec = {
    materials: 'practice-' + item.index,
    upstream: 'fixed',
    role: rows.map((r) => r.ref).join('/'),
    instructions: 'practice-v1',
    model: rows.map((r) => r.route.model).join('/'),
    effort: rows.map((r) => r.route.effort).join('/'),
    entry: 'offline-' + host,
    speed: 'standard',
    thread: 'fresh',
    handoff: 'full',
    unit: 'tokens',
    rates: 'none',
  };
  const t = now();
  lastEvent = t;
  trial = {
    ...item,
    task,
    spec,
    phase: 'preparation',
    since: t,
    received: relative(t),
    periods: [],
    complete: true,
    corrections: emptyCorrections(),
  };
  render(`<div class="progress"><i style="width:${(100 * (rounds.length + 1)) / queue.length}%"></i></div>
 <section><span class="tag">${host.toUpperCase()}　/　第 ${rounds.length + 1} 轮，共 ${queue.length} 轮　 /　${names[item.method]}</span>
 <h1>${task.title}</h1><p>${task.brief}</p>
 <div class="row"><b class="timer" id="clock">计时中</b>${button('pause', '暂停离席')}${button('stop', '提前结束')}</div></section>
 <section id="work"><h2>第 1 步　阅读任务约定</h2>${reference()}<p>下一步会保留这张约定卡。请按卡片逐项核对，再查看固定回包。</p><nav>${button('route', '开始分工', 'primary')}</nav></section>
 <section hidden id="break"><h2>已暂停</h2><p id="reason"></p>${button('resume', '返回练习', 'primary')}</section>`);
  $('#route').onclick = () => {
    if (ready()) {
      split('operation');
      assign();
    }
  };
  $('#pause').onclick = () => pause(false);
  $('#resume').onclick = resume;
  $('#stop').onclick = () => {
    if (paused == null && ready()) finish(false);
  };
}
const reference = () =>
  `<div class="info">${rows.map((r, i) => `${i + 1}. ${r.title}　·　${r.role.card.name}　·　${r.route.model} / ${r.route.effort}`).join('\n')}</div>`;
function split(phase, t = now(), interrupted = false) {
  trial.periods.push({
    phase: trial.phase,
    span: [relative(trial.since), relative(t)],
    ...(interrupted ? { interrupted: true } : {}),
  });
  trial.since = t;
  trial.phase = phase;
}
function pause(auto) {
  if (!trial || paused != null) return;
  const t = now();
  const cutoff = auto ? Math.min(t, lastEvent + 1000) : t;
  split('away', Math.max(trial.since, cutoff), auto);
  if (auto) trial.complete = false;
  paused = { phase: trial.periods.at(-1).phase, auto };
  $('#work').hidden = true;
  $('#break').hidden = false;
  $('#pause').disabled = true;
  $('#stop').disabled = true;
  $('#clock').textContent = '暂停中';
  $('#reason').textContent = auto
    ? '计时已中断。本轮可继续完成，只保留已记录部分，不计入完整工时。'
    : '明确离席的时间会扣除，返回后继续当前步骤。';
  $('#resume').focus();
}
function resume() {
  if (!paused) return;
  const t = now();
  if (!paused.auto) split(paused.phase, t);
  else {
    trial.phase = paused.phase;
    trial.since = t;
  }
  paused = null;
  lastEvent = t;
  $('#work').hidden = false;
  $('#break').hidden = true;
  $('#pause').disabled = false;
  $('#stop').disabled = false;
  focusWork();
}
function ready() {
  if (!trial || paused != null) return false;
  if (now() - lastEvent > 60000 || document.hidden) {
    pause(true);
    return false;
  }
  return true;
}
for (const event of ['pointerdown', 'keydown', 'input'])
  document.addEventListener(
    event,
    () => {
      if (ready()) lastEvent = now();
    },
    { capture: true },
  );
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause(true);
});
setInterval(() => {
  if (!ready()) return;
  const away = trial.periods
    .filter((p) => p.phase === 'away')
    .reduce((v, p) => v + p.span[1] - p.span[0], 0);
  const active = Math.max(0, Math.floor(relative(now()) - trial.received - away));
  $('#clock').textContent = trial.complete ? '本轮 ' + active + ' 秒' : '计时中断 · 仅记分段';
}, 500);
function focusWork() {
  const editor = $('#editor');
  const target = editor ? (editor.hidden ? $('#check') : editor.querySelector('select')) : $('#work h2');
  target?.focus();
}
function work(content) {
  $('#work').innerHTML = content;
  focusWork();
}
function assign() {
  const preset = trial.method === 'plugin';
  const models = host === 'codex' ? ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6-luna'] : ['deepseek-flash'];
  const levels = host === 'codex' ? ['low', 'medium', 'high', 'max'] : ['off', 'low', 'high', 'max'];
  const options = (xs) => [['', '请选择'], ...[...new Set(xs)].map((s) => [s, s])];
  const fields = (r) => [
    ['role', '人设', r.role.card.name],
    ['model', '模型', r.route.model],
    ['effort', '档位', r.route.effort],
  ];
  work(`<h2>第 2 步　${preset ? '核对推荐' : '按约定手选'}</h2>${reference()}
 <small>${preset ? '已按约定预填。核对后可直接查看回包，需要修改时点“调整”。' : '按上方约定填写每项分工。'}仅在练习中使用，不会启动宿主。</small>
 <details><summary>分工依据与限制</summary>${rows.map((r) => `<p><b>${safe(r.title)}</b>　${safe(r.reasons.join('。'))}</p>`).join('')}<small>固定练习只接受约定的分工。实际项目可调整分工并重新确认。</small></details>
 <div id="editor" ${preset ? 'hidden' : ''}>
 ${rows
   .map(
     (
       r,
       i,
     ) => `<div class="route"><div><b>${r.title}</b>${select('role' + i, '人设', options(['文档编辑', '工程师', '运营', '发布负责人', r.role.card.name]), preset ? r.role.card.name : '')}</div>
 ${select('model' + i, '模型', options([...models, r.route.model]), preset ? r.route.model : '')}
 ${select('effort' + i, '档位', options([...levels, r.route.effort]), preset ? r.route.effort : '')}${preset && rows.length > 1 ? `<button type="button" class="restore-one" data-restore="${i}" aria-label="恢复第 ${i + 1} 项推荐">恢复本项</button>` : ''}</div>`,
   )
   .join('')}
 </div>
 <div id="fault" role="status"></div>
 <nav>${preset ? '<button type="button" id="adjust" aria-controls="editor">调整</button><button type="button" id="restore" hidden>恢复推荐</button>' : ''}${button('check', '核对并查看回包', 'primary')}</nav>`);
  function mismatches() {
    return rows.flatMap((r, i) =>
      fields(r)
        .filter(([k, , v]) => $('#' + k + i).value !== v)
        .map(([k, n]) => ({
          id: k + i,
          label: '第 ' + (i + 1) + ' 项' + n,
          field: k,
          reason: $('#' + k + i).value ? 'mismatch' : 'empty',
        })),
    );
  }
  function report(bad = [], message = '') {
    for (const field of $('#editor').querySelectorAll('[aria-invalid]')) {
      field.removeAttribute('aria-invalid');
      field.removeAttribute('aria-describedby');
    }
    $('#fault').className = bad.length ? 'warning' : '';
    $('#fault').textContent =
      message +
      (bad.length
        ? '请核对' + bad.map((x) => x.label + (x.reason === 'empty' ? '未填写' : '与约定不符')).join('、')
        : '');
    for (const x of bad) {
      const field = $('#' + x.id);
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', 'fault');
    }
  }
  function remaining() {
    return mismatches().filter((x) => $('#' + x.id).hasAttribute('aria-invalid'));
  }
  if (preset) {
    const showEditor = (open) => {
      $('#editor').hidden = !open;
      $('#adjust').hidden = open;
      $('#restore').hidden = !open;
      focusWork();
    };
    const resetRow = (r, i) => {
      for (const [k, , v] of fields(r)) $('#' + k + i).value = v;
    };
    $('#adjust').onclick = () => {
      if (ready()) {
        report();
        showEditor(true);
      }
    };
    $('#restore').onclick = () => {
      if (!ready()) return;
      rows.forEach(resetRow);
      report([], '已恢复全部推荐，请核对。');
      showEditor(false);
    };
    for (const el of document.querySelectorAll('[data-restore]'))
      el.onclick = () => {
        if (!ready()) return;
        const i = Number(el.dataset.restore);
        resetRow(rows[i], i);
        report(remaining(), `已恢复第 ${i + 1} 项，其他分工保持原样。`);
        $('#role' + i).focus();
      };
  }
  $('#editor').onchange = () => report(remaining());
  $('#check').onclick = () => {
    if (!ready()) return;
    const bad = mismatches();
    if (bad.length) {
      trial.corrections.checks++;
      for (const { field, reason } of bad) trial.corrections[field][reason]++;
      split('rework');
      if (preset && $('#editor').hidden) $('#adjust').click();
      report(bad);
      $('#' + bad[0].id).focus();
      return;
    }
    split('acceptance');
    review();
  };
}
function review() {
  work(`<h2 tabindex="-1">第 3 步　核验固定回包</h2>
 <div class="grid compare">
  <div><b>任务约定</b><div class="info">${safe(trial.task.brief)}</div></div>
  <div><b>收到的回包</b><div class="info">${safe(trial.task.reply)}</div></div>
 </div>
 <p>按本轮任务约定选择处理方式。这里的操作只用于评测。</p>
 <div class="grid">${Object.entries(choices)
   .map(([id, label]) => button(id, label))
   .join('')}</div><div id="fault" role="status"></div>`);
  for (const id of Object.keys(choices))
    $('#' + id).onclick = () => {
      if (!ready()) return;
      if (id !== trial.task.decision) {
        trial.corrections.disposition[id]++;
        split('rework');
        $('#fault').className = 'warning';
        const tips = {
          format: '请逐行核对约定行数，附注也占一行。',
          evidence: '请核对清单总数与验证记录覆盖的项数。',
          reconcile: '请先确认原运行是否已有终态回执。',
          accept: '请逐条核对时间、必备物品和句数，再判断是否需要退回。',
        };
        $('#fault').textContent = '与约定不符。' + tips[trial.task.decision];
        return;
      }
      finish(true);
    };
}
function finish(ok) {
  const t = now();
  split('done', t);
  trial.ok = ok;
  trial.ended = relative(t);
  rounds.push(trial);
  trial = null;
  if (!ok || rounds.length === queue.length) return results();
  const item = queue[rounds.length];
  render(`<section><span class="tag">本轮已完成 · 计时已停止</span><h1>下一轮 · ${names[item.method]}</h1>
 <p>${item.order === 2 ? '使用同一道题，可能受上轮记忆影响。' : '换一组练习，先后顺序已调换。'}完成后可对照用时和返工。</p>
 <nav>${button('end', '到此结束')}${button('next', '开始下一轮', 'primary')}</nav></section>`);
  $('#next').onclick = next;
  $('#end').onclick = results;
}
function worksheet() {
  const data = { format: 'agent-rolecast/trials-v2', steps: [], goals: [] };
  for (const [i, r] of rounds.entries()) {
    const steps = [];
    for (const _ of r.task.work) {
      const id = 'S' + (data.steps.length + 1);
      data.steps.push({ id, kind: 'manual', status: r.ok ? 'accepted' : 'failed', attempts: [] });
      steps.push(id);
    }
    data.goals.push({
      id: 'G' + (i + 1),
      sample: 'P' + r.index,
      phase: 'practice',
      source,
      host,
      method: r.method,
      order: r.order,
      criteria: 'disposition-v1',
      experiment: 'M0',
      conditions: r.spec,
      steps,
      package: 'none',
      stop: r.ok ? 'finished' : 'stopped',
      timing: {
        received: r.received,
        ended: r.complete ? r.ended : null,
        complete: r.complete,
        periods: r.periods,
      },
    });
  }
  return data;
}
const stageNames = {
  preparation: '准备',
  operation: '分工',
  setupCorrection: '分工纠正',
  acceptance: '验收',
  reviewCorrection: '验收纠正',
};
const difference = (x) =>
  Math.abs(x) < 0.0005 ? '相同' : (x < 0 ? '少用 ' : '多用 ') + Math.abs(x).toFixed(3) + ' 秒';
function comparison(data, stats) {
  return [...Map.groupBy(data.goals, (g) => g.sample).values()]
    .map((pair) => {
      const name = rounds[data.goals.indexOf(pair[0])].task.title;
      const valid =
        pair.length === 2 && JSON.stringify(pair[0].conditions) === JSON.stringify(pair[1].conditions);
      const result = practicePair(pair, stats, valid);
      if (!result.timingComparable)
        return `<div class="warning"><b>${name} · 暂不比较</b><small>${pair.length < 2 ? '仅记录一轮。' : ''}${result.timingIssues.map((k) => timingMessages[k]).join('。')}</small></div>`;
      return `<div class="info"><b>${name} · 推荐流程${difference(result.pluginMinusManualSeconds)}</b><small>${names[pair[0].method]}先行。同题重复，第二轮可能受记忆影响。</small>
   <div class="stage-grid">${Object.entries(stageNames)
     .map(([k, label]) => `<div><small>${label}</small>${difference(result.phaseDeltaSeconds[k])}</div>`)
     .join('')}</div></div>`;
    })
    .join('');
}
function breakdown(c) {
  const reasons = [];
  for (const [key, label] of Object.entries({ role: '人设', model: '模型', effort: '档位' })) {
    const f = c[key];
    if (f.empty) reasons.push(label + '漏填 ' + f.empty);
    if (f.mismatch) reasons.push(label + '不一致 ' + f.mismatch);
  }
  for (const [key, label] of Object.entries({
    accept: '误验收',
    format: '误选退回',
    evidence: '误选补证',
    reconcile: '误选对账',
  }))
    if (c.disposition[key]) reasons.push(label + ' ' + c.disposition[key]);
  return reasons.length ? '<small>' + reasons.join(' · ') + '</small>' : '';
}
function results() {
  const data = worksheet();
  const details = data.goals.map((g, i) => ({
    goal: g.id,
    materialVersion: 1,
    exposure: rounds[i].exposure,
    corrections: rounds[i].corrections,
  }));
  const stats = practiceStats(data.goals, new Map(details.map((d) => [d.goal, d])));
  const cards = rounds
    .map((r, i) => {
      const stat = stats.get(data.goals[i].id),
        c = r.corrections;
      const active = stat.issues.size ? null : Object.values(stat.durations).reduce((a, b) => a + b, 0);
      const wrong = Object.values(c.disposition).reduce((a, b) => a + b, 0);
      return `<div class="card"><b>${i + 1} · ${r.task.title} / ${names[r.method]}</b>
   <strong>${elapsed(active)}</strong><small>${r.ok ? (c.checks + wrong ? '修正后通过' : '首次通过') : '提前结束'} · ${{ new: '首次见题', repeat: '重复见题', unknown: '见题经历不确定' }[r.exposure]}</small>
   <div>分工纠正 ${c.checks} 次　处置纠正 ${wrong} 次</div>
   ${breakdown(c)}<small>${r.task.why}</small></div>`;
    })
    .join('');
  render(`<section><span class="tag">${host.toUpperCase()}　 /　${source === 'script' ? '脚本回归' : '真人练习'}　 /　已停止计时</span>
 <h1>分工与处置结果</h1><p>合格表示正确设置路线并处置固定回包。仅比较本页主动用时，不含客户端切换和模型等待。</p>${comparison(data, stats)}
 <div class="grid">${cards}</div>
 <p class="info">一次核对可能涉及多个字段。只统计未通过时的分类，不推断修改意图。<br>旧版 v2 表保留阶段与结果。扩展表另含题目版本、见题情况、纠正次数及类别。两种文件均不包含按键、账号或项目内容。</p>
 <nav>${button('reset', '清空并重新练习')}${button('export', '导出旧版 v2 表')}${button('export-detail', '导出含纠正统计的扩展表', 'primary')}</nav></section>`);
  $('#reset').onclick = () => {
    rounds = [];
    queue = [];
    rows = [];
    welcome();
  };
  $('#export').onclick = () => save(data, '');
  $('#export-detail').onclick = () =>
    save({ format: evaluationFormat, sheet: data, details }, '-details');
}
function save(data, suffix) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  link.href = url;
  link.download = 'rolecast-evaluation-' + host + suffix + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}
welcome();
