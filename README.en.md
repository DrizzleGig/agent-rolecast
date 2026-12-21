# agent-rolecast

[简体中文](./README.md) · English · [Windows download](https://github.com/DrizzleGig/agent-rolecast/releases/download/v0.7.13/agent-rolecast-0.7.13-win.zip) · [npm](https://www.npmjs.com/package/agent-rolecast/v/0.7.13)

**Review individual assignments for Codex and DSH in a local browser panel.** Check the role, model, reasoning effort, file permissions, handoffs and estimated usage for each task. Approval and execution are separate actions. You can inspect receipts and recorded usage by run ID.

## Which approvals survive an edit?

Suppose you've approved five tasks. You raise the reasoning effort for T3, which writes the README. The release check (T5) consumes that document, so both T3 and T5 need fresh approval. The announcement (T4) uses only the engineer's results from T2. Its approval stands, along with those for T1 and T2.

![The five-task demo. Arrows show handoffs. Changing the documentation task affects the release check and leaves the announcement alone.](./.github/media/rolecast-en.gif)

## Reproduce the result locally

Use **Node.js 24 or newer**. From an empty directory, run the following command. The first run downloads the package from npm.

```sh
npx --yes --registry=https://registry.npmjs.org agent-rolecast@0.7.13 panel --open
```

On Windows you can also extract the [release zip](https://github.com/DrizzleGig/agent-rolecast/releases/download/v0.7.13/agent-rolecast-0.7.13-win.zip) and run `Rolecast.cmd`. Keep the terminal open and the pairing URL private. The interface is in Chinese.

1. Choose **Codex → 打开示例分工** to open the built-in example.
2. Select **全选可确认项 → 核对所选分工 → 仅确认** to review and approve all five tasks without starting them.
3. On T3, click **调整**. Set **指定思考档位** to `medium` and click **预览差异** to preview the change.
4. Look for T3 and T5 under **失效许可** and T1, T2 and T4 under **保留许可**. Click **保存新版本** to save and check the row statuses.

The default simulation makes no model calls. Starting approved work with a live Codex or DSH connection may consume account quota. Usage estimates are advisory.

## Codex and MCP

The [Codex guide](./docs/P3.zh-CN.md) covers the optional plugin and the Codex App Server integration. To submit a draft from an MCP client, configure a local stdio server with an existing absolute project path.

```sh
npx --yes --registry=https://registry.npmjs.org agent-rolecast@0.7.13 mcp --project "/absolute/path/to/project"
```

- `rolecast_prepare` places a draft in the project's inbox and returns an ID and proposed assignments.
- `rolecast_status` returns the last summary seen in the panel. It can be stale or report `awaiting-panel`.

Neither tool can approve, start or retry work. Use the local panel to review assignments. See the [server implementation](./codex/mcp.mjs) and [handoff examples](./examples/decisions.json).

## Upgrading

Back up your local ledger and resolve pending runs by their original IDs before upgrading. Version 0.7.12 cannot take over new format 10 work orders. See the [v0.7.13 notes](./docs/P7.13.zh-CN.md) for details.

If you find an unexpected approval change, [report the steps](https://github.com/DrizzleGig/agent-rolecast/issues) using a synthetic example. Keep personal files, pairing URLs and ledgers private.
