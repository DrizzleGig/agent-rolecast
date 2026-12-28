const states = { verified: '复读一致', prepared: '待复核', rolled: '已回滚', failed: '已中止' };
export function projectTools({
  api,
  host,
  project,
  h,
  pane,
  button,
  focus,
  diffPane,
  notice,
  opened,
  refreshList,
  live,
}) {
  const $ = (selector) => pane.querySelector(selector),
    btn = (key, label, main = false, flags = '') => button('pf-' + key, label, main ? 'main' : '', flags);
  const call = (op, fields = {}) => api('projectFlow', { spec: { host, op, ...fields } });
  const field = (id, label) =>
    `<label class="pf-check"><input type="checkbox" id="pf-${id}">${h(label)}</label>`;
  const primary = (op, label) => btn(op, label, true, 'disabled');
  const footer = (main, back = button('back', '返回成果')) =>
    `<div class="oc-actions">${back}${main}</div>`;
  const risk = (v) => (v.risk.length ? field('risk', '已核对敏感提示和本次操作范围') : '');
  const pin = (v) => ({ id: v.id, ref: v.ref, plan: v.plan, riskAck: !!v.risk.length });
  const riskChecked = () => !!$('#pf-risk')?.checked;
  const checked = () => !!$('#pf-ack')?.checked;
  let preview = null,
    entries = [];
  function render(tag, title, html) {
    pane.innerHTML = `<div class="pf-head"><small>${h(tag)}</small><h2>${h(title)}</h2></div>${html}`;
    focus();
  }
  function check() {
    const submit = $('[data-oc^=pf-].main');
    if (submit && $('#pf-ack')) submit.disabled = !checked() || $('#pf-risk')?.checked === false;
  }
  function summary(v) {
    return `<div class="pf-summary"><span>原件 <b>${v.originals}</b></span><span>修订 <b>${v.revisions}</b></span><span>文件备份 <b>${v.files}</b></span></div>`;
  }
  function pathForm(v, path) {
    render(
      v.task + ' · ' + v.actor + ' · V' + v.seq,
      '与项目文件对比',
      `<div class="pf-target"><small>${live ? '真实宿主' : '模拟面板 · 文件操作仍会写入磁盘'}</small><strong>${h(project)}</strong></div>
 <label>项目内相对路径<input id="pf-path" type="text" maxlength="220" autocomplete="off" placeholder="例如 docs/intro.md" value="${h(path ?? v.file)}"></label>
 <small>使用 / 分隔。只读指定文件，目录需已存在。可新建文件或替换全文，限 UTF-8 文本，最大 128 KiB。不会运行项目代码。</small>
 ${field('ack', '允许读取该路径并在本机查看内容')}
 ${footer(primary('compare', '读取并对比'))}`,
    );
  }
  function comparison(undo, visible = false) {
    const v = preview;
    const title = undo
      ? v.after === null
        ? '撤销新建文件'
        : '恢复写入前的副本'
      : v.before === null
        ? '新建文件'
        : '替换文件全文';
    const masked = v.risk.length && !visible;
    const left = undo ? '当前文件' : v.before === null ? '尚未创建' : '项目原文';
    const right = undo
      ? v.after === null
        ? '移除本次新建的文件'
        : '写入前的备份'
      : '成果 V' + v.version;
    render(
      undo ? '写入记录 · 重新验证' : '逐项应用 · 仅此文件',
      title,
      `<div class="pf-target"><small>${h(project)}</small><strong>${h(v.path)}</strong></div>
 <div class="pf-track">${left}<span aria-hidden="true">→</span><b>${right}</b></div>` +
        (masked
          ? `<div class="oc-warning">内容有敏感提示，已遮挡。${btn(undo ? 'unmaskOld' : 'unmask', '查看本次差异')}</div>`
          : diffPane(v.before ?? '', v.after ?? '') +
            `<details><summary>核对完整内容</summary><small>${left}</small><pre class="oc-document pf-before"></pre><small>${right}</small><pre class="oc-document pf-after"></pre></details>`) +
        (v.key
          ? `<small>${undo ? (v.recoverMissing ? '上次写入可能中断，目标缺失。仅在路径仍为空时恢复备份。' : '当前文件与上次写入一致。回滚后会复读核对。') : '写入前在本机保留原件，写入后逐字复读。请先保存编辑器中的修改。'} 预览 5 分钟内有效。</small>` +
            (masked
              ? ''
              : risk(v) +
                field(
                  'ack',
                  undo
                    ? v.after === null
                      ? '授权移除这一个新建文件'
                      : '授权将此文件恢复至写入前'
                    : '授权按本次预览写入这一个文件',
                ))
          : `<p class="pf-message">${undo ? (v.status === 'rolled' ? '已回滚，此记录只读。' : !v.exact ? '当前文件已变化，已禁止回滚。' : '本次写入已中止。') : '文件与成果内容相同，无需写入。'}</p>`) +
        footer(
          !masked && v.key ? primary(undo ? 'rollback' : 'apply', undo ? '确认回滚' : '确认写入') : '',
          undo ? btn('history', '返回记录') : btn('path', '更换路径') + btn('recheck', '重新对比'),
        ),
    );
    if (!masked) {
      $('.pf-before').textContent = v.before ?? '（文件不存在）';
      $('.pf-after').textContent = v.after ?? '（文件不存在）';
    }
  }
  async function history() {
    entries = (await call('history')).items;
    render(
      '当前项目 · ' + host,
      '项目写入记录',
      `<small>按时间倒序显示。检查时将读取指定文件与写入前备份。当前文件已变化时不会覆盖。</small>` +
        (entries.length
          ? entries
              .map(
                (v, i) =>
                  `<div class="pf-record"><div><strong>${h(v.path)}</strong><small>${h(new Date(v.at).toLocaleString('zh-CN'))} · V${v.seq} · ${v.created ? '新建' : '替换'} · ${h(states[v.status])}</small></div><div class="pf-nav">${btn('inspect', '读取并核对', false, `data-i="${i}"`)}${btn('forget', '移除备份', false, `data-i="${i}"`)}</div></div>`,
              )
              .join('')
          : '<p class="oc-empty">还没有项目写入记录</p>') +
        footer(''),
    );
  }
  function done(v) {
    entries = [v];
    render(
      '本机验证 · ' + (v.status === 'rolled' ? '回滚' : '写入'),
      v.status === 'rolled' ? '已回滚并复读核对' : '已写入，复读一致',
      `<div class="pf-target"><strong>${h(v.path)}</strong><small>${v.sha ? 'SHA-256　' + h(v.sha) : '已核对文件不存在'}</small></div><p>${v.size} 字节 · 未运行项目脚本。内容一致性验证不包含构建或业务测试。</p>` +
        footer(
          btn('history', '写入记录') + (v.status === 'rolled' ? '' : btn('inspect', '检查并回滚', true)),
        ),
    );
  }
  function vault() {
    render(
      '当前项目 · ' + host,
      '成果备份与恢复',
      `<p>包含全部可见原件、修订和项目写入前副本。使用独立口令加密下载，口令无法找回。文件上限为 16 MiB 明文。</p>
 <label>备份口令<input id="pf-pass" type="password" maxlength="256" autocomplete="new-password" placeholder="至少 10 个字符"></label>
 <label>再次输入<input id="pf-again" type="password" maxlength="256" autocomplete="new-password"></label>
 ${field('ack', '允许下载本宿主当前项目的完整成果库，可能包含敏感信息')}
 ${footer(primary('backup', '加密下载'))}
 <div class="pf-record"><div><strong>从已有备份恢复</strong><small>先检查归属和差异，再由你确认。</small></div>${btn('import', '选择备份')}</div>`,
    );
  }
  function importForm() {
    render(
      '恢复 · 第一步',
      '核对成果备份',
      `<p>仅向当前项目、宿主和原件一致的账本补回缺失记录。既有版本冲突时整批停止。不会写入项目文件、导入派遣许可或执行任务。</p>
 <label>加密备份文件<input id="pf-file" type="file" accept=".json"></label>
 <label>备份口令<input id="pf-pass" type="password" maxlength="256" autocomplete="off"></label>${footer(btn('preview', '本地解密并核对', true), btn('vault', '返回备份'))}`,
    );
  }
  async function handoffForm(v, previous) {
    const { items } = await call('members');
    render(
      '交接 · ' + v.actor + ' · V' + v.seq,
      '选择下游身份',
      `<div class="pf-fields"><label>接收身份<select id="pf-actor"><option value="">选择一个身份</option>${items.map((a) => `<option value="${h(a.id)}">${h(a.name)}</option>`).join('')}</select></label>
 <label>Token 暂停线<input type="number" min="1" max="10000000" value="10000" id="pf-line"></label></div>
 <label>交接要求<textarea id="pf-instruction" maxlength="600" rows="2" placeholder="例如，核对事实并列出修改建议"></textarea></label>
 <label>交接正文<textarea id="pf-excerpt" rows="6" readonly></textarea></label>
 <small>默认交接此版本全文，也可选中文字后使用摘录。限 8 KiB。</small>
 <div class="oc-line"><small id="pf-count"></small>${btn('slice', '使用选中部分')}${btn('all', '恢复全文')}</div>
 <small>只生成独立的待审方案。旧任务和下游状态不变，重新执行仍需单独授权与启动。</small>
 ${footer(btn('route', '核对接收范围', true))}`,
    );
    if (previous) {
      $('#pf-actor').value = previous.actor;
      $('#pf-line').value = previous.line;
      $('#pf-instruction').value = previous.instruction;
    }
    excerpt(previous?.text ?? v.text);
  }
  let exactText = '';
  function excerpt(text) {
    exactText = text;
    $('#pf-excerpt').value = text;
    $('#pf-count').textContent = new Blob([text]).size.toLocaleString() + ' / 8,192 字节';
  }
  function reviewHandoff(v) {
    render(
      '交接 · ' + v.origin,
      '确认交给' + v.name,
      `<div class="pf-target"><strong>${h(v.model)} · ${h(v.effort)}</strong><small>Token 暂停线 ${v.line.toLocaleString()} · 最多启动 1 次</small><small>插件与 Skill　${h(v.extensions.join('、') || '未附加')}</small></div>
 <p>${h(v.instruction)}</p><small>验收要求　${h(v.acceptance)}</small>
 <pre class="oc-document"></pre><small>确认后会在新任务中保留这份交接快照。清除原件的本机修订不会删除此快照。不会发送至模型或沿用执行许可。</small>${risk(v)}
 ${field('ack', '同意保存这份交接快照，并建立独立待审任务')}
 ${footer(primary('handoff', '创建交接草稿'), btn('adjust', '返回修改'))}`,
    );
    $('.oc-document').textContent = v.text;
  }
  async function handle(action, i, item) {
    switch (action) {
      case 'path':
        return pathForm(item);
      case 'compare':
      case 'recheck': {
        const path = action === 'recheck' ? preview.path : $('#pf-path').value;
        preview = await call('compare', {
          path,
          pin: pin(item),
          readAck: action === 'recheck' || checked(),
        });
        return comparison(false);
      }
      case 'unmask':
        return comparison(false, true);
      case 'unmaskOld':
        return comparison(true, true);
      case 'apply':
        return done(
          await call('apply', { key: preview.key, writeAck: checked(), riskAck: riskChecked() }),
        );
      case 'history':
        return history();
      case 'forget': {
        const row = entries[i];
        if (
          confirm(
            '永久移除 ' +
              row.path +
              ' 本次写入记录及本机备份？移除后无法从此记录回滚。项目文件和已下载的备份不变。',
          )
        ) {
          await call('forget', { id: row.id, forgetAck: true });
          await history();
          notice('已移除本机记录和副本，项目文件不变。');
        }
        return;
      }
      case 'inspect':
        preview = await call('inspect', { id: entries[i].id, readAck: true });
        return comparison(true);
      case 'rollback':
        return done(
          await call('rollback', { key: preview.key, rollbackAck: checked(), riskAck: riskChecked() }),
        );
      case 'vault':
        return vault();
      case 'import':
        return importForm();
      case 'backup': {
        const pass = $('#pf-pass').value;
        if (pass !== $('#pf-again').value) throw Error('两次输入的口令不一致。');
        const v = await call('backup', { pass, backupAck: checked() });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(v.archive)], { type: 'application/json' }));
        a.download = 'Rolecast-' + host + '-' + Date.now() + '.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        render(
          '加密备份',
          '已请求浏览器下载',
          summary(v) + '<p>请核对下载记录并妥善保管口令。</p>' + footer(btn('import', '恢复备份')),
        );
        return;
      }
      case 'preview': {
        const file = $('#pf-file').files[0];
        if (!file || file.size > 24000000) throw Error('请选择符合大小限制的成果备份。');
        let archive;
        try {
          archive = JSON.parse(await file.text());
        } catch {
          throw Error('无法读取这份备份。');
        }
        const v = (preview = await call('previewRestore', { archive, pass: $('#pf-pass').value }));
        render(
          '恢复 · 第二步',
          '确认恢复范围',
          summary(v) +
            `<p>将补回 ${v.addVersions} 条修订和 ${v.addFiles} 份写入前备份。已有记录保持不变，不修改项目文件。</p>` +
            (v.addVersions + v.addFiles
              ? field('ack', '确认合并到当前本机成果库') + footer(primary('restore', '确认恢复'))
              : footer('')),
        );
        return;
      }
      case 'restore': {
        const v = await call('restore', { key: preview.key, restoreAck: checked() });
        await refreshList();
        notice('恢复完成，已补回 ' + v.addVersions + ' 条修订和 ' + v.addFiles + ' 份写入记录。');
        return;
      }
      case 'adjust':
        return handoffForm(item, preview);
      case 'transfer':
        return handoffForm(item);
      case 'slice': {
        const f = $('#pf-excerpt');
        if (f.selectionStart === f.selectionEnd) throw Error('请先选中需要交接的正文。');
        const pos = (n) => {
          let x = 0,
            i = 0;
          while (x < n && i < exactText.length) {
            if (exactText[i] === '\r' && exactText[i + 1] === '\n') i++;
            i++;
            x++;
          }
          return i;
        };
        return excerpt(exactText.slice(pos(f.selectionStart), pos(f.selectionEnd)));
      }
      case 'all':
        return excerpt(item.text);
      case 'route':
        preview = await call('route', {
          pin: pin(item),
          actor: $('#pf-actor').value,
          line: Number($('#pf-line').value),
          instruction: $('#pf-instruction').value,
          excerpt: exactText,
        });
        preview.actor = $('#pf-actor').value;
        return reviewHandoff(preview);
      case 'handoff': {
        const v = await call('handoff', {
          key: preview.key,
          handoffAck: checked(),
          riskAck: riskChecked(),
        });
        return opened(v.id);
      }
    }
  }
  return { handle, check };
}
