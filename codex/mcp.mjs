import pkg from '../package.json' with { type: 'json' };
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { isAbsolute } from 'node:path';
import { shape } from '../dist/planner/schema.js';
import { readJSON, ensure } from '../review/contract.mjs';
import { inbox } from '../review/inbox.mjs';
import { identity } from '../review/storage.mjs';

const tools = [
  {
    name: 'rolecast_prepare',
    description:
      '为当前项目提交 Codex 分工草稿。用 draft.assignment 按身份固定模型和档位，并带入当前项目的身份默认能力，或用 goal、tasks 自定义。须到面板核对插件与 Skill。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['draft'],
      properties: {
        draft: {
          type: 'object',
          oneOf: [{ required: ['assignment'] }, { required: ['goal', 'tasks'] }],
          properties: {
            assignment: {
              type: 'object',
              required: ['title'],
              additionalProperties: false,
              properties: {
                title: { type: 'string', maxLength: 300 },
                role: {
                  type: 'string',
                  pattern:
                    '^(writer|editor|engineer|reviewer|outreach|release|team/(product|copy|review|docs|parallel|[a-f0-9]{32}@[1-9][0-9]*)|project/studio-[a-z0-9-]+@[1-9][0-9]*)$',
                  description:
                    '内置身份、项目身份、team/product、team/copy、team/review、team/docs、team/parallel 或项目团队版本引用。可省略以匹配名称和关键词。',
                },
              },
            },
            goal: { type: 'string' },
            tasks: { type: 'array', items: { type: 'object', required: ['id', 'title'] } },
          },
        },
      },
    },
  },
  {
    name: 'rolecast_status',
    description: '按草稿编号查询用户最近在面板查看的分工状态。不会启动、重试或批准。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: { id: { type: 'string', pattern: '^[a-f0-9]{64}$' } },
    },
  },
];
export async function serveMCP(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { project: { type: 'string' }, home: { type: 'string' }, binding: { type: 'string' } },
  });
  ensure(values.project && isAbsolute(values.project), 'PROJECT', 'MCP 需显式绑定绝对项目路径');
  const proposals = inbox(values);
  const bound = values.binding ?? identity(values.project, 'codex-proposals').scope;
  for (const t of tools) t.description += ' 绑定项目 ' + values.project;
  const reply = (id, value) =>
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...value }) + '\n');
  let initialized = false;
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    let id = null;
    try {
      const msg = readJSON(line);
      id = msg.id ?? null;
      if (id === null) continue;
      ensure(msg.jsonrpc === '2.0', 'RPC', '无效协议');
      if (msg.method === 'initialize') {
        initialized = true;
        const supported = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
        reply(id, {
          result: {
            protocolVersion: supported.includes(msg.params?.protocolVersion)
              ? msg.params.protocolVersion
              : '2025-06-18',
            serverInfo: { name: 'agent-rolecast', version: pkg.version },
            capabilities: { tools: {} },
          },
        });
      } else if (!initialized) throw Error('请先初始化');
      else if (msg.method === 'ping') reply(id, { result: {} });
      else if (msg.method === 'tools/list') reply(id, { result: { tools } });
      else if (msg.method === 'tools/call') {
        ensure(identity(values.project, 'codex-proposals').scope === bound, 'PROJECT', '项目范围已改变');
        const { name, arguments: args } = shape(msg.params, ['name', 'arguments', '_meta'], '工具调用');
        ensure(
          tools.some((t) => t.name === name),
          'RPC',
          '没有此工具',
        );
        const data =
          name === 'rolecast_prepare'
            ? proposals.prepare(shape(args, ['draft'], '草稿').draft)
            : proposals.status(shape(args, ['id'], '草稿编号').id);
        reply(id, { result: { content: [{ type: 'text', text: JSON.stringify(data) }] } });
      } else reply(id, { error: { code: -32601, message: 'Unknown method' } });
    } catch (e) {
      reply(id, {
        error: {
          code: -32602,
          message: e.code === 'ENOENT' ? '未找到对应的草稿' : e.message.slice(0, 240),
        },
      });
    }
  }
}
