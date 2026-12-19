import { seconds, reportParts, summaryText, verifySheets, shortSummary } from './report.mjs';
import { summarizeStudy } from './study.mjs';

export function exportLabel(r, session) {
  return [
    r.host,
    r.build ?? 'legacy',
    r.course,
    r.baseline ?? 'legacy',
    r.bank ? 'set' + r.bank : null,
    r.session ?? session,
  ]
    .filter(Boolean)
    .join('-');
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function showReport(root, report, h, primary = false) {
  const {
    meta,
    title,
    timingIssue,
    finding,
    included,
    percent,
    context,
    pairs,
    rows,
    notes,
    quickText,
    highlight,
    audit,
  } = reportParts(report);
  const total = report.totals;
  const stats = quickText
    ? `<p>${h(quickText)}</p><small>${h(timingIssue)}</small>`
    : total
      ? `<div class="study-numbers">
    <div><small>手选</small><b>${seconds(total.manualMs)}</b></div>
    <div><small>面板</small><b>${seconds(total.panelMs)}</b></div>
    <div><small>面板减手选</small><b>${seconds(total.deltaMs, true)}</b></div>
  </div>
  <small>仅计${h(included)} · ${h(percent)}　/　${h(timingIssue)}</small>
  <p>${h(finding)}</p>`
      : `<small>${h(timingIssue)} · ${report.diagnostic ? '独立诊断，按路径列出结果' : report.course === 'audit' ? '独立核验，不作手选比较' : '没有完整有效配对，暂不计算差额'}</small>`;
  const tag = primary ? 'h1' : 'h2';
  const sections = (items) =>
    items
      .map((text) => {
        const [title, ...rest] = text.split('\n');
        return rest.length
          ? `<details class="note hint"><summary>${h(title)}</summary><p>${h(rest.join('\n'))}</p></details>`
          : `<p>${h(title)}</p>`;
      })
      .join('');
  root.innerHTML = `<span class="badge">${h(meta)}</span><${tag}>${h(title)}</${tag}>
 ${stats}
 ${highlight ? `<div class="note caution">${h(highlight)}</div>` : ''}
 ${audit ? `<small>${h(audit)}</small>` : ''}
 ${primary ? '<div id="report-save"></div>' : ''}
 ${sections(pairs)}
 <details ${report.diagnostic || report.independent ? 'open' : ''}><summary>${report.independent ? '独立判断与原始分母' : '热身、顺序与纠正统计'}</summary><p>${h(context)}</p></details>
 ${rows.length ? `<details><summary>逐轮时间、验收与纠正</summary>${sections(rows)}</details>` : ''}
 <small>${h(notes)}</small>
 <div class="row"><button type="button" data-summary="save">保存文本汇总</button>
 <button type="button" data-summary="copy">复制简要汇总</button><small role="status"></small></div>
 <textarea aria-label="可复制的汇总" rows="7" readonly hidden></textarea>`;
  const text = summaryText(report),
    msg = root.querySelector('[role=status]');
  root.querySelector('[data-summary=save]').onclick = () => {
    download('rolecast-panel-summary-' + exportLabel(report) + '.txt', text, 'text/plain;charset=utf-8');
    msg.textContent = '已请求下载文本，核对时请选 JSON 原表。';
  };
  root.querySelector('[data-summary=copy]').onclick = async () => {
    const brief = shortSummary(report);
    try {
      await navigator.clipboard.writeText(brief);
      msg.textContent = '已复制本表汇总。';
    } catch {
      const box = root.querySelector('textarea');
      box.value = brief;
      box.hidden = false;
      box.select();
      msg.textContent = '请手动复制下方汇总。';
    }
  };
}
export const readerHTML = `<section class="stack study-reader">
 <h2>本机读回核对</h2><small>可同时选 Codex 和 DSH 的面板评测原表。仅在本页读取，分表展示，不上传、不覆盖。重新打开页面后只能核对表内记录。</small>
 <div class="row"><button type="button" id="choose-sheet">选择已保存的表核对</button><input type="file" hidden multiple id="read-sheet" accept=".json,application/json"></div>
 <p role="status" id="read-status"></p><div class="stack" id="read-reports"></div></section>`;
export function mountReader({ $, h }, current, verified) {
  const input = $('#read-sheet'),
    status = $('#read-status'),
    reports = $('#read-reports');
  let generation = 0;
  $('#choose-sheet').onclick = () => input.click();
  input.oncancel = () => {
    generation++;
    status.textContent = '已取消，未核对新文件。';
  };
  input.onchange = async () => {
    const files = [...input.files],
      token = ++generation;
    input.value = '';
    reports.replaceChildren();
    if (!files.length) {
      status.textContent = '已取消，未核对新文件。';
      return;
    }
    status.textContent = '正在本机读取…';
    try {
      if (files.length > 2) throw Error('一次最多选择两份原表');
      const raw = await Promise.all(
        files.map(async (file) => {
          if (!file.size || file.size > 2000000) throw Error('文件为空或过大');
          try {
            return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
          } catch {
            throw Error('无法读取，请重新选择 UTF-8 原表');
          }
        }),
      );
      if (token !== generation || !input.isConnected) return;
      function display(keep) {
        if (token !== generation || !input.isConnected) return;
        const checked = verifySheets(raw, current, keep);
        reports.replaceChildren();
        status.textContent = checked
          .map(({ report, matched, selection }, i) => {
            if (matched) verified();
            else {
              const section = document.createElement('section');
              section.className = 'stack card panel study-report';
              reports.append(section);
              showReport(section, report, h);
            }
            return (
              (selection ? '已排除第 ' + selection.excluded + ' 份 · ' + selection.reason + '。' : '') +
              `第 ${keep ?? i + 1} 份 · ${report.host.toUpperCase()} · ${report.inputFormat.slice(-2)} · ${report.session ?? '旧表'} · ${report.source === 'script' ? '脚本' : '真人标记'} · ${matched ? '与本次记录一致' : current ? '与本次不同，单独查看' : '表内记录通过核对'}`
            );
          })
          .join('\n');
      }
      try {
        display();
      } catch (error) {
        if (error.code !== 'STUDY_OVERLAP') throw error;
        status.textContent = error.message;
        for (const [i, text] of raw.entries()) {
          const r = summarizeStudy(JSON.parse(text));
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent =
            '仅保留第 ' +
            (i + 1) +
            ' 份 · ' +
            (r.source === 'script' ? '脚本' : '真人标记') +
            ' · 已完成 ' +
            r.completed +
            ' / ' +
            r.planned;
          b.onclick = () => display(i + 1);
          reports.append(b);
        }
      }
    } catch (e) {
      if (token === generation) status.textContent = '本次读取未通过。' + e.message;
    }
  };
}
// Do not export arbitrary fields, identifiers, task contents or exception messages
// if an unexpected local event prevents normal scoring.
const diagnosticCodes = new Set(
  'open ready probe probeError send accept return preview save io stop pause resume background timeout finish inspect handoff refreshFailed refreshed saveIO acceptIO returnIO foundWrite disabledAccept enabledAccept startRequest confirmRequest confirmClick wrongAccept wrongReturn wrongReason'.split(
    ' ',
  ),
);
export function diagnosticCopy(data) {
  return {
    format: 'agent-rolecast/unscored-v1',
    scorable: false,
    host: ['codex', 'dsh'].includes(data.host) ? data.host : null,
    rounds: [data.setup, ...(Array.isArray(data.rounds) ? data.rounds.slice(0, 64) : [])].map((row) =>
      (Array.isArray(row?.events) ? row.events.slice(0, 5000) : []).map((e) => {
        const ms = (x) => (Number.isSafeInteger(x) && x >= 0 && x <= 86400000 ? x : null);
        const key = e?.[1];
        return [
          ms(e?.[0]),
          typeof key === 'string' &&
          (diagnosticCodes.has(key) ||
            /^(review|approve|received|restored|conflict|beforeEdit)[0-7]$/.test(key))
            ? key
            : 'unknown',
          ms(e?.[2]),
        ];
      }),
    ),
  };
}
export function results(ui, data, verified) {
  const { page, btn, $, h } = ui;
  const filename = 'rolecast-panel-evaluation-' + exportLabel(data, ui.session) + '.json';
  page(`<section class="stack study-report" id="current-report"></section>
 <div id="save-block" class="stack"><div class="row">${btn('export', '保存脱敏评测表', 'main')}<b id="save-status" role="status">尚未核对本次原表</b></div>
 <small>建议文件名　${h(filename)}。仅含相对时间、操作类别与练习设置。文本汇总不能替代原表。</small></div>
 ${readerHTML}<div class="row">${btn('clear', '清空并返回')}<small>清空后无法恢复本页记录。</small></div>`);
  try {
    showReport($('#current-report'), summarizeStudy(data), h, true);
  } catch {
    $('#current-report').textContent =
      '记录未通过汇总校验，不能计分。仅保留脱敏事件和相对时间，未知事件已隐藏。';
    $('#save-block').innerHTML = btn('diagnostic', '保存不可计分的诊断副本', 'main');
    $('[data-learn=diagnostic]').onclick = () =>
      download('rolecast-unscored.json', JSON.stringify(diagnosticCopy(data)), 'application/json');
    mountReader(ui);
    return;
  }
  $('#report-save').replaceWith($('#save-block'));
  const title = $('#current-report h1');
  title.tabIndex = -1;
  title.focus();
  window.scrollTo(0, 0);
  let checked = false;
  $('[data-learn=export]').onclick = () => {
    download(filename, JSON.stringify(data), 'application/json');
    $('#save-status').textContent = checked ? '已请求再次下载，之前的副本已核对' : '已请求下载，尚未核对';
  };
  mountReader(ui, data, () => {
    checked = true;
    verified();
    $('#save-status').textContent = '已核对本次原表，内容一致';
  });
}
