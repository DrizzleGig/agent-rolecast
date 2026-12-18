import { readFileSync, appendFileSync } from 'node:fs';
import { compare } from '../dist/index.js';
function output(hookSpecificOutput) {
  console.log(JSON.stringify({ hookSpecificOutput }));
}
try {
  const event = JSON.parse(readFileSync(0, 'utf8'));
  const cfg = JSON.parse(readFileSync(process.env.ROLECAST_FIXTURE, 'utf8'));
  const row = {
    event: event.hook_event_name,
    tool: event.tool_name,
    model: event.model,
    effort: event.reasoning_effort ?? null,
    agent: event.agent_id,
    session: event.session_id,
    turn: event.turn_id,
    thread: event.thread_id,
    id: event.request_id,
    attempt: event.attempt_number,
    status: event.status,
    usagePresent: event.token_usage != null,
    keys: Object.keys(event).sort(),
  };
  let reply;
  if (
    event.hook_event_name === 'PreToolUse' &&
    /^(?:collaboration\.?)?spawn_agent$|^Agent$/.test(event.tool_name)
  ) {
    const args = event.tool_input;
    row.request = {
      model: args?.model ?? null,
      effort: args?.reasoning_effort ?? null,
      role: args?.agent_type ?? null,
      fork: args?.fork_turns ?? null,
    };
    const check = compare(cfg.approved, { provider: 'rolecast-local', ...row.request });
    row.check = check;
    row.unboundRole = !!args?.agent_type;
    row.denied =
      cfg.enforce &&
      (check.decision !== 'allow' ||
        (!cfg.parametersOnly && (row.unboundRole || args?.fork_turns !== 'none')));
    if (row.denied) {
      reply = {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'ROLECAST_DENY',
      };
    }
  }
  if (cfg.diagnosticDeny && event.hook_event_name === 'PreModelRequest') {
    row.probe = cfg.diagnosticDeny;
    if (cfg.diagnosticDeny === 'stop')
      console.log(JSON.stringify({ continue: false, stopReason: 'ROLECAST_DENY' }));
    else process.exitCode = 2;
  }
  appendFileSync(process.env.ROLECAST_LOG, JSON.stringify(row) + '\n');
  if (reply) output(reply);
} catch {
  console.error('Rolecast fixture unavailable');
  process.exitCode = 2;
}
