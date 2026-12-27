import { looksLikeAdjustment, questions, adjust, clarify, differences } from './dialogue.mjs';
const num = (n) => (n == null ? '未知' : n.toLocaleString('zh-CN'));
const tag = (cmd, label, primary = false, more = '') =>
  `<button type="button" data-talk="${cmd}" class="${primary ? 'main' : ''}" ${more}>${label}</button>`;
export function conversation({ el, api, h, get, set, lock, compare, active }) {
  const stateName = (s) =>
    ({
      completed: '已收到',
      failed: '失败',
      unknown: '待对账',
      quarantined: '已隔离',
      running: '运行中',
      sending: '发送中',
      claimed: '已领取',
      interrupted: '已中断',
    })[s] ?? s;
  let answers = [],
    history = [],
    mode = 'local',
    quote,
    proposal,
    receipt,
    error = '',
    line = 8192,
    asked = '',
    log = [],
    input = '',
    hint = '',
    past;
  const $ = (s) => el.querySelector(s);
  const options = () => [
    ...(asked && !answers.includes('followup')
      ? [{ key: 'followup', text: asked, label: '补充要求', options: [] }]
      : []),
    ...questions(get(), answers),
  ];
  function notice(s) {
    const box = $('.cv-error');
    if (box) {
      box.textContent = s;
      box.hidden = !s;
    }
  }
  function draw() {
    if (!active() || !get()) return;
    const p = get(),
      list = options(),
      q = list[0];
    const tabs = `<div class="cv-bar"><div class="cv-tabs">${[
      ['local', '本地澄清'],
      ['edit', '调整分工'],
      ['model', '模型建议'],
    ]
      .map(([k, v]) => tag(k, v, false, `aria-pressed="${k === mode}"`))
      .join('')}</div>
   <div class="cv-meta">${history.length ? tag('undo', '撤销上次') : ''}${log.length ? tag('history', '对话 ' + log.length) : ''}<span>${mode === 'model' ? '单次授权' : '本地免费'}</span></div></div>`;
    const entry = (placeholder, cmd, label) =>
      `<form class="cv-entry"><input type="text" id="cv-text" autocomplete="off" maxlength="${cmd === 'answer' ? 100 : 200}" value="${h(input)}" aria-label="${placeholder}" placeholder="${placeholder}">${tag(cmd, label, true)}</form>`;
    let body;
    if (proposal) {
      const next = proposal.next;
      const lines = differences(p, next);
      body = `<div class="cv-diff"><div class="cv-bar"><strong>${h(proposal.title)}</strong><span>预计 Token　${num(p.forecast.tokens)} → ${num(next.forecast.tokens)}</span></div>
      <div>预估上沿　${num(p.forecast.high)} → ${num(next.forecast.high)} Token · 暂停线按上沿判断</div>
      ${proposal.model ? '<p>建议将替换步骤、身份与验收补充，清除本次记忆引用，沿用原预算。所有前序默认只等待，不接收正文。可在采用后逐项设置交接。</p>' : ''}
      <ul>${lines.map((x) => '<li>' + h(x) + '</li>').join('') || '<li>分工没有变化</li>'}</ul>
      ${[...next.problems, ...next.notices].map((x) => '<small>' + h(x) + '</small>').join('')}
      <div class="cv-actions">${tag('reject', '保留原方案')}${tag('apply', '采用修改', true)}<small>仅修改预览，不会启动任务</small></div></div>`;
    } else if (mode === 'local') {
      body = q
        ? `<div class="cv-bar"><strong>${h(q.text)}</strong><small>还有 ${list.length} 项可补充</small></div>
     <div class="cv-actions">${q.options.map((v, i) => tag('choice', h(v), false, 'data-choice="' + i + '"')).join('')}${tag('skip', '跳过')}${tag('skipAll', '先看方案')}</div>
     ${entry(q.key === 'budget' ? '输入 Token 数量' : '输入回答，也可以直接调整分工', 'answer', '预览补充')}`
        : `<div class="cv-bar"><strong>可以直接核对下方分工</strong>${tag('restart', '重新检查需求')}</div>${entry('例如，去掉运营，让文案作者多写两个版本', 'editSend', '预览调整')}`;
    } else if (mode === 'edit') {
      body = `<strong>想怎样调整？</strong><div class="cv-actions">${['并发改为 1', '预算改为 10000', '增加审阅员', 'T2 只等待 T1'].map((s) => tag('example', s)).join('')}</div>
     ${entry('例如，T1 换成文档编辑，启动上限改为 3', 'editSend', '预览调整')}
     <small>支持按编号或身份增删步骤、换人、改交接和版本数。预算默认指正式分工的 Token 暂停线。</small>`;
    } else if (mode === 'history') {
      body = `<ul class="cv-scroll">${log.map((x) => '<li>' + h(x) + '</li>').join('')}</ul>${tag('local', '返回澄清')}`;
    } else {
      body = !p.live
        ? `<strong>当前为模拟面板</strong><p>本地澄清和调整可免费使用。需要模型建议时，请从真实 Codex 或 DSH 面板进入。</p>`
        : `<div class="cv-bar"><strong>请规划顾问另拟一份分工</strong>${tag('receipts', '规划记录')}</div>
     <small>仅发送上方目标和固定规划规则。已采纳的澄清包含在目标中。项目记忆、文件、技能正文与现有步骤不会发送。与正式任务分开计费。</small>
     <div class="cv-actions"><label>单次规划 Token 暂停线 <input type="number" min="1" max="10000000000" id="cv-limit" value="${h(line)}"></label>${tag('quote', '免费估算')}</div>
     ${
       quote
         ? `<section class="cv-quote"><strong>${h(quote.model)} · ${h(quote.effort)}</strong>　仅启动 1 次 · ${quote.requests === 1 ? '最多 1 次请求' : '请求次数未知'} · 不自动重试
     <p>预计 ${num(quote.tokens)} Token · 预估上沿 ${num(quote.high)} · 暂停线 ${num(quote.tokenLine)}</p>
     <details><summary>核对完整发送内容</summary><pre>${h(quote.content)}</pre></details>
     ${
       quote.blocked
         ? '<b>预估上沿超过暂停线，已阻止调用。可继续本地规划。</b>'
         : `<small>预估不能保证实际扣费上限。两分钟有效，关闭页面不会撤回已发送的请求。</small>
      <label><input type="checkbox" id="cv-consent"> 我同意仅发送本次规划内容，并承担这一次模型调用的额度消耗</label>
      ${tag('ask', '授权并请求一次建议', true, 'disabled')}`
     }</section>`
         : ''
     }
     ${past ? '<div class="cv-scroll">' + (past.map((r) => '<div>' + h(new Date(r.at).toLocaleString()) + ' · ' + h(stateName(r.state)) + ' · ' + num(r.tokens) + ' Token · ' + h(r.run.slice(0, 8)) + '</div>').join('') || '还没有规划调用记录') + '</div>' : ''}`;
    }
    el.innerHTML = `${proposal ? '' : tabs}${body}
    ${receipt ? `<div class="cv-receipt">规划回执 ${h(receipt.run.slice(0, 8))} · ${h(stateName(receipt.state))} · ${num(receipt.tokens)} Token · ${receipt.requests == null ? '请求数未知' : num(receipt.requests) + ' 次请求'}</div>` : ''}
    ${hint ? '<div class="cv-hint">' + h(hint) + '</div>' : ''}
    <div class="cv-error" role="alert" hidden></div>`;
    const form = $('form');
    if (form)
      form.onsubmit = (e) => {
        e.preventDefault();
        form.querySelector('button').click();
      };
  }
  let busy = false;
  const preview = (spec) => api('previewPlan', { spec });
  async function run(button) {
    if (busy || !active() || !get()) return;
    const cmd = button.dataset.talk,
      p = get(),
      q = options()[0];
    if (['local', 'edit', 'model', 'history'].includes(cmd)) {
      mode = cmd;
      quote = null;
      input = '';
      past = null;
      draw();
      return;
    }
    if (cmd === 'example') {
      input = button.textContent;
      $('#cv-text').value = input;
      $('#cv-text').focus();
      return;
    }
    if (cmd === 'restart') {
      answers = [];
      draw();
      return;
    }
    if (cmd === 'skip' || cmd === 'skipAll') {
      answers.push(...(cmd === 'skipAll' ? options() : [q]).map((x) => x.key));
      input = '';
      draw();
      return;
    }
    if (cmd === 'apply') {
      history.push({ spec: p.spec, answers: [...answers], asked });
      if (proposal.model) {
        asked = proposal.followup;
        answers = answers.filter((x) => x !== 'followup');
        hint = '';
      }
      if (history.length > 12) history.shift();
      if (proposal.answer) answers.push(proposal.answer);
      log.push(proposal.title);
      const next = proposal.next;
      mode = proposal.answer || (proposal.model && asked) ? 'local' : 'edit';
      proposal = null;
      quote = null;
      input = '';
      compare(false);
      set(next);
      draw();
      return;
    }
    busy = true;
    lock(true, cmd === 'ask' ? '正在等待模型建议，已锁定本次请求…' : '正在核对…');
    error = '';
    let checking = false;
    try {
      if (cmd === 'receipts') {
        past = await api('adviceHistory');
        quote = null;
        draw();
        return;
      }
      if (cmd === 'quote') {
        quote = null;
        const data = await api('quoteAdvice', {
          spec: { revision: p.revision, tokenLine: Number(line) },
        });
        if (active()) {
          quote = data;
          draw();
        }
        return;
      }
      if (cmd === 'undo' || cmd === 'reject') {
        const last = cmd === 'undo' ? history.at(-1) : null;
        checking = true;
        const restored = await preview(last?.spec ?? p.spec);
        if (!active()) return;
        if (last) {
          history.pop();
          answers = last.answers;
          asked = last.asked;
          log.push('已撤销上一次修改');
        }
        proposal = null;
        quote = null;
        hint = '';
        compare(false);
        set(restored);
        draw();
        return;
      }
      let spec,
        followup = '',
        title,
        answer,
        model = false;
      if (cmd === 'ask') {
        if (!quote?.key || !$('#cv-consent')?.checked) return;
        const { key, seal } = quote;
        quote = null;
        receipt = null;
        past = null;
        hint = '';
        draw();
        const data = await api('askAdvice', { key, seal, ack: true });
        if (!active()) return;
        receipt = data.receipt;
        if (data.error) {
          draw();
          throw Error(data.error);
        }
        const suggestion = data.suggestion;
        followup = suggestion.question;
        hint = suggestion.question ? '顾问建议追问 · ' + suggestion.question : '';
        model = true;
        spec = { ...p.spec, steps: suggestion.steps };
        title = '模型建议 · ' + spec.steps.length + ' 步';
      } else if (cmd === 'answer' && looksLikeAdjustment(input)) {
        spec = adjust(p, input);
        title = input;
      } else if (cmd === 'choice' || cmd === 'answer') {
        const text = cmd === 'choice' ? q.options[Number(button.dataset.choice)] : input;
        spec = clarify(p, q, text);
        title = q.label + ' · ' + text;
        answer = q.key;
      } else if (cmd === 'editSend') {
        spec = adjust(p, input);
        title = input;
      } else return;
      checking = true;
      const next = await preview(spec);
      if (!active()) return;
      proposal = { next, title, answer, model, followup };
      quote = null;
      compare(true);
      draw();
    } catch (e) {
      error = e.message;
      quote = null;
      if (checking && active()) {
        try {
          const restored = await preview(p.spec);
          if (active()) {
            proposal = null;
            compare(false);
            set(restored);
          }
        } catch {
          compare(true);
          error += '　请关闭并重新打开规划。';
        }
      }
      if (active()) {
        draw();
        notice(error);
      }
    } finally {
      busy = false;
      if (active()) lock(false);
    }
  }
  el.addEventListener('input', (e) => {
    const target = e.target;
    if (target.id === 'cv-consent') $('[data-talk=ask]').disabled = !target.checked;
    if (target.id === 'cv-text') input = target.value;
    if (target.id === 'cv-limit') {
      line = target.value;
      quote = null;
      $('.cv-quote')?.remove();
    }
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-talk]');
    if (b && !b.disabled) void run(b);
  });
  return {
    render(reset) {
      if (reset) {
        history = [];
        answers = [];
        asked = '';
        log = [];
        mode = 'local';
        input = '';
        receipt = null;
        hint = '';
        past = null;
      } else if (!proposal) history = [];
      proposal = null;
      quote = null;
      draw();
    },
    changed() {
      quote = null;
      proposal = null;
      el.innerHTML = '<small>已修改目标或步骤。请生成分工或重新试算后继续对话。</small>';
    },
  };
}
