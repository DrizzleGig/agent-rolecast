import { readFileSync } from 'node:fs';
// Native spawn cannot redeem a permit for an independent app-server thread. Leave unrelated tools alone.
try {
  const event = JSON.parse(readFileSync(0, 'utf8'));
  const input = event.tool_input;
  if (
    event.hook_event_name === 'PreToolUse' &&
    /^(?:collaboration[.]?)?spawn_agent$|^Agent$/.test(event.tool_name) &&
    typeof input?.task_name === 'string' &&
    /^rolecast_[a-z0-9][a-z0-9_-]*$/i.test(input.task_name)
  ) {
    console.log(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason:
            'ROLECAST_DENY · 该前缀保留给受管任务。原生派遣无法兑换独立工作线程许可，请提交草稿并在 Rolecast 面板核对。',
        },
      }),
    );
  }
} catch {
  process.exitCode = 1;
}
