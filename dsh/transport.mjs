// DSH 0.3.0-rc.3's Messages adapter passes an already serialized string to
// global fetch. No proxy, credential access, request body or response logging.
function decode(body, provider) {
  const off = body.thinking?.type === 'disabled' && body.output_config?.effort === undefined;
  const enabled =
    body.thinking?.type === 'enabled' && ['low', 'high', 'max'].includes(body.output_config?.effort);
  return {
    provider,
    model: body.model ?? null,
    effort: off ? 'off' : enabled ? body.output_config.effort : null,
  };
}
function requireMatch(v) {
  if (!v) throw Error('ROLECAST_DENY');
}

function observeStart(response, event) {
  const decoder = new TextDecoder();
  let buf = '',
    seen = false;
  const tap = new TransformStream({
    async transform(bytes, out) {
      if (!seen) {
        buf += decoder.decode(bytes, { stream: true });
        requireMatch(buf.length <= 262144);
        for (;;) {
          const end = /\r?\n\r?\n/.exec(buf);
          if (!end) break;
          const frame = buf.slice(0, end.index);
          buf = buf.slice(end.index + end[0].length);
          const data = frame
            .split(/\r?\n/)
            .filter((s) => s.startsWith('data:'))
            .map((s) => s.slice(5))
            .join('\n');
          if (!data) continue;
          const msg = JSON.parse(data);
          if (msg.type === 'message_start') {
            seen = true;
            buf = '';
            const model = msg.message?.model;
            if (typeof model === 'string' && model.length <= 256) await event('report', { model });
            break;
          }
        }
      }
      out.enqueue(bytes);
    },
  });
  return new Response(response.body.pipeThrough(tap), {
    status: response.status,
    headers: response.headers,
  });
}
export function installTransport(provider, url, probe, fixture, signal) {
  const fetchOriginal = globalThis.fetch;
  let ticket,
    canRetry = false,
    onBypass;
  const target = (url ?? 'https://api.deepseek.com/anthropic') + '/v1/messages';
  async function guarded(input, init) {
    const dest = String(input);
    if (
      (init?.method ?? 'GET') === 'GET' &&
      dest.endsWith('/models') &&
      (url ? dest.startsWith(url + '/') : dest.startsWith('https://api.deepseek.com/'))
    )
      return fetchOriginal(input, { ...init, redirect: 'error' });
    const current = ticket;
    ticket = null;
    if (!current) {
      canRetry = false;
      await onBypass?.();
      throw Error('ROLECAST_DENY');
    }
    const { childId, event, live, tools, index } = current;
    const payload = probe ? probe.beforeFetch(init.body, fixture, index) : init.body;
    const body = JSON.parse(payload);
    const smokeOK =
      !current.smoke ||
      (body.max_tokens === 128 &&
        tools.length === 0 &&
        index === 1 &&
        body.messages?.length === 1 &&
        body.messages[0].role === 'user' &&
        body.messages[0].content?.some((block) => block.type === 'text' && block.text === '仅回复 OK'));
    const valid =
      smokeOK &&
      live() &&
      dest === target &&
      init.method === 'POST' &&
      init.redirect === 'error' &&
      init.headers?.['x-deepseek-harness-session-id'] === childId &&
      body.stream === true &&
      JSON.stringify(body.tools?.map((t) => t.name) ?? []) === JSON.stringify(tools);
    await event('wire', { route: decode(body, provider), valid });
    signal.throwIfAborted();
    requireMatch(valid && live());
    const response = await fetchOriginal(input, {
      ...init,
      body: payload,
      signal: AbortSignal.any([signal, init.signal]),
    });
    await event('response', { status: response.status });
    canRetry = [429, 500, 502, 503, 504, 529].includes(response.status);
    return response.ok && response.body ? observeStart(response, event) : response;
  }
  Object.defineProperty(globalThis, 'fetch', { value: guarded, writable: false, configurable: false });
  return {
    onBypass(fn) {
      onBypass = fn;
    },
    arm(value) {
      requireMatch(!ticket);
      ticket = value;
      canRetry = false;
    },
    clear() {
      ticket = null;
    },
    retryable() {
      return canRetry;
    },
  };
}
