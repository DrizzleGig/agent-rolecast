import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, linkSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Engine } from '../review/engine.mjs';
import { transition } from '../review/transition.mjs';
import { fingerprint, plain, skillText } from '../review/providers.mjs';
import { CapabilityRegistry, extensionIssues, extensionOrder } from '../review/capabilities.mjs';
import { workOrder } from '../review/work.mjs';
import { threadGuard } from '../review/context.mjs';
import { bindings, roleDraft, plan } from '../dist/planner/index.js';
import { sandbox, session } from './review-helpers.mjs';

const host = 'dsh';
const write = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
  return path;
};
const style = '---\r\nname: house-style\r\ndescription: Guide\r\n---\r\n仅出现在正文的排版习惯';
const check = {
  format: 'rolecast/check-v1',
  name: '测试品牌规则',
  version: '1',
  description: '核对字数',
  roles: ['writer'],
  rules: { required: ['墨页'], maxChars: 10 },
};
const pin = ({ id, hash, host }, required = true) => ({ id, hash, host, required });
const setup = async (t) => {
  const temp = sandbox();
  const dshHome = join(temp.root, 'dsh'),
    agentsHome = join(temp.root, 'agents');
  const options = { ...temp, capabilityOptions: { dshHome, agentsHome, userHome: temp.root } };
  const file = write(join(dshHome, 'skills', 'style', 'SKILL.md'), style);
  write(join(temp.project, '.agents', 'skills', 'same', 'SKILL.md'), style);
  const local = write(join(temp.home, 'plugins', 'brand', 'rolecast.plugin.json'), check);
  const profile = join(dshHome, 'profiles', 'desktop');
  const root = join(profile, 'node_modules', 'example-plugin');
  write(join(profile, 'package.json'), {
    dependencies: { 'example-plugin': '1', unused: '1' },
    dsh: { profile: { bundles: ['example-plugin'] } },
  });
  write(join(root, 'package.json'), { name: 'example-plugin', version: '1.0' });
  write(join(root, 'skill', 'SKILL.md'), style);
  write(join(root, 'rolecast.plugin.json'), check);
  write(join(root, 'index.js'), 'throw Error("Never import arbitrary code");');
  write(join(temp.home, 'plugins', 'unsafe', 'rolecast.plugin.json'), { ...check, command: 'never' });
  const e = new Engine(options);
  t.after(() => {
    e.close();
    temp.remove();
  });
  const caps = e.capabilities;
  const catalog = await caps.scan(host);
  const find = (origin, kind) => catalog.items.find((x) => x.origin === origin && x.kind === kind);
  const refs = [pin(find('user', 'skill')), pin(find('user', 'tool'))];
  const create = (bindings = refs) =>
    e.create({ host, draft: roleDraft({ title: '写一段首页文案', bindings }) });
  return { e, caps, catalog, create, refs, file, local, profile, options, find, root };
};
test('绑定校验数量、重复项、来源与不可执行身份', () => {
  const p = { id: 'cap-' + 'a'.repeat(32), host, required: true, hash: 'b'.repeat(64) };
  assert.throws(() => bindings([p, p]));
  assert.throws(() => bindings([{ ...p, host: 'other' }]));
  assert.throws(() => bindings([{ ...p, required: 'yes' }]));
  assert.throws(() => bindings([{ ...p, path: 'private' }]));
  assert.throws(() => bindings([{ ...p, id: 'bad' }]));
  assert.throws(() =>
    bindings(Array.from({ length: 9 }, (_, i) => ({ ...p, id: 'cap-' + String(i).repeat(32) }))),
  );
  assert.throws(() => roleDraft({ title: '核包', role: 'release', bindings: [p] }));
  const draft = roleDraft({ title: '写首页文案', bindings: [p] });
  assert.ok(plan(draft, 'codex').rows[0].errors.some((x) => x.includes('跨宿主')));
  draft.tasks[0].method = 'manual';
  assert.ok(plan(draft, host).rows[0].errors.some((x) => x.includes('受管')));
});
test('同名用户、插件和项目技能保持独立，目录不含正文、路径或脚本', async (t) => {
  const { catalog, caps, refs, options } = await setup(t);
  assert.deepEqual(
    catalog.items
      .filter((x) => x.name === 'house-style')
      .map((x) => x.origin)
      .sort(),
    ['plugin', 'project', 'user'],
  );
  assert.equal(catalog.items.filter((x) => x.name === check.name).length, 2);
  assert.equal(catalog.items.filter((x) => x.origin === 'builtin').length, 3);
  assert.ok(catalog.unavailable.some((x) => x.name === 'unused'));
  assert.ok(catalog.notices.some((x) => x.includes('unsafe')));
  assert.ok(!JSON.stringify(catalog).includes('仅出现在正文'));
  assert.ok(!JSON.stringify(catalog).includes(options.root.split(/[\\/]/).at(-1)));
  assert.equal(caps.preview(refs[0]).body, skillText(style).body);
  assert.deepEqual(caps.preview(refs[1]).rules, { format: 'text', ...check.rules });
  assert.throws(() => caps.preview({ ...refs[0], hash: '0'.repeat(64) }), { code: 'EXTENSION_CHANGED' });
});
test('用户与项目默认按身份、项目和宿主保存，清空后不再带入', async (t) => {
  const { caps, refs, e, options, local } = await setup(t);
  caps.save({ host, role: 'writer', refs });
  assert.deepEqual(caps.defaults(host), { writer: refs });
  assert.deepEqual(new CapabilityRegistry({}, options.home, e.who.scope, host).defaults(host), {
    writer: refs,
  });
  assert.deepEqual(caps.defaults('codex'), {});
  assert.deepEqual(new CapabilityRegistry({}, options.home, 'other', host).defaults(host), {});
  assert.throws(() => caps.save({ host: 'codex', role: 'writer', refs }), { code: 'SCOPE' });
  assert.throws(() => caps.save({ host, role: 'release', refs }));
  write(local, { ...check, version: '2' });
  assert.throws(() => caps.save({ host, role: 'writer', refs }), { code: 'EXTENSION_CHANGED' });
  assert.deepEqual(caps.defaults(host), { writer: refs });
  caps.save({ host, role: 'writer', refs: [] });
  assert.deepEqual(caps.defaults(host), {});
});
test('禁用、换版和失效均不能静默换源。可选缺失要保留跳过记录', async (t) => {
  const { caps, refs, create, e, file, profile, find } = await setup(t);
  const old = pin(find('plugin', 'skill'));
  const id = create();
  const c = e.view(id).rows[0].contract;
  assert.equal(c.format, 12);
  assert.equal(c.extensions.items.length, 2);
  assert.equal(threadGuard({ ...c, host: 'codex', entry: 'worker', tools: [] }), false);
  unlinkSync(file);
  assert.throws(() => caps.materialize(c));
  const missing = create();
  assert.throws(() => e.review(session, missing, 1, ['T1']), { code: 'BLOCKED' });
  const optional = create([{ ...refs[0], required: false }]);
  assert.equal(e.view(optional).rows[0].contract.extensions.items[0].skipped, true);
  write(file, style + '\n更新');
  await caps.refresh(host);
  assert.throws(() => caps.get(refs[0]), { code: 'EXTENSION_CHANGED' });
  write(join(profile, 'cordis.patch.yml'), "- name: 'example-plugin'\n  id: example\n  disabled: true\n");
  await caps.refresh(host);
  assert.throws(() => caps.get(old), { code: 'EXTENSION_CHANGED' });
});
test('工作单单独授权，升级检查识别格式 12，模拟回执无权证明真实调用', async (t) => {
  const { e, create } = await setup(t);
  const id = create();
  const q = e.review(session, id, 1, ['T1']);
  assert.equal(transition(e, 'v0.7.14').counts.unsupported, 1);
  assert.equal(transition(e, 'v0.8.0').counts.unsupported, 0);
  assert.throws(() => e.confirm(session, q.key, q.seal), { code: 'EXTENSION_CONSENT' });
  const grant = e.confirm(session, q.key, q.seal, false, false, false, true);
  const r = e.start(id, 1, grant.permits[0].id);
  assert.throws(() => e.accept(id, 1, r.id, r.resultHash), { code: 'EXTENSION_PROOF' });
});
test('仅按批准的插件代号检查原稿。拒绝越界、复用编号、漏调用和检查后改稿', async (t) => {
  const { caps, create, e, refs } = await setup(t);
  const c = e.view(create()).rows[0].contract;
  c.work = { instructions: 'local', targets: [], tools: ['rolecast_check'] };
  c.mode = 'dsh-worker';
  const loaded = caps.materialize(c);
  assert.throws(() => extensionOrder(c, loaded.slice(1)), { code: 'EXTENSION_CHANGED' });
  const order = workOrder(c, [], [], loaded);
  assert.equal(order.tools[0].name, 'rolecast_check');
  assert.deepEqual(order.tools[0].inputSchema.properties.plugin.enum, ['P1']);
  const run = { result: { text: '墨页' }, extensions: order.trace };
  const invoke = (callId, plugin, text) =>
    order.onTool({ callId, tool: 'rolecast_check', arguments: { plugin, text } });
  assert.equal(extensionIssues(c, run).length, 1);
  assert.throws(() => invoke('a', 'P2', '墨页'), { code: 'SCOPE' });
  assert.throws(() => invoke('b', 'P1', 'x'.repeat(8193)), { code: 'SCOPE' });
  assert.equal(JSON.parse(invoke('1', 'P1', '别的品牌').contentItems[0].text).ok, false);
  assert.throws(() => invoke('1', 'P1', '墨页'), { code: 'SCOPE' });
  assert.equal(JSON.parse(invoke('2', 'P1', '墨页').contentItems[0].text).ok, true);
  assert.deepEqual(extensionIssues(c, run), []);
  assert.equal(order.trace.calls[1].input, fingerprint('墨页'));
  assert.equal(order.trace.calls[1].hash, refs[1].hash);
  run.result.text = '墨页（改）';
  assert.equal(extensionIssues(c, run).length, 1);
  run.extensions.skills = [];
  assert.equal(extensionIssues(c, run).length, 2);
});
test('扩展不跟随用户自建的硬链接，不读取过大或混入二进制的文件', (t) => {
  const temp = sandbox();
  t.after(temp.remove);
  const a = write(join(temp.project, 'a'), 'a'),
    b = join(temp.project, 'b');
  linkSync(a, b);
  assert.throws(() => plain(b));
  assert.throws(() => plain(write(join(temp.project, 'c'), 'a'.repeat(98305))));
  assert.throws(() => plain(write(join(temp.project, 'd'), 'a\0b')));
});
