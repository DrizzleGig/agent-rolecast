import {
  baselines,
  newCourses,
  topicOrders,
  materialBanks,
  reuseChoice,
  materialLabel,
  courses,
  subjects,
  diagnostics,
  focused,
  schedule,
  material,
  probes,
  receiptNote,
  exerciseKey,
} from './lessons.mjs';
import { choices } from './judgment.mjs';
import { passIssue } from './proof.mjs';
import { checkDelivery } from './delivery.js';
import { workHint, nextWork, receiptSignals } from './inspection.mjs';
import { refusalCode } from './trace.mjs';
import { studyFormat, studyFormatV7, studyBuild } from './study.mjs';
import { results, mountReader, readerHTML } from './results.mjs';

const methods = { independent: '独立判断', panel: '分工面板', manual: '手选基线' };
const random = () => crypto.getRandomValues(new Uint8Array(1))[0] % 2;
const allowed = [
  'detail',
  'locateTask',
  'reviewTask',
  'all',
  'review',
  'expandReview',
  'jumpReview',
  'confirm',
  'confirmRun',
  'batch',
  'start',
  'accept',
  'doAccept',
  'materials',
  'cancelMaterials',
  'returnWork',
  'reconcile',
  'close',
];
const fixes = ['reviewEdit', 'edit', 'context', 'prepareRow', 'previewContext', 'save'];

