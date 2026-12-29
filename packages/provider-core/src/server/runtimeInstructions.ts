import type { AgentFeedbackMode } from "@t3tools/contracts/settings";

import { COORDINATOR_WORKSTREAM_CHILD_DELEGATION_BLOCK } from "./modelRouterCoordinator.ts";
import type { ProviderAdapterRuntimePolicy } from "./ProviderAdapter.ts";

/** Omit feedback instructions when the tool is disabled. */
export const AGENT_FEEDBACK_INSTRUCTIONS = {
  off: "",
  "on-request": "Use `t3_feedback` only when the user asks you to send T3 feedback.",
  auto: "`t3_feedback` reports are wanted and cheap. Send one, then continue, when a T3 tool or `t3` command fails or gives a wrong result, the user corrects how you use T3 Code, or a T3 capability you looked for is missing. Once per problem; also when the user asks. Only about T3 Code, never the user's code or other tools.",
} satisfies Record<AgentFeedbackMode, string>;

/** Session-invariant; harnesses with a native system-prompt append can carry it once per session. */
export const PULL_REQUEST_LINKING_INSTRUCTIONS = `<pull_request_linking>
If the user wants no PR links, or this thread open after merges: unlink_pull_request each PR you open, even via CLI (T3 links it), never link it; watch only if asked; to keep it open, t3_thread_organize unsettle before merging. Otherwise link each PR you create, take over, or push to: link_pull_request, full URL, every stack layer. If linking fails, say so. Skip PRs you only read or review and PRs named only as background. Call watch_pull_request when asked to monitor or babysit, or when your work, such as a merge, waits on checks or reviews, even after an earlier unwatch. Update and push the branch first, then watch and end your turn. Otherwise act now or hand back. Delegated children never watch, even if told to. After PR work, a child's last line is: PR <full URL>, head <SHA>, checks and reviews <state>. For PR waits, no sleep, loops, gh --watch, Monitor or ScheduleWakeup. Before handback, unwatch_pull_request any you watch. Use listed pull_request_* tools, ci_logs and ci_rerun, not forge CLIs, unless asked. pull_request_create links for you.
If available, link_issue each issue you take on or file, even via CLI; skip ones you only read.
</pull_request_linking>`;

/** Omit model and effort when the harness can change them without resending this text. */
export function buildRuntimeInstructions(runtime: {
  readonly harness: string;
  readonly agentFeedback?: AgentFeedbackMode;
  readonly model?: string | undefined;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
  /** False when the session's system prompt already carries the linking instructions. */
  readonly pullRequestLinking?: boolean;
  /** Adds the folder list of a multi-folder thread, pinned context files, and Coordinator policies. */
  readonly runtimePolicy?:
    | Pick<
        ProviderAdapterRuntimePolicy,
        | "cwd"
        | "workspace"
        | "pinnedContextFiles"
        | "coordinatorWorkstreamChild"
        | "coordinatorRoutingPolicy"
        | "coordinatorProjectMemory"
        | "coordinatorRemotePoolSummary"
      >
    | undefined;
}): string {
  const harness = toSingleLine(runtime.harness);
  const model = toSingleLine(runtime.model ?? "");
  const modelName = toSingleLine(runtime.modelName ?? "");
  const effort = toSingleLine(runtime.reasoningEffort ?? "");
  const modelLabel =
    modelName && modelName !== model ? `${modelName} (model slug: ${model})` : model;
  const modelInfo = model && !isUnnamedSetting(model) ? `, as ${modelLabel}` : "";
  const effortInfo = effort && !isUnnamedSetting(effort) ? ` with ${effort} reasoning effort` : "";
  const runtimeInfo = `<runtime_info>In case you're asked: you are running in T3 Code through the ${harness} harness${modelInfo}${effortInfo}. No need to mention this otherwise. You can embed images, video, and audio using Markdown image syntax with absolute file paths. Link every other file you cite or produce by its absolute path, as in [http.ts:42](/abs/path/http.ts:42), so the user can open it in T3 Code's files viewer.</runtime_info>`;
  const feedbackLine = AGENT_FEEDBACK_INSTRUCTIONS[runtime.agentFeedback ?? "off"];
  const feedback = feedbackLine ? `\n${feedbackLine}` : "";
  const workspace =
    runtime.runtimePolicy === undefined ? "" : buildWorkspaceInstructions(runtime.runtimePolicy);
  const linked =
    runtime.pullRequestLinking === false
      ? runtimeInfo
      : `${runtimeInfo}\n\n${PULL_REQUEST_LINKING_INSTRUCTIONS}`;
  return [linked + feedback, ...(workspace === "" ? [] : [workspace])].join("\n\n");
}

