# agent-rolecast

[简体中文](./README.md) · English · [Windows download](https://github.com/DrizzleGig/agent-rolecast/releases/download/v0.23.0/agent-rolecast-0.23.0-win.zip) · [npm](https://www.npmjs.com/package/agent-rolecast/v/0.23.0)

**Review individual assignments for Codex and DSH in a local browser panel.** Check the role, model, reasoning effort, file permissions, handoffs and estimated usage for each task. Approval and execution are separate actions. You can inspect receipts and recorded usage by run ID.

## v0.23.0 · Repair rounds and rechecks

Follow a failed check back to the original role, review the returned draft and choose which changes to apply. Each dispatch, write, check and rollback needs separate approval. Review the round budget and export the final report. Scripts run with your local permissions. [Guide and test scope in Chinese](./docs/P23.zh-CN.md)

## v0.22.0 · Change sets and project review

Pick files and individual changes, review the exact result and apply with a group backup. Approve build, test and lint scripts independently. Inspect failures, create a new draft for the original role, export a report or review a group rollback. Commands run with your local privileges, even from a simulated panel. Use trusted projects only. [Guide and checks in Chinese](./docs/P22.zh-CN.md)

## v0.21.0 · Apply and hand off deliverables

Compare a selected version with a project text file. Confirm each write, verify the saved bytes and review each rollback against the latest file. A handoff creates a separate draft with the selected text or excerpt. Dispatch requires fresh approval and a separate start. Download an encrypted project and host backup with originals, revisions and pre-write copies. [Guide and checks in Chinese](./docs/P21.zh-CN.md)

## v0.20.0 · Deliverables

Open **交付成果** from the workspace to search project and host history, preview text and staged files, edit a copy and compare versions. Confirm local redelivery separately. Select and order results from different roles in one plan, review the exact file and download TXT, Markdown or JSON. Revisions are stored locally without additional encryption. They leave accepted evidence and downstream handoffs intact. [Guide and checks in Chinese](./docs/P20.zh-CN.md)

## v0.19.0 · Task workspace

Describe a task to preview a local plan. Follow the current step from review through approval, dispatch, acceptance and optional memory capture. Use **＋ 新任务** to start again without attaching previous notes. [Workspace guide and checks](./docs/P19.zh-CN.md)

## v0.18.0 · Memory recommendations and review

Review local suggestions for each step, check expiry dates, compare possible conflicts and inspect sensitive information warnings. After acceptance you can review proposed entries from the task. Selecting, saving and sharing remain separate choices. [Guide and dual-host checks](./docs/P18.zh-CN.md)

## v0.17.0 · Project memory

Open **智能规划 → 项目记忆** to save background notes, favorite roles, delivery preferences and decisions. Choose entries for individual steps and review the recipients before creating a draft. Memory stays local, scoped to the project and host. Planning advice receives the goal only. [Guide and dual-host checks](./docs/P17.zh-CN.md)

## v0.16.0 · Conversational planning

Open **智能规划** to fill in missing details or change roles, handoffs and spending limits in Chinese. Review the difference before applying a change. Local planning is free by default. In a live panel, **模型建议** lets you inspect the outgoing brief, set a separate planning threshold and authorize a single model run. Task approval and launch remain separate. [Guide and dual-host results](./docs/P16.zh-CN.md)

## v0.15.0 · Plan from a brief

Enter a goal and select **智能规划**. Local rules propose roles, work steps, dependencies, compatible skills and check plugins. Inspect each handoff and usage estimate before creating a draft. Approval, dispatch and automatic progress require separate decisions. [Planning guide and dual-host test results](./docs/P15.zh-CN.md)

## v0.14.0 · Team learning

Open **学习中心** to rate accepted work, inspect role performance, explore improvements and compare revisions of the same team. Ratings are optional and reversible. The project can suggest a team based on prior ratings for similar tasks. You choose whether to use it. Suggested edits open an unsaved copy. [Guide and verification record](./docs/P14.zh-CN.md)

## v0.13.0 · Team scheduling

A short writing request selects a writer. Multi-stage requests can suggest a team with a rationale. After approving the work, select **设置自动推进** to cap launches, concurrency and duration for this page. Rule-based acceptance requires separate consent per eligible intermediate result. Final delivery always waits for your review. **团队效果** shows first-pass results, rejections and measured usage. See the [guide and dual-host test record](./docs/P13.zh-CN.md).

## v0.12.0 · Team console

Choose **并行策划团队** to draft copy and check facts in parallel. Track each handoff, send rejected work back to a specific contributor and preview which results will change. Export a JSON template and map its members to roles in another project. See the [guide and dual-host test record](./docs/P12.zh-CN.md).

## v0.11.0 · Team library

Open **团队工作流** to start with a product, copywriting, code review or documentation team. Create a project template from scratch, customize a preset or reuse a multi-role workflow. Match it by keyword next time. Each task needs its own approval. See the [guide and live test record](./docs/P11.zh-CN.md).

This release supports live dispatch on Codex `0.180.0-alpha.5.1`.

## v0.10.0 · Multi-role workflows

Use **身份工作室 → 工作流程** to choose a role per step. For example, an editor can define the audience, a writer can draft the copy and a reviewer can check it. Each uses its own model, effort, plugins, Skills and acceptance criteria. Only approved handoffs carry text forward. See the [guide and dual-host test record](./docs/P10.zh-CN.md).

## Role Studio

Run `npm run build` and `npm run panel` from the source directory. Open **身份工作室** to define a project role, match phrases, host-specific model and reasoning effort, plugins and Skills, ordered steps and delivery checks. Each step requires acceptance before the next can run. Existing drafts retain their saved settings. See the [Chinese guide and dual-host test record](./docs/P9.zh-CN.md).

## Local capabilities

Run `npm run build`, then `npm run panel:codex` or `npm run panel:dsh`. Live work may consume account quota. Use `npm run panel` to try the interface locally. A role selects a fixed host model and reasoning effort. Review available Skills and read-only checks and save defaults per project, host and role. Execution still requires explicit consent.

The worker sends the selected Skill instructions and exposes a local checker for approved rules. Acceptance requires evidence that every mandatory checker passed the final text. Plugins can contribute Skills or a `rolecast/check-v1` manifest. No general plugin commands or external actions are delegated. See the [integration and test notes in Chinese](./docs/P8.zh-CN.md).

## Which approvals survive an edit?

Suppose you've approved five tasks. You raise the reasoning effort for T3, which writes the README. The release check (T5) consumes that document, so both T3 and T5 need fresh approval. The announcement (T4) uses only the engineer's results from T2. Its approval stands, along with those for T1 and T2.

![The five-task demo. Arrows show handoffs. Changing the documentation task affects the release check and leaves the announcement alone.](./.github/media/rolecast-en.gif)

## Reproduce the result locally

Use **Node.js 24 or newer**. From an empty directory, run the following command. The first run downloads the package from npm.

```sh
npx --yes --registry=https://registry.npmjs.org agent-rolecast@0.23.0 panel --open
```

On Windows you can also extract the [release zip](https://github.com/DrizzleGig/agent-rolecast/releases/download/v0.23.0/agent-rolecast-0.23.0-win.zip) and run `Rolecast.cmd`. Keep the terminal open and the pairing URL private. The interface is in Chinese.

1. Choose **Codex → 打开示例分工** to open the built-in example.
2. Select **全选可确认项 → 核对所选分工 → 仅确认** to review and approve all five tasks without starting them.
3. On T3, click **调整**. Set **指定思考档位** to `medium` and click **预览差异** to preview the change.
4. Look for T3 and T5 under **失效许可** and T1, T2 and T4 under **保留许可**. Click **保存新版本** to save and check the row statuses.

The default simulation makes no model calls. Starting approved work with a live Codex or DSH connection may consume account quota. Usage estimates are advisory.

## Codex and MCP

The [Codex guide](./docs/P3.zh-CN.md) covers the optional plugin and the Codex App Server integration. To submit a draft from an MCP client, configure a local stdio server with an existing absolute project path.

```sh
npx --yes --registry=https://registry.npmjs.org agent-rolecast@0.23.0 mcp --project "/absolute/path/to/project"
```

- `rolecast_prepare` places a draft in the project's inbox and returns an ID and proposed assignments.
- `rolecast_status` returns the last summary seen in the panel. It can be stale or report `awaiting-panel`.

Neither tool can approve, start or retry work. Use the local panel to review assignments. See the [server implementation](./codex/mcp.mjs) and [handoff examples](./examples/decisions.json).

## Upgrading

Back up your local ledger and resolve pending runs by their original IDs before upgrading. Work orders with extensions use format 12 and require v0.8.0 or later. See the [release notes](./docs/P8.zh-CN.md) for details.

If you find an unexpected approval change, [report the steps](https://github.com/DrizzleGig/agent-rolecast/issues) using a synthetic example. Keep personal files, pairing URLs and ledgers private.