export function mountExercise({ host, $, h, api, load, main, sheet, current, isBusy }) {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/exercise.css';
  document.head.append(css);
  document.body.classList.add('exercise');
  const title = host.toUpperCase() + ' · Rolecast 离线面板练习 · ' + studyBuild;
  let session;
  const area = document.createElement('div');
  area.id = 'lesson';
  area.className = 'wrap';
  main.before(area);
  const rest = document.createElement('dialog');
  rest.id = 'rest';
  rest.addEventListener('cancel', (e) => e.preventDefault());
  document.body.append(rest);
  const source = navigator.webdriver ? 'script' : 'human';
  const btn = (key, text, kind = '') =>
    `<button type="button" class="${kind}" data-learn="${key}">${h(text)}</button>`;
  const select = (key, text, entries, initial = '') =>
    `<label>${h(text)}<select id="${key}">${Object.entries(entries)
      .map(
        ([k, v]) => `<option value="${h(k)}" ${k === String(initial) ? 'selected' : ''}>${h(v)}</option>`,
      )
      .join('')}</select></label>`;
  const hostName = host.toUpperCase();
  const mode = () => {
    $('#mode').textContent = hostName + ' · ' + studyBuild + ' · 离线练习';
    $('#mode').className = 'badge good';
    $('#path').textContent = source === 'script' ? '脚本回归' : '仅本机模拟';
  };
  let dirty = false;
  const history = new Map();
  let warmChoice;
  window.addEventListener('beforeunload', (e) => {
    if (dirty) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  let data,
    origin,
    last,
    active,
    paused = false,
    invalid = false,
    starting = false,
    queuedPause = false;
  let queue, index, round, lesson, reference, step, redo, manualState, probe, lastReady;
  const isPanel = () => active && active !== data.setup && round?.method === 'panel';
  const running = () => isPanel() && !main.hidden;
  const now = () => Math.round(performance.now() - origin);
  function mark(code, latency = 0) {
    if (!active || paused) return;
    const at = now(),
      prior = active.events.at(-1)?.[0] ?? at;
    const delay = Math.min(at - prior, Math.round(latency));
    if (code !== 'io' || delay) active.events.push([at, code, delay]);
  }
  function record(exposure, familiarity) {
    lastReady = null;
    pendingStart = null;
    active = {
      item: round ? exerciseKey(host, round) : host + '/setup',
      exposure,
      ...(familiarity ? { familiarity } : {}),
      events: [],
    };
    last = performance.now();
    invalid = false;
    mark('open');
    return active;
  }
  function panelOnly(open) {
    main.hidden = !open;
    if (!open && sheet.open) sheet.close();
  }
  function focus(selector) {
    const el = $(selector);
    if (!el) return;
    if (el.tagName === 'H1' || el.tagName === 'H2') el.tabIndex = -1;
    el.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function page(body, selector = '#lesson h1') {
    panelOnly(false);
    mode();
    $('#notice').hidden = true;
    area.innerHTML = `<section class="card panel stack learn-page">${body}</section>`;
    focus(selector);
  }
  const tools = () =>
    `<div class="row study-tools"><small data-timer></small>${btn('pause', '暂停离席', 'ghost')}${btn('stop', queue ? '提前结束' : '放弃熟悉', 'ghost')}</div>`;
  function intro() {
    document.title = title;
    dirty = false;
    history.clear();
    warmChoice = null;
    active = null;
    data = null;
    round = null;
    queue = null;
    index = 0;
    lesson = null;
    reference = null;
    $('#sheet').replaceChildren();
    main.replaceChildren();
    page(`<div class="learn-hero"><span>${hostName}　 /　全流程离线评测 · ${studyBuild}</span>
      <h1>从分工到验收，时间花在哪里？</h1>
      <p>用虚构材料走一遍手选流程和实际分工面板，完成后分段对照。也可以单独练习识别推荐错误。</p></div>
      <div class="compare-grid"><div class="estimate-card"><b>先熟悉，再计分</b><p>三道宿主题、手选和面板热身单列。正式练习每组两轮，使用不同材料。</p></div>
      <div class="estimate-card"><b>只有模拟回执</b><p>使用本机内存账本，不读取项目或账号，不连接模型。面板中的许可仅在练习内生效。</p></div></div>
      <p>点击开始才计时。可暂停、提前结束或放弃。切到后台和长时间无操作会使本轮计时不完整。刷新会丢失未导出的评测结果。</p>
      <label class="row"><input id="consent" type="checkbox">我同意记录本次的相对时间、题组、见题情况和操作类别。只在主动导出时保存结果。</label>
      <div class="row spread"><small>不会保存按键内容、自由填写的文字、账号或文件路径。</small>${btn('begin', '开始熟悉 ' + hostName, 'main')}</div>${readerHTML}`);
    mountReader({ $, h });
    const start = $('[data-learn="begin"]');
    start.disabled = true;
    $('#consent').onchange = (e) => (start.disabled = !e.target.checked);
  }
  function setup() {
    if (!$('#consent').checked) return;
    dirty = true;
    session = crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0');
    origin = performance.now();
    probe = 0;
    data = { format: studyFormat, host, source, rounds: [] };
    data.setup = record('unknown');
    showProbe();
  }
  function showProbe() {
    const [text, answers] = probes(host)[probe];
    page(`<div class="row spread"><strong>${hostName} · 熟悉题 ${probe + 1}/3</strong>${tools()}</div><h1>${h(text)}</h1>
      ${answers.map((answer, i) => btn('probe' + i, answer)).join('')}
      <div class="feedback" role="status"></div><small>使用固定回执样例。熟悉题单独计时，不并入正式对照。</small>`);
  }
  function settings() {
    page(`<div class="row spread"><b>${hostName} · 本次设置</b>${tools()}</div><h1>选择练习范围</h1>
      <div class="fields">
        ${select('course', '题组', { all: courses.all, ...subjects, ...newCourses, ...diagnostics, audit: courses.audit, quick: courses.quick }, 'all')}
        ${select('baseline', '手选基线', Object.fromEntries(Object.entries(baselines).filter(([k]) => !['audit', 'quick'].includes(k))), 'reuse')}
        ${select('bank', '正式题材料', materialBanks, '6')}
        ${select('rotation', '完整流程题序', Object.fromEntries(topicOrders.map((ts, i) => [i, ts.map((t) => subjects[t]).join(' → ')])), crypto.getRandomValues(new Uint8Array(1))[0] % 6)}
        ${select('experience', '你之前用过分工面板吗？', { unknown: '不确定', first: '首次使用', returning: '已用过' })}
        ${select('first', '第一组先做哪种流程', { manual: '先手选', panel: '先用面板' }, random() ? 'panel' : 'manual')}
        ${select('quick-first', '核对顺序', { full: '先完整核对', compact: '先快速核对' }, random() ? 'full' : 'compact')}
        ${select('variant', '材料排列', { 0: '甲组', 1: '乙组' }, random())}
      </div>
      <p id="plan-help"></p><div class="row">${btn('configure', '进入不计分练习', 'main')}</div>`);
    const update = () => {
      const quick = $('#course').value === 'quick';
      const advanced = Object.hasOwn(newCourses, $('#course').value);
      const independent = $('#course').value === 'judgment';
      const audit = $('#course').value === 'audit' || quick || independent;
      $('#quick-first').closest('label').hidden = !quick;
      const diagnostic = Object.hasOwn(diagnostics, $('#course').value),
        fresh = diagnostic || quick || advanced;
      $('#baseline option[value="legacy"]').disabled = fresh;
      if (fresh && $('#baseline').value === 'legacy') $('#baseline').value = 'reuse';
      const focus = Object.hasOwn(focused, $('#course').value);
      for (const opt of $('#bank').options)
        opt.disabled = advanced
          ? Number(opt.value) < 10
          : focus
            ? ![8, 9].includes(Number(opt.value))
            : Number(opt.value) >= 8 || (fresh && Number(opt.value) < 6);
      if ($('#bank').selectedOptions[0]?.disabled) $('#bank').value = advanced ? '10' : focus ? '8' : '6';
      const legacy = $('#baseline').value === 'legacy';
      $('#first').disabled = audit;
      $('#rotation').disabled = legacy || $('#course').value !== 'all';
      $('#rotation').closest('label').hidden = $('#rotation').disabled;
      $('#bank').closest('label').hidden = (audit && !quick && !independent) || legacy;
      $('#baseline').closest('label').hidden = audit;
      $('#first').closest('label').hidden = audit;
      $('[data-learn=configure]').textContent = independent ? '进入独立首判' : '进入不计分练习';
      $('#plan-help').textContent = independent
        ? '十二份虚构交付，先独立选择，再看核对依据。不会发出任务或修改真实记录。'
        : advanced
          ? '两种补交情况，各走手选与面板。检查两次退回的编号、再授权与最终实测声明。'
          : diagnostic
            ? ({
                mixed: '八份不同编号的初稿，混排完整、缺件、否定与清单复述。每份独立核对。',
                retry: '两轮补交，记录退回、再次授权和实际提交。',
                relay: '四轮交接，分别核对已配置和需要修正的范围。',
              }[$('#course').value] ??
                ($('#course').value === 'verdict'
                  ? '四份回执，缺件与完整件混排。两种路径都提供编号对照。'
                  : '手选和面板各一轮，分别记录每个步骤。')) +
              '短练习只作诊断，单独报告。请按实际情况选择是否见过同一份材料。'
            : quick
              ? '完整与快速核对各热身一次，再对照两份不同短文案。展开或改用完整核对时保留操作记录，单列混合路径。'
              : audit
                ? (legacy ? '原版 v1 · ' : '') +
                  '本组只看面板。有的推荐存在错配，也有完全正确的对照。只核对和确认，不启动。'
                : (legacy
                    ? '沿用 P7.7 题目和单面板热身，可导出 v1。'
                    : '手选和面板各热身一次，使用 v7 记录。已练习过可换另一套材料，仍请按实际见题情况选择。' +
                      ($('#baseline').value === 'reuse'
                        ? '仅沿用已完成的匹配设置，每次交接单独选。'
                        : $('#baseline').value === 'reset'
                          ? '正式题仅从手选热身后的设置开始，题内仍可沿用，交接仍需选择。'
                          : '')) +
                  '先后顺序与材料排列已独立随机选择，可手动交换。完整流程包含三组，交替手选和面板先行。配置与熟悉时间单列。';
    };
    $('#course').onchange = $('#baseline').onchange = update;
    update();
  }
  function configure() {
    for (const k of ['course', 'experience', 'first', 'variant']) data[k] = $('#' + k).value;
    data.variant = Number(data.variant);
    if (data.course === 'quick' || $('#baseline').value !== 'legacy') {
      Object.assign(data, { format: studyFormatV7, build: studyBuild, session });
      data.baseline = data.course === 'audit' ? 'audit' : $('#baseline').value;
      data.rotation = data.course === 'all' ? Number($('#rotation').value) : 0;
      if (data.course !== 'audit') data.bank = Number($('#bank').value);
    }
    if (data.format === studyFormat)
      for (const event of data.setup.events)
        if (['background', 'timeout'].includes(event[1])) event[1] = 'idle';
    if (data.course === 'audit') data.first = 'panel';
    if (data.course === 'judgment') {
      data.first = 'manual';
      data.baseline = 'blank';
    }
    if (data.course === 'quick') {
      data.first = $('#quick-first').value;
      data.baseline = 'quick';
    }
    mark('finish');
    active = null;
    document.title =
      title +
      ' · ' +
      courses[data.course] +
      ' · ' +
      baselines[data.baseline ?? 'legacy'] +
      (data.bank ? ' · ' + materialBanks[data.bank] : '') +
      ' · ' +
      session;
    queue = schedule(data);
    next();
  }
  const warm = () => round.topic === 'warm';
  const modeLabel = () =>
    round.style ? (round.style === 'compact' ? '快速核对' : '完整核对') : methods[round.method];
  const label = () => {
    const n = queue.filter((r) => r.topic === 'warm').length;
    return warm()
      ? '不计分练习 · ' + modeLabel()
      : (round.fault ? '推荐核验' : courses[round.topic]) +
          ' · ' +
          (index - n + 1) +
          '/' +
          (queue.length - n);
  };
  function next() {
    round = queue[index];
    writePending = false;
    lesson = material(host, round);
    page(`<span class="badge">计时已停止　·　${label()}</span><h1>${modeLabel()}　/　${h(lesson.title)}</h1>
      <p>${warm() ? '本题用于熟悉分工、确认与验收。完成后再进入正式评测。' : round.topic === 'judgment' ? '独立选择后才展示核对依据。仅作诊断，不签发许可。' : round.fault ? '本题只核对推荐及交接边界。' : round.method === 'manual' ? '直接填写分工，逐项查看固定回包。不经过插件审批。' : '使用分工面板核对许可并逐项验收，根据前序结果继续后续任务。'}</p>
      ${!warm() ? `<b>材料代号 · ${h(materialLabel(host, round))}</b>${select('seen', '以前是否看过这份材料？', { '': '请主动选择', new: '首次见题', repeat: '已见过', unknown: '不确定 / 只练习' })}${data.format === studyFormatV7 ? `<small>见过相似题型或熟悉操作，仍可对全新材料选“首次见题”。</small>${select('familiar', '本场练习开始前，练过这类操作吗？', { unknown: '不确定', first: '首次练习', repeat: '已练过' })}` : ''}<small id="eligible" role="status"></small>` : ''}
      <div class="row">${btn('start', warm() ? '开始熟悉' + modeLabel() : '开始本轮', 'main')}${btn('end', '到此结束')}</div>`);
    if (!warm()) {
      const previous = queue.findIndex((d, i) => i < index && d.topic === round.topic);
      if (previous >= 0 && $('#familiar')) {
        $('#familiar').value = data.rounds[previous].familiarity;
        $('#familiar').disabled = true;
      }
      const seen = $('#seen'),
        button = $('[data-learn="start"]');
      const eligibility = () => {
        button.disabled = !seen.value;
        const prior =
          queue[index - 1]?.topic === round.topic && data.rounds[index - 1]?.exposure !== 'new';
        $('#eligible').textContent =
          Object.hasOwn(diagnostics, round.topic) || Object.hasOwn(newCourses, round.topic)
            ? '短练习单列，不进入完整流程的时间对照。'
            : round.fault
              ? '独立核验不作手选比较。'
              : !seen.value
                ? '请按实际情况选择。只有两轮首次见题且计时有效才能比较。'
                : prior || seen.value !== 'new'
                  ? '本组仅作练习，保留动作与读数，不计算手选差额。'
                  : '本轮符合见题条件。配对还需两轮完成且计时有效。';
      };
      seen.onchange = eligibility;
      eligibility();
    }
  }
  function guide() {
    return `<div class="row spread"><b>${label()}　/　${modeLabel()}</b>${tools()}</div>
      <p>${h(lesson.brief)}</p>
      <div class="learn-reference">${reference.map((r) => `<div><b>${r.id} · ${h(r.title)}</b><span>${h(r.person)} · ${h(r.model)} / ${h(r.effort)}</span><small>接收来源　${h(r.receive.join('、') || '无')}</small></div>`).join('')}</div>`;
  }
  async function start() {
    const exposure = $('#seen')?.value ?? 'unknown',
      familiarity = $('#familiar')?.value;
    const { course, first, variant } = data;
    if (course === 'judgment') {
      data.rounds.push(record(exposure, familiarity));
      mark('ready');
      judgmentPage();
      return;
    }
    const { id, reference: rows } = await api('lesson', {
      course,
      first,
      variant,
      index,
      ...(data.format === studyFormatV7 ? { format: data.format } : {}),
      ...(data.baseline ? { baseline: data.baseline, rotation: data.rotation } : {}),
      ...(data.bank ? { bank: data.bank } : {}),
    });
    reference = rows;
    if (data.baseline === 'reset' && !warm() && round.method === 'manual') {
      history.clear();
      if (warmChoice) history.set(warmChoice.person, warmChoice);
    }
    if (id) await load(id);
    step = 0;
    redo = 0;
    data.rounds.push(record(exposure, familiarity));
    page(`<h1>${h(lesson.title)}</h1>${guide()}<div>${btn('ready', '已读约定，开始分工', 'main')}</div>`);
  }
  function judgmentPage(first) {
    const { brief, text, proof, delivery, reason, expected } = lesson;
    const buttons = Object.entries(choices)
      .map(([key, label]) => btn((first ? 'final-' : 'vote-') + key, label))
      .join('');
    const context = proof
      ? '<p>独立实测声明 · 已通过 · 入参未变 · ' +
        h(proof.scope) +
        '</p><pre>' +
        h(proof.basis) +
        '</pre>'
      : '';
    let analysis = '';
    if (first) {
      const report = checkDelivery(delivery, text);
      const issues = [...report.errors, ...report.warnings, proof && passIssue(proof)].filter(Boolean);
      analysis =
        '<div class="note hint"><b>首次选择 · ' +
        choices[first] +
        '　建议 · ' +
        choices[expected] +
        '</b><p>' +
        h(reason) +
        '</p><p>' +
        h(issues.join('。') || '结构符合约定，仍须核实事实和范围。') +
        '</p></div>';
    }
    page(
      '<div class="row spread"><b>' +
        label() +
        '</b>' +
        tools() +
        '</div><h1>' +
        h(lesson.title) +
        '</h1><p>' +
        h(brief) +
        '</p><pre>' +
        h(text) +
        '</pre>' +
        context +
        analysis +
        '<p>' +
        (first ? '保留首次选择，请记录最终决定。' : '请先按约定独立判断。范围不明确时可先核实。') +
        '</p><div class="row">' +
        buttons +
        '</div>',
    );
  }
  function ready() {
    mark('ready');
    if (isPanel()) {
      area.innerHTML = `<section class="card panel stack guide">${guide()}<p id="guide-step" role="status"></p></section>`;
      panelOnly(true);
      decorate();
      sync();
      focus('#main h1');
    } else assignment();
  }
  function feedback(text) {
    const el = $('#lesson .feedback');
    if (el) {
      el.textContent = text;
      el.scrollIntoView({ block: 'nearest' });
    }
  }
  function assignment() {
    manualState = 'assign';
    const r = reference[step];
    const field = (key, text, values) =>
      select(key, text, {
        '': '请选择',
        ...Object.fromEntries([...new Set([...values, r[key]])].map((v) => [v, v])),
      });
    page(
      `${guide()}<h1>${r.id} · ${h(r.title)}</h1>
      <div class="fields">
      ${field('person', '人设', ['文档编辑', '工程师', '运营', '发布负责人'])}
      ${field('model', '模型', host === 'codex' ? ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6-luna'] : ['deepseek-flash'])}
      ${field('effort', '档位', host === 'codex' ? ['low', 'medium', 'high', 'max'] : ['off', 'low', 'high', 'max'])}
      ${step ? select('receive', '本次交接内容', { '': '请选择', none: '不接收', ...Object.fromEntries(reference.slice(0, step).map((r) => [r.id, '仅接收 ' + r.id])) }) : ''}
      </div><div class="feedback" role="status"></div><div>${btn('send', '提交并查看回包', 'main')}</div>`,
      '#lesson h1',
    );
    if (round.stable && round.topic === 'relay' && step > 0)
      $('#receive').value = lesson.initial.draft.tasks[step].receiveFrom[0] ?? 'none';
    if (data.baseline) {
      for (const key of ['person', 'model', 'effort', 'receive']) {
        $('#lesson #' + key)?.addEventListener('focus', () => mark(key + (step + 1)));
      }
      for (const key of ['person', 'model', 'effort']) {
        $('#lesson #' + key)?.addEventListener('change', () => mark('modified' + (step + 1)));
      }
      if (['reuse', 'reset'].includes(data.baseline)) {
        const choice = reuseChoice(host, r, history.get(r.person) ?? history.get('last'));
        if (choice.match) mark('reuse' + (step + 1));
        const hint = document.createElement('small');
        hint.textContent = choice.note;
        $('#lesson .fields').before(hint);
        if (choice.match || choice.model) {
          const reset = document.createElement('button');
          reset.type = 'button';
          reset.textContent = '恢复本项初始设置';
          const restore = () => {
            for (const k of ['person', 'model', 'effort']) $('#lesson #' + k).value = choice[k];
          };
          restore();
          reset.onclick = () => {
            restore();
            mark('restore' + (step + 1));
            feedback('已恢复分工字段。接收范围仍需独立核对。');
          };
          $('#lesson .fields').after(reset);
        }
      }
    }
    $('#lesson #person').focus({ preventScroll: true });
  }
  function manualSend() {
    const r = reference[step];
    if (manualState === 'assign') {
      const bad = ['person', 'model', 'effort', ...(step ? ['receive'] : [])].find(
        (k) => $('#' + k).value !== (k === 'receive' ? (r.receive[0] ?? 'none') : r[k]),
      );
      if (bad) {
        mark(
          data.format === studyFormatV7 && bad === 'receive'
            ? ($('#receive').value ? 'differentReceive' : 'emptyReceive') + (step + 1)
            : data.baseline
              ? 'bad' + bad[0].toUpperCase() + bad.slice(1) + (step + 1)
              : 'wrongRoute',
        );
        feedback(
          '请对照约定核对' + { person: '人设', model: '模型', effort: '档位', receive: '接收范围' }[bad],
        );
        $('#' + bad).focus();
        return;
      }
    }
    if (lesson.steps[step].lost) {
      mark('lost');
      manualState = 'lost';
      page(`${guide()}<h1>回执尚未返回</h1><p>已提交，连接中断。原运行号 R1。</p>
        <div class="row">${btn('reconcile', '核对原运行 R1')}${btn('resend', '重新提交')}</div><div class="feedback" role="status"></div>`);
    } else {
      mark('send');
      manualReply();
    }
  }
  function evidence(id) {
    const text = receiptNote(host, round.topic, id);
    return text ? `<div class="note hint">${h(text)}</div>` : '';
  }
  function manualReply() {
    manualState = 'reply';
    const s = lesson.steps[step];
    const raw = [s.incomplete, s.again][redo] ?? s.reply;
    const signals = ['verdict', 'mixed', 'retry', 'relay'].includes(round.topic)
      ? receiptSignals(s.task, { result: { text: raw } })
      : [];
    page(`${guide()}<h1>${s.task.id} · 核对交付</h1><div class="compare-grid receipt"><div><b>验收条件</b><p>${h(s.task.acceptance)}</p></div>
      <div><b>原始交付</b><pre>${h(raw)}</pre></div></div>
      ${signals.map((x) => `<p class="note ${x.attention ? 'caution' : 'hint'}">${h(x.label)} · ${h(x.detail)}</p>`).join('')}
      ${evidence(s.task.id)}
      <div class="row">${btn('pass', '验收', 'main')}${btn('missing', '缺少资料，退回补证')}</div>
      <div class="feedback" role="status"></div>`);
  }
  function assess(missing) {
    const needs = !![lesson.steps[step].incomplete, lesson.steps[step].again][redo];
    if (needs !== missing) {
      mark(data.format === studyFormatV7 ? (missing ? 'wrongReturn' : 'wrongAccept') : 'wrongDecision');
      feedback('请对照本项要求与已经给出的材料，再核对一次。');
      return;
    }
    if (missing) {
      mark('return');
      redo++;
      manualState = 'retry';
      page(
        `${guide()}<h1>原回包已退回</h1><p>沿用本项分工和接收范围，等待你重新提交。</p><div>${btn('send', '要求补齐证据', 'main')}</div>`,
      );
    } else {
      mark('accept');
      redo = 0;
      if (['reuse', 'reset'].includes(data.baseline)) {
        const { person, provider, model, effort } = reference[step];
        const choice = { person, provider, model, effort };
        if (warm()) warmChoice = choice;
        history.set(person, choice);
        history.set('last', choice);
      }
      step++;
      if (step === reference.length) finish();
      else assignment();
    }
  }
  function permitted(action, id) {
    if (action === 'lookupWrite') return true;
    if (
      (round?.topic === 'evidence' || round?.condition === 'repair') &&
      ((['context', 'reviewContext', 'previewContext'].includes(action) && id === 'C') ||
        action === 'save')
    )
      return true;
    if (action === 'compactReview' || action === 'toFullReview') return round?.style === 'compact';
    if (round?.fault)
      return (
        fixes.includes(action) ||
        ['close', 'all', 'review', 'detail', 'confirm', 'expandReview', 'jumpReview'].includes(action)
      );
    return allowed.includes(action);
  }
  function filter(root) {
    for (const el of root.querySelectorAll('[data-do]'))
      if (!permitted(el.dataset.do, el.dataset.id)) el.hidden = true;
  }
  function decorate() {
    mode();
    filter(main);
    const next = main.querySelector('.next-work');
    if (next) next.hidden = !!(round?.fault || round?.style);
    for (const card of main.querySelectorAll('aside > section')) {
      if (card.querySelector('#scenario,[data-do="compare"],[data-do="timeEditor"]')) card.hidden = true;
    }
    if (round?.fault) {
      const sub = main.querySelector('[data-do="review"] + p');
      if (sub) sub.textContent = '推荐核验只签发练习许可，本组不启动。';
    }
  }
  function modal() {
    if (!running()) return;
    filter(sheet);
    if (round.style && sheet.querySelector('[data-do=confirm]')) {
      const full = sheet.querySelector('.full-review');
      mark(full ? 'compactShown' : 'fullShown');
      if (full !== null)
        full.addEventListener(
          'toggle',
          () => {
            if (full.open && full.isConnected && running() && !paused) mark('expandQuick');
          },
          {},
        );
    }
    const accept = sheet.querySelector('[data-do="doAccept"]');
    if (accept && round.topic === 'resubmit' && !accept.disabled && $('#proof-status')) {
      $('#proof-scope').value = '独立回放三项';
      $('#proof-basis').value = '固定回执三项均通过';
      $('#proof-basis').readOnly = $('#proof-scope').readOnly = true;
      $('#proof-status')
        .closest('fieldset')
        .insertAdjacentHTML(
          'afterbegin',
          '<p>练习固定记录 · 回放三项均通过，入参未变。请自行选择结论及入参状态。</p>',
        );
    }
    if (accept && modern()) mark(accept.disabled ? 'disabledAccept' : 'enabledAccept');
    if (accept)
      sheet.querySelector('.receipt').insertAdjacentHTML('afterend', evidence(accept.dataset.id));
    if (round.fault && round.fault !== 'clean') {
      const edit = sheet.querySelector('[data-do="prepareRow"],[data-do="previewContext"]');
      if (edit?.dataset.id === 'B') {
        const field = {
          role: '#person',
          effort: '#restore-route',
          transfer: '#ctx-sources [name=receive]',
        }[round.fault];
        sheet
          .querySelector(field)
          ?.addEventListener(round.fault === 'effort' ? 'click' : 'change', () => mark('identify'), {
            once: true,
          });
      }
    }
    sheet.querySelector('.dialog-head').insertAdjacentHTML('beforeend', tools());
    const title = sheet.querySelector('#sheet-title');
    if (title.textContent.startsWith('核对 ') && sheet.querySelector('[data-do="confirm"]')) {
      sheet
        .querySelector('.content')
        .insertAdjacentHTML('afterbegin', `<div class="note hint">${h(lesson.brief)}</div>`);
    }
    for (const key of ['finding', 'minutes', 'severe'])
      sheet
        .querySelector('#' + key)
        ?.closest('label')
        ?.setAttribute('hidden', '');
    // Only the fixed assignment controls are used. No free-form input is needed.
    for (const input of sheet.querySelectorAll('textarea,input[type=text],input:not([type])'))
      input.readOnly = true;
  }
  const modern = () => data?.format === studyFormatV7;
  const mask = (ids) => ids.reduce((n, id) => n | (1 << (id.charCodeAt(0) - 65)), 0);
  function selection(ids) {
    if (running() && !writePending && modern() && !paused && live()) mark('pick' + mask(ids));
  }
  document.addEventListener('change', (event) => {
    if (
      event.isTrusted &&
      running() &&
      modern() &&
      event.target.id === 'return-reason' &&
      event.target.value === 'materials'
    ) {
      mark('listMaterials');
      mark('previewGap');
    }
  });
  let pendingDecision,
    pendingStart,
    writePending = false;
  function action(key, id, selection = []) {
    if (!running() || !permitted(key, id) || paused || !live()) return false;
    if (writePending) return true;
    if (['edit', 'reviewEdit', 'reviewContext', 'context'].includes(key))
      mark(round.topic === 'evidence' || round.condition === 'repair' ? 'handoff' : 'edit');
    if (modern() && ['context', 'reviewContext'].includes(key) && !round.fault)
      mark('beforeEdit' + mask(selection));
    if (key === 'accept') mark('inspect');
    if (modern()) {
      if (['locateTask', 'reviewTask'].includes(key))
        mark((key === 'locateTask' ? 'locate' : 'direct') + (id.charCodeAt(0) - 64));
      const gesture = {
        review: 'openCheck',
        compactReview: 'openQuick',
        confirm: 'confirmClick',
        confirmRun: 'confirmClick',
        cancelMaterials: 'cancelMaterials',
        toFullReview: 'switchFull',
      }[key];
      if (gesture) mark(gesture);
    }
    if (['doAccept', 'returnWork'].includes(key)) pendingDecision = { id, began: performance.now() };
    if (key === 'materials' && modern()) {
      mark('chooseMaterials');
      mark('previewGap');
    }
    return true;
  }
  function response(action, b, ok, value, delay) {
    if (!running()) return;
    if (action === 'assess') pendingDecision = null;
    let code = 'io';
    if (ok) {
      if (action === 'review') code = 'review' + mask(b.ids);
      else if (action === 'confirm') code = 'approve' + mask(value.permits.map((p) => p.task));
      else
        code =
          {
            start: value.state === 'unknown' ? 'lost' : 'send',
            assess: b.feedback?.reason === 'pass' ? 'accept' : 'return',
            reconcile: 'reconcile',
            preview: 'preview',
            revise: 'save',
          }[action] ?? 'io';
    } else if (data.format === studyFormatV7 && !value && ['assess', 'revise'].includes(action)) {
      writePending = true;
      code = action === 'revise' ? 'saveIO' : b.feedback.reason === 'pass' ? 'acceptIO' : 'returnIO';
    } else if (modern() && ['confirm', 'start'].includes(action) && value?.code !== 'LAB_MISMATCH') {
      code = (action === 'confirm' ? 'deny' : 'noStart') + refusalCode(value);
    } else if (value?.code === 'LAB_MISMATCH') {
      code =
        {
          assess:
            data.format === studyFormatV7
              ? b.feedback?.reason === 'pass'
                ? 'wrongAccept'
                : value.details?.reason === 'wrongReason'
                  ? 'wrongReason'
                  : 'wrongReturn'
              : 'wrongDecision',
          confirm: round.topic === 'evidence' || round.condition === 'repair' ? 'wrongHandoff' : 'blind',
          preview: 'wrongEdit',
          revise: 'wrongEdit',
        }[action] ?? 'io';
    }
    mark(code, delay);
    if (!modern()) return;
    if (action === 'start') {
      // Only keep the unresolved permit in memory. Never export its ID or repeat the request.
      pendingStart = code === 'noStartIO' ? b.permit : null;
      if (ok) received(value);
    }
    if (action === 'view' && ok && pendingStart) {
      const run = value.runs.find((r) => r.permit === pendingStart);
      if (run && ['completed', 'unknown'].includes(run.state)) {
        pendingStart = null;
        mark('foundRun');
        mark(run.state === 'unknown' ? 'lost' : 'send');
        received(run);
      }
    }
  }
  function received(value) {
    if (value.task === 'C') {
      const refs = value.inputs?.map((x) => x.from);
      mark(Array.isArray(refs) ? 'received' + mask(refs) : 'receivedUnknown');
    }
  }
  function sync() {
    pendingDecision = null;
    if (!running()) return;
    if (queuedPause) {
      const reason = queuedPause;
      queuedPause = false;
      pause(true, reason);
    }
    if (paused) return;
    if (writePending) {
      $('#guide-step').textContent = '请重新读取原记录，或提前结束并保留记录。未重复提交。';
      return;
    }
    const rows = current().rows;
    if (rows.every((r) => r.state === (round.fault ? 'approved' : 'accepted'))) {
      finish();
      return;
    }
    const task = nextWork(rows);
    if (
      modern() &&
      !round.fault &&
      task &&
      !sheet.open &&
      ['pending', 'approved', 'failed', 'invalidated', 'revoked'].includes(task.state)
    ) {
      const key = task.id + '-' + (task.run?.feedback ? task.run.id : '');
      if (lastReady !== key) {
        lastReady = key;
        mark('available' + (task.id.charCodeAt(0) - 64));
      }
    }
    const needsTransfer =
      (round.topic === 'evidence' || round.condition === 'repair') &&
      !rows[2].contract.receiveFrom?.includes('B');
    const transfer = 'C 等待 A、B，只接收 B。请在交接范围中仅勾选 B，预览并保存。';
    const guide = $('#guide-step');
    if (round.style === 'compact' && task?.state === 'pending') {
      guide.textContent = '本轮请点任务 A 的“快速核对 · 试用”。需要时可展开完整核对。';
      return;
    }
    guide.textContent = round.fault
      ? '对照上方约定核对全部分工。必要时调整并预览保存，最后一起确认。'
      : needsTransfer && task?.id === 'C'
        ? transfer
        : workHint(task);
    if (['engineering', 'recovery'].includes(round.topic) && task?.state === 'unknown') {
      guide.textContent +=
        host === 'codex'
          ? ' 只按同一线程累计差计量。换线程后原轮待核对，不能跨线程相减。'
          : ' 首次请求和工具续步各占一次名额，对账不占新名额。重试受上限约束。';
    }
    if (needsTransfer && task?.id !== 'C') {
      const later = document.createElement('small');
      later.textContent = '稍后处理 · ' + transfer;
      guide.append(document.createElement('br'), later);
    }
  }
  function finish() {
    mark('finish');
    active = null;
    index++;
    if (index === queue.length) result();
    else next();
  }
  function result() {
    active = null;
    panelOnly(false);
    results({ $, h, page, btn, session }, data, () => {
      dirty = false;
    });
  }
  function pause(auto, reason = document.hidden ? 'background' : 'timeout') {
    if (!active || paused) return;
    if (isBusy() || starting) {
      if (auto && !queuedPause) queuedPause = reason;
      return;
    }
    mark(auto ? (modern() || active === data.setup ? reason : 'idle') : 'pause');
    invalid ||= auto;
    paused = true;
    rest.innerHTML = `<section class="panel stack"><h2>${auto ? '本轮计时已中断' : '已暂停离席'}</h2><p>${auto ? (reason === 'background' ? '页面离开前台' : '长时间无操作') + '，继续后仅保留操作记录。' : '离席时间会单列，返回后继续原步骤。'}</p>${btn('resume', '继续本轮', 'main')}</section>`;
    rest.showModal();
  }
  function live() {
    if (!active || paused) return false;
    if (document.hidden || performance.now() - last > 60000) {
      pause(true);
      return false;
    }
    return true;
  }
  function stop() {
    sheet.close();
    mark('stop');
    active = null;
    if (!queue) {
      intro();
      return;
    }
    result();
  }
  for (const key of ['pointerdown', 'keydown', 'input', 'wheel'])
    document.addEventListener(
      key,
      () => {
        if (live()) last = performance.now();
      },
      { capture: true, passive: true },
    );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause(true, 'background');
  });
  setInterval(() => {
    if (!live()) return;
    const events = active.events;
    let away = 0;
    for (const [i, event] of events.entries())
      if (event[1] === 'resume') away += event[0] - events[i - 1][0];
    for (const x of document.querySelectorAll('[data-timer]'))
      x.textContent = invalid ? '计时已中断' : Math.floor((now() - events[0][0] - away) / 1000) + ' 秒';
  }, 500);
  const handlers = {
    begin: setup,
    configure,
    start,
    ready,
    send: manualSend,
    pass: () => assess(false),
    missing: () => assess(true),
    reconcile: () => {
      mark('reconcile');
      manualReply();
    },
    resend: () => {
      mark('wrongRecovery');
      feedback('原运行仍可能完成，不能直接重发。');
    },
    pause: () => pause(false),
    stop,
    end: result,
    clear: intro,
  };
  document.addEventListener('click', async (event) => {
    const key = event.target.closest('button[data-learn]')?.dataset.learn;
    if (!key || isBusy() || starting) return;
    if (key === 'resume') {
      if (document.hidden || !paused) return;
      rest.close();
      paused = false;
      last = performance.now();
      mark('resume');
      sync();
      return;
    }
    if (active && !live()) return;
    if (round?.topic === 'judgment' && active && /^(vote|final)-(accept|reject|clarify)$/.test(key)) {
      mark(key);
      if (key.startsWith('vote-')) judgmentPage(key.slice(5));
      else finish();
      return;
    }
    if (key.startsWith('probe')) {
      if (Number(key.slice(5)) !== probes(host)[probe][2]) {
        mark('probeError');
        feedback(
          (host === 'codex'
            ? ['同一线程请用本轮累计减去上轮累计。', '不同线程的累计值不能相减。']
            : [
                '每一次实际放行均占用请求名额。',
                '首次 1 次 + 工具续步 1 次，已达上限 2 次。对账不会重置名额，不能再重试。',
              ])[probe] ?? '没有终态回执时，原运行可能仍会完成。',
        );
        return;
      }
      mark('probe');
      probe++;
      if (probe === 3) settings();
      else showProbe();
      return;
    }
    if (key === 'start') {
      if ($('#seen') && !$('#seen').value) return;
      starting = true;
      try {
        await start();
      } catch (e) {
        page(`<h1>无法读取本轮</h1><p>${h(e.message)}</p>${btn('end', '查看已有记录')}`);
      } finally {
        starting = false;
        if (document.hidden) pause(true, 'background');
      }
    } else if (key === 'clear') {
      starting = true;
      try {
        await api('clearLesson');
      } finally {
        starting = false;
        intro();
      }
    } else handlers[key]?.();
  });
  intro();
  function duplicate(id) {
    if (running() && !paused && data.format === studyFormatV7 && pendingDecision?.id === id)
      mark('repeatSubmit', performance.now() - pendingDecision.began);
  }
  return {
    response,
    request(action) {
      if (running() && modern() && ['confirm', 'start'].includes(action)) mark(action + 'Request');
    },
    refreshFailed() {
      if (running() && modern()) {
        writePending = true;
        mark('refreshFailed');
      }
    },
    refreshed() {
      if (running() && modern()) {
        writePending = false;
        mark('refreshed');
      }
    },
    foundWrite(kind) {
      if (!running()) return;
      writePending = false;
      if (data.format === studyFormatV7) mark('foundWrite');
      mark(kind);
    },
    recovered(ids) {
      if (running() && modern()) mark('recovered' + mask(ids));
    },
    blocked(code) {
      if (running() && modern()) mark('local' + refusalCode({ code }));
    },
    restored(ids, conflict) {
      if (running() && modern() && !round.fault) mark((conflict ? 'conflict' : 'restored') + mask(ids));
    },
    action,
    decorate,
    modal,
    sync,
    duplicate,
    selection,
    allowsCompact: () => round?.style === 'compact',
  };
}
