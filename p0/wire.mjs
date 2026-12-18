import { createServer } from 'node:http';
import { compare } from '../dist/index.js';

async function listen(handler) {
  const errors = [];
  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(
          JSON.stringify({ object: 'list', data: [{ id: 'gpt-6.2-sol', object: 'model' }] }),
        );
      }
      if (req.method !== 'POST' || !['/v1/responses', '/v1/messages'].includes(req.url)) {
        res.writeHead(404);
        return res.end();
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      const body = JSON.parse(bytes.toString('utf8'));
      await handler(req, res, body, bytes);
    } catch (e) {
      errors.push(e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise((yes, no) => server.once('error', no).listen(0, '127.0.0.1', yes));
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    errors,
    close: async () => {
      const done = new Promise((r) => server.close(r));
      server.closeAllConnections();
      await done;
    },
  };
}

export function route(body, format) {
  if (format === 'responses')
    return {
      provider: 'rolecast-local',
      model: body.model ?? null,
      effort: body.reasoning?.effort ?? null,
    };
  if (format === 'messages') {
    const type = body.thinking?.type;
    const value = body.output_config?.effort;
    const effort =
      type === 'disabled' && value === undefined
        ? 'off'
        : type === 'enabled' && ['low', 'high', 'max'].includes(value)
          ? value
          : null;
    return { provider: 'deepseek-official', model: body.model ?? null, effort };
  }
  throw Error('unsupported protocol');
}

export function responses(res, n, step = {}) {
  const id = 'resp_rc_' + n;
  const model = step.replyModel;
  const item = step.code
    ? { type: 'custom_tool_call', name: 'exec', input: step.code, call_id: 'rc_call_' + n, id: 'ct_' + n }
    : step.tool
      ? {
          type: 'function_call',
          name: step.tool,
          ...(step.ns ? { namespace: step.ns } : {}),
          call_id: 'rc_call_' + n,
          id: 'fc_' + n,
          arguments: JSON.stringify(step.args),
        }
      : {
          type: 'message',
          role: 'assistant',
          id: 'msg_' + n,
          content: [{ type: 'output_text', text: step.text ?? 'ROLECAST_DONE' }],
        };
  const output = {
    id,
    ...(model ? { model } : {}),
    status: 'completed',
    output: [item],
    usage: {
      input_tokens: 100,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 10,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 110,
    },
  };
  const data = [
    { type: 'response.created', response: { id, ...(model ? { model } : {}) } },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: output },
  ];
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    ...step.headers,
  });
  for (const e of data) res.write('event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n');
  res.end();
}
export function messages(res, n, step = {}) {
  const content = step.tool
    ? { type: 'tool_use', id: 'toolu_' + n, name: step.tool, input: {} }
    : { type: 'text', text: '' };
  const delta = step.tool
    ? { type: 'input_json_delta', partial_json: JSON.stringify(step.args) }
    : { type: 'text_delta', text: step.text ?? 'ROLECAST_DONE' };
  const data = [
    {
      type: 'message_start',
      message: {
        type: 'message',
        id: 'msg_' + n,
        role: 'assistant',
        model: step.replyModel ?? 'deepseek-flash',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 0 },
      },
    },
    { type: 'content_block_start', index: 0, content_block: content },
    { type: 'content_block_delta', index: 0, delta },
    { type: 'content_block_stop', index: 0 },
    ...(step.secondArgs
      ? [
          {
            type: 'content_block_start',
            index: 1,
            content_block: { ...content, id: 'toolu_' + n + '_second' },
          },
          {
            type: 'content_block_delta',
            index: 1,
            delta: { type: 'input_json_delta', partial_json: JSON.stringify(step.secondArgs) },
          },
          { type: 'content_block_stop', index: 1 },
        ]
      : []),
    {
      type: 'message_delta',
      delta: { stop_reason: step.tool ? 'tool_use' : 'end_turn', stop_sequence: null },
      usage: { output_tokens: 10 },
    },
    { type: 'message_stop' },
  ];
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  for (const e of data) res.write('event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n');
  res.end();
}

/** A fresh pair of loopback listeners per isolated scenario. No forwarding to any external destination. */
export async function lab(format, respond, run, fixed = null) {
  const received = [],
    gate = [];
  const endpoint = format === 'messages' ? '/v1/messages' : '/v1/responses';
  const upstream = await listen(async (req, res, body) => {
    if (req.url !== endpoint) throw Error('unexpected endpoint');
    const n = received.length + 1;
    if (n > 18) throw Error('request limit');
    const rec = {
      seq: n,
      at: new Date().toISOString(),
      ...route(body, format),
      serviceTier: body.service_tier ?? null,
    };
    received.push(rec);
    const step = await respond({ n, body, rec, headers: req.headers });
    if (step?.drop) {
      rec.status = 'disconnected';
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': incomplete\n\n');
      await new Promise((r) => setTimeout(r, 50));
      return res.destroy();
    }
    if (step?.hold) {
      rec.status = 'held';
      const timeout = setTimeout(() => res.destroy(), 5000);
      res.once('close', () => {
        clearTimeout(timeout);
        rec.status = 'closed';
      });
      return;
    }
    if (step?.error) {
      rec.status = step.error;
      res.writeHead(step.error, { 'content-type': 'application/json', 'retry-after': '0' });
      return res.end(
        JSON.stringify({ error: { type: 'server_error', message: 'simulated transient failure' } }),
      );
    }
    rec.status = 200;
    rec.response = step?.tool ?? (step?.code ? 'exec' : 'text');
    if (step?.replyModel) rec.mockReplyModel = step.replyModel;
    if (step?.headers) rec.headerNames = Object.keys(step.headers);
    (format === 'messages' ? messages : responses)(res, n, step);
  });
  let relay;
  try {
    if (fixed)
      relay = await listen(async (req, res, body, raw) => {
        const got = route(body, format);
        const check = compare(fixed, got);
        const thread = req.headers['thread-id'];
        if (req.url !== endpoint) check.decision = 'deny';
        gate.push({ seq: gate.length + 1, ...got, ...check, thread });
        if (check.decision !== 'allow' || req.url !== endpoint) {
          res.writeHead(403, { 'content-type': 'application/json' });
          return res.end(
            JSON.stringify({ error: { message: 'ROLECAST_DENY', type: 'invalid_request_error' } }),
          );
        }
        // Forward original bytes only to this scenario's mock. Never relay credentials.
        const headers = { 'content-type': 'application/json' };
        if (typeof thread === 'string' && /^[0-9a-f-]{36}$/i.test(thread)) headers['thread-id'] = thread;
        const response = await fetch(upstream.url + endpoint, {
          method: 'POST',
          body: raw,
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        });
        res.writeHead(response.status, { 'content-type': response.headers.get('content-type') });
        res.end(Buffer.from(await response.arrayBuffer()));
      });
    const result = await run((relay ?? upstream).url, received);
    if (relay?.errors.length || upstream.errors.length)
      throw new AggregateError([...(relay?.errors ?? []), ...upstream.errors]);
    return { received, gate, ...result };
  } finally {
    await relay?.close();
    await upstream.close();
  }
}
