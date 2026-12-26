window.__ModuleLoader__.load({
  id: 'agent-rolecast',
  factory(require) {
    const { createElement: h, useEffect, useState, useRef } = require('react');
    const tab = 'agent-rolecast/assignment';
    const css = `.rc-pane{font:13px/1.6 system-ui;color:inherit;overflow:auto;height:100%;padding:16px;box-sizing:border-box;overflow-wrap:anywhere}
 .rc-pane *{box-sizing:border-box}.rc-pane h2{font-size:18px;letter-spacing:-.3px;margin:0}.rc-pane small{opacity:.72;display:block}.rc-pane label{display:grid;gap:5px;margin:12px 0;font-weight:550}
 .rc-pane input,.rc-pane select,.rc-pane textarea,.rc-pane button{font:inherit;color:inherit;background:transparent;border-radius:8px;border:1px solid #89989970;padding:7px 10px;min-width:0;width:100%}
 .rc-pane button{cursor:pointer;width:auto;font-weight:560}.rc-pane button:disabled{opacity:.45}.rc-pane button[aria-pressed=true]{background:#10816c1a;color:inherit;border-color:#10816c88}
 .rc-pane nav{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0}.rc-pane .primary{background:#126653;color:white;width:100%}
 .rc-pane section{padding:10px 0;border-top:1px solid #89989950}.rc-pane pre{white-space:pre-wrap;font:12px/1.6 ui-monospace,monospace;word-break:break-all}
 .rc-pane .hint{margin:12px 0;background:#10816c0e;padding:10px;border-radius:8px}
 .rc-pane h3{font-size:14px;margin:2px 0}.rc-pane p{margin:7px 0}`;
    const kinds = {
      document: '文档',
      build: '开发',
      design: '设计',
      diagnose: '故障诊断',
      review: '证据审阅',
      verify: '验证',
      outreach: '宣传',
      general: '综合',
    };
    function view({ connection, sessionId }) {
      const [state, setState] = useState(),
        [preview, show] = useState(),
        [notice, say] = useState(''),
        [busy, wait] = useState(false);
      const [page, choose] = useState('分工'),
        [byRole, setByRole] = useState(true),
        [identity, setIdentity] = useState(''),
        [title, setTitle] = useState(''),
        [preference, prefer] = useState('balanced'),
        [goal, rename] = useState(''),
        [tasks, change] = useState([{ title: '', kind: 'document' }]),
        [status, record] = useState();
      const controller = useRef();
      async function call(method, data, apply) {
        wait(true);
        say('');
        try {
          const result = await connection.rpc.call(
            '/agent-rolecast',
            method,
            { sessionId, binding: state?.binding, ...data },
            controller.current.signal,
          );
          if (!result?.ok) throw Error(result?.error?.message ?? '无法连接项目');
          apply(result.value);
        } catch (e) {
          say(e.message);
        } finally {
          wait(false);
        }
      }
      useEffect(() => {
        controller.current = new AbortController();
        void call('open', {}, setState);
        return () => controller.current.abort();
      }, []);
      const button = (label, onClick, props = {}) =>
        h('button', { type: 'button', onClick, disabled: busy, ...props }, label);
      const select = (label, choices, value, set) =>
        h(
          'label',
          null,
          label,
          h(
            'select',
            { value, onChange: (e) => set(e.target.value) },
            choices.map(([v, l]) => h('option', { key: v, value: v }, l)),
          ),
        );
      const field = (label, value, set) =>
        h('label', null, label, h('input', { value, onChange: (e) => set(e.target.value) }));
      function edit(i, key, v) {
        const list = tasks.slice();
        list[i] = { ...list[i], [key]: v };
        if (!v && key === 'role') delete list[i].role;
        change(list);
        show(null);
      }
      const submit = () =>
        call(
          'prepare',
          {
            text: JSON.stringify(
              byRole
                ? { assignment: { title, ...(identity ? { role: identity } : {}) } }
                : {
                    goal,
                    preference,
                    tasks: tasks.map((t, i) => ({ ...t, id: 'T' + (i + 1) })),
                  },
            ),
          },
          (value) => {
            show(value);
            setState({ ...state, submitted: value.submitted });
          },
        );
      const selected = state?.identities?.find((r) => r.id === identity);
      return h(
        'div',
        { className: 'rc-pane' },
        h('style', null, css),
        h('h2', null, 'Agent Rolecast'),
        h('small', null, state?.project ?? '连接当前项目'),
        h(
          'nav',
          null,
          ...['分工', '人设', '记录'].map((name) =>
            button(name, () => choose(name), { key: name, 'aria-pressed': name === page }),
          ),
        ),
        notice && h('p', { role: 'alert' }, notice),
        state &&
          page === '分工' &&
          h(
            'nav',
            null,
            ...['按身份分工', '自定义多项'].map((name, i) =>
              button(
                name,
                () => {
                  setByRole(!i);
                  show(null);
                  say('');
                },
                { key: name, 'aria-pressed': byRole === !i },
              ),
            ),
          ),
        state &&
          page === '分工' &&
          h(
            'div',
            null,
            byRole
              ? h(
                  'section',
                  null,
                  field('描述任务', title, (v) => {
                    setTitle(v);
                    show(null);
                  }),
                  select(
                    '负责身份',
                    [['', '按任务推荐'], ...state.identities.map((r) => [r.id, r.name])],
                    identity,
                    (v) => {
                      setIdentity(v);
                      show(null);
                    },
                  ),
                  h(
                    'p',
                    null,
                    selected ? selected.summary : '写文案、整理文档、审阅证据等，提交时自动匹配。',
                  ),
                  selected?.flow
                    ? h(
                        'ol',
                        null,
                        ...selected.flow.map((r, i) =>
                          h(
                            'li',
                            { key: i },
                            h('b', null, r.step + ' · ' + r.name),
                            h(
                              'div',
                              null,
                              r.route
                                ? r.route.model + ' · ' + r.route.effort + ' · ' + r.count + ' 项能力'
                                : '请在工作室重新指定身份',
                            ),
                          ),
                        ),
                      )
                    : selected &&
                        h(
                          'small',
                          null,
                          selected.route
                            ? selected.route.model + ' · ' + selected.route.effort + ' · 已锁定'
                            : '本地清单 · 无模型请求',
                        ),
                  h(
                    'p',
                    { className: 'hint' },
                    '只提交草稿。会带入本项目为此身份保存的 DSH 插件和 Skill。须在面板另行核对并确认。',
                  ),
                )
              : h(
                  'div',
                  null,
                  field('工作目标', goal, (v) => {
                    rename(v);
                    show(null);
                  }),
                  select(
                    '推荐倾向',
                    Object.entries({
                      balanced: '平衡',
                      speed: '优先速度',
                      economy: '优先节费',
                      quality: '优先质量',
                    }),
                    preference,
                    (v) => {
                      prefer(v);
                      show(null);
                    },
                  ),
                  ...tasks.map((t, i) =>
                    h(
                      'section',
                      { key: i },
                      h('h3', null, '任务 ' + (i + 1)),
                      field('要做什么', t.title, (v) => edit(i, 'title', v)),
                      select('工作类型', Object.entries(kinds), t.kind, (v) => edit(i, 'kind', v)),
                      select(
                        '人设',
                        [['', '按任务推荐'], ...state.roles.map((r) => [r.ref, r.name + ' · ' + r.ref])],
                        t.role ?? '',
                        (v) => edit(i, 'role', v),
                      ),
                      tasks.length > 1 &&
                        button('移除任务', () => {
                          change(tasks.filter((_, j) => i !== j));
                          show(null);
                        }),
                    ),
                  ),
                  button('添加任务', () => {
                    change([...tasks, { title: '', kind: 'general' }]);
                    show(null);
                  }),
                  h(
                    'p',
                    { className: 'hint' },
                    '只提交草稿。在当前项目目录启动本机确认面板，点“待审草稿”核对模型、请求上限和费用风险。',
                  ),
                ),
            button('提交到待审草稿', submit, {
              className: 'primary',
              disabled:
                busy || (byRole ? !title.trim() : !goal.trim() || tasks.some((t) => !t.title.trim())),
            }),
            preview &&
              h(
                'section',
                null,
                h('h3', null, '已提交 · 尚未批准'),
                h('small', null, '离线建议，待面板核对目录'),
                ...preview.rows.map((r) =>
                  h(
                    'p',
                    { key: r.id },
                    [
                      r.id,
                      r.role,
                      r.model,
                      r.effort,
                      r.boundCount ? '已绑定 ' + r.boundCount + ' 项能力，待核对' : '',
                      ...r.blocked,
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  ),
                ),
              ),
            h('pre', null, 'agent-rolecast panel --dsh --models deepseek-flash --open'),
          ),
        state &&
          page === '人设' &&
          h(
            'div',
            null,
            h('p', null, '在分工中选用版本。通过人设工作室维护个人和项目人设。'),
            ...state.roles.map((r) =>
              h('section', { key: r.ref }, h('h3', null, r.name), h('small', null, r.ref)),
            ),
          ),
        state &&
          page === '记录' &&
          h(
            'div',
            null,
            h('p', null, '本会话已提交的草稿。状态来自最近一次面板查看。'),
            ...state.submitted.map((id) =>
              h(
                'section',
                { key: id },
                button('查看 ' + id.slice(0, 10), () => call('status', { id }, record)),
                status?.id === id &&
                  (status.rows?.map((r) =>
                    h(
                      'p',
                      { key: r.id },
                      [
                        r.id,
                        r.state,
                        r.expected?.model,
                        r.expected?.effort,
                        '放行 ' + r.allowed + ' 次',
                        r.extensions
                          ? 'Skill 发送 ' +
                            r.extensions.skillsSent +
                            ' 项 · 插件调用 ' +
                            r.extensions.pluginCalls +
                            ' 次'
                          : '',
                        r.extensions?.issues ? '待核对 ' + r.extensions.issues + ' 项' : '',
                        r.blocked ? '有偏差' : '',
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    ),
                  ) ??
                    h('p', null, '等待面板审阅')),
              ),
            ),
          ),
      );
    }
    return {
      inject: ['slots', 'sidebarRightTabs', 'connection'],
      apply(ctx) {
        const connection = ctx.get('connection');
        const Pane = ({ sessionId }) => h(view, { key: sessionId, sessionId, connection });
        ctx.effect(
          () =>
            ctx.sidebarRightTabs.register({
              id: tab,
              kind: 'agent-rolecast',
              priority: 'extension',
              title: () => 'Agent Rolecast',
              guide: [
                {
                  id: 'assign',
                  order: 81,
                  title: () => 'Agent Rolecast',
                  description: () => '选择人设和分工，查看核对记录',
                },
              ],
            }),
          'rolecast: tab',
        );
        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.right.pane.tab', () =>
              ctx.slots.register({ name: 'sidebar.right.pane.tab', key: tab }, Pane),
            ),
          'rolecast: pane',
        );
      },
    };
  },
});