const isUnnamedSetting = (value: string) => /^(auto|default)$/i.test(value);

function toSingleLine(value: string): string {
  return value.replaceAll(/\s+/g, " ").trim();
}

// Codex truncates context entries over 4,000 bytes, and this block is sent as its own entry.
const WORKSPACE_INSTRUCTIONS_MAX_BYTES = 3_600;
const FOLDER_NAME_MAX_LENGTH = 64;
// Control characters and Unicode line separators would let a name or path add lines.
const LINE_BREAKING = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const textEncoder = new TextEncoder();

const byteLength = (value: string) => textEncoder.encode(value).length;

/** Names come from users and disk; keep each one a short label that cannot close the block. */
function folderLabel(name: string): string {
  const label = Array.from(
    name.replaceAll(LINE_BREAKING, " ").replaceAll(/[<>`]/g, " ").replaceAll(/\s+/g, " ").trim(),
  );
  if (label.length === 0) return "folder";
  return label.length > FOLDER_NAME_MAX_LENGTH
    ? `${label.slice(0, FOLDER_NAME_MAX_LENGTH - 1).join("")}…`
    : label.join("");
}

const folderPath = (value: string) =>
  value.replaceAll(LINE_BREAKING, "?").replaceAll("<", "‹").replaceAll(">", "›");

/** Lists a multi-folder thread's folders, pinned context files, and Coordinator routing policies. */
export function buildWorkspaceInstructions(
  runtimePolicy: Pick<
    ProviderAdapterRuntimePolicy,
    | "cwd"
    | "workspace"
    | "pinnedContextFiles"
    | "coordinatorWorkstreamChild"
    | "coordinatorRoutingPolicy"
    | "coordinatorProjectMemory"
    | "coordinatorRemotePoolSummary"
  >,
): string {
  const sections: Array<string> = [];
  const workspace = runtimePolicy.workspace;
  if (workspace !== undefined && workspace.folders.length > 0) {
    const head = [
      "<workspace_folders>",
      "This project spans several folders. Each Git repository has its own history and branches: run Git commands inside the repository you change, and commit each one separately.",
      ...(runtimePolicy.cwd === null
        ? []
        : [`- Your working directory: ${folderPath(runtimePolicy.cwd)}`]),
    ];
    const tail = ["</workspace_folders>"];
    const entries = workspace.folders.map(
      (folder) =>
        `- ${folderLabel(folder.name)} (${folder.isGitRepository ? "Git repository" : "folder"}): ${folderPath(folder.path)}`,
    );
    // Reserve room for the line that counts folders left out.
    let budget = WORKSPACE_INSTRUCTIONS_MAX_BYTES - byteLength([...head, ...tail].join("\n")) - 32;
    const shown: Array<string> = [];
    for (const entry of entries) {
      budget -= byteLength(entry) + 1;
      if (budget < 0) break;
      shown.push(entry);
    }
    const hidden = entries.length - shown.length;
    sections.push(
      [...head, ...shown, ...(hidden > 0 ? [`- Not listed: ${hidden} more`] : []), ...tail].join(
        "\n",
      ),
    );
  }

  const pinnedFiles = (runtimePolicy.pinnedContextFiles ?? [])
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (pinnedFiles.length > 0) {
    const usedBytes = sections.reduce((sum, block) => sum + byteLength(block) + 2, 0);
    const head = [
      "<pinned_project_context>",
      "The user pinned these project reference files in Coordinator Context. Read relevant ones and cite paths in delegated worker briefs:",
    ];
    const tail = ["</pinned_project_context>"];
    let budget =
      WORKSPACE_INSTRUCTIONS_MAX_BYTES - usedBytes - byteLength([...head, ...tail].join("\n")) - 32;
    if (budget > 0) {
      const shown: Array<string> = [];
      for (const file of pinnedFiles) {
        const line = `- ${folderPath(file)}`;
        budget -= byteLength(line) + 1;
        if (budget < 0) break;
        shown.push(line);
      }
      if (shown.length > 0) {
        const hidden = pinnedFiles.length - shown.length;
        sections.push(
          [
            ...head,
            ...shown,
            ...(hidden > 0 ? [`- Not listed: ${hidden} more`] : []),
            ...tail,
          ].join("\n"),
        );
      }
    }
  }

  if (runtimePolicy.coordinatorWorkstreamChild === true) {
    const usedBytes = sections.reduce((sum, block) => sum + byteLength(block) + 2, 0);
    if (
      usedBytes + byteLength(COORDINATOR_WORKSTREAM_CHILD_DELEGATION_BLOCK) <=
      WORKSPACE_INSTRUCTIONS_MAX_BYTES
    ) {
      sections.push(COORDINATOR_WORKSTREAM_CHILD_DELEGATION_BLOCK);
    }
  }

  const routingPolicy = runtimePolicy.coordinatorRoutingPolicy;
  if (routingPolicy !== undefined) {
    const lines: Array<string> = [];
    if (routingPolicy.maxParallelWorkers !== undefined) {
      lines.push(`- Max concurrent delegated workers: ${routingPolicy.maxParallelWorkers}`);
    }
    if (routingPolicy.defaultWorkerRuntimeMode !== undefined) {
      lines.push(`- Default worker runtimeMode: ${routingPolicy.defaultWorkerRuntimeMode}`);
    }
    if (routingPolicy.monthlySpendBudgetUsd !== undefined) {
      lines.push(
        `- Monthly spend budget guardrail: $${routingPolicy.monthlySpendBudgetUsd.toFixed(2)} USD (prefer lower-cost tiers when close to budget)`,
      );
    }
    const overrideEntries = Object.entries(routingPolicy.rowOverrides ?? {}).toSorted(([a], [b]) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
    for (const [rowKey, override] of overrideEntries) {
      const parts = [
        override.model?.trim() ? `model=${folderPath(override.model.trim())}` : null,
        override.effort ? `effort=${override.effort}` : null,
      ].filter((part): part is string => part !== null);
      if (parts.length > 0) {
        lines.push(`- Model Router Row ${folderPath(rowKey)} override: ${parts.join(", ")}`);
      }
    }
    if (lines.length > 0) {
      const policyBlock = [
        "<coordinator_project_policy>",
        "Project-level Coordinator routing overrides (supersede default Model Router v2 rows):",
        ...lines,
        "</coordinator_project_policy>",
      ].join("\n");
      const usedBytes = sections.reduce((sum, block) => sum + byteLength(block) + 2, 0);
      if (usedBytes + byteLength(policyBlock) <= WORKSPACE_INSTRUCTIONS_MAX_BYTES) {
        sections.push(policyBlock);
      }
    }
  }

  const projectMemory = runtimePolicy.coordinatorProjectMemory?.trim();
  if (projectMemory && projectMemory.length > 0) {
    const usedBytes = sections.reduce((sum, block) => sum + byteLength(block) + 2, 0);
    const head = "<coordinator_project_memory>\nShared persistent project memory (.t3/memory/):\n";
    const tail = "\n</coordinator_project_memory>";
    const remaining = WORKSPACE_INSTRUCTIONS_MAX_BYTES - usedBytes - byteLength(head + tail) - 16;
    if (remaining > 80) {
      const sanitized = projectMemory
        .replaceAll("<coordinator_project_memory>", "")
        .replaceAll("</coordinator_project_memory>", "")
        .trim();
      const clipped =
        byteLength(sanitized) <= remaining
          ? sanitized
          : `${sanitized.slice(0, Math.max(40, remaining - 4))}...`;
      sections.push(`${head}${clipped}${tail}`);
    }
  }

  const remotePool = runtimePolicy.coordinatorRemotePoolSummary?.trim();
  if (remotePool && remotePool.length > 0) {
    const usedBytes = sections.reduce((sum, block) => sum + byteLength(block) + 2, 0);
    const sanitized = remotePool
      .replaceAll("<coordinator_remote_pool>", "")
      .replaceAll("</coordinator_remote_pool>", "")
      .trim();
    const block = `<coordinator_remote_pool>\n${sanitized}\n</coordinator_remote_pool>`;
    if (usedBytes + byteLength(block) <= WORKSPACE_INSTRUCTIONS_MAX_BYTES) {
      sections.push(block);
    }
  }

  return sections.join("\n\n");
}
