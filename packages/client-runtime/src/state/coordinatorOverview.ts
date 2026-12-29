import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  isOrchestrationV2WorkActive,
  latestResultCompletedAt,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItemStatus,
} from "@t3tools/contracts/orchestrationV2";
import type { ProjectEntry } from "@t3tools/contracts/project";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import type { McpAppReference } from "@t3tools/shared/mcpApp";
import { htmlRenderFromToolItem, mcpAppFromToolItem } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import { msg, type Msg } from "gt-i18n";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
  ThreadStructureTurnItem,
} from "./models.ts";
import { subagentRequest } from "./threads.ts";
import {
  normalizeSubagentStatus,
  resolveOverviewSubagentStopTarget,
  type ThreadSubagentOverviewRow,
} from "./threadSubagents.ts";

/**
 * Triage buckets matching Claude Desktop's Project Coordinator (Beta) Overview pane,
 * ordered by human-attention priority.
 */
export const COORDINATOR_THREAD_BUCKETS = [
  "waiting_on_you",
  "working",
  "ready_for_review",
  "landing",
  "idle",
  "resolved",
] as const;

export type CoordinatorThreadBucket = (typeof COORDINATOR_THREAD_BUCKETS)[number];

export interface ModelRouterPlaybookEntry {
  readonly modelId: string;
  readonly displayName: string;
  readonly startEffort: string;
  readonly escalateTo: string;
  readonly summary: string | Msg;
  readonly tier: "light" | "scoped" | "daily" | "hardest";
}

export interface ModelRouterPlaybookProvider {
  readonly driver: "claudeAgent" | "codex" | "antigravity";
  readonly label: string | Msg;
  readonly effortOption: string;
  readonly ladder: string;
  readonly note: string | Msg;
  readonly entries: ReadonlyArray<ModelRouterPlaybookEntry>;
}

export interface ModelRouterAgnosticRow {
  readonly row: number;
  readonly work: string | Msg;
  readonly modelId: string;
  readonly displayName: string;
  readonly driver: "claudeAgent" | "codex" | "antigravity" | "cross";
  readonly startEffort: string;
}

/** Model Router v2 (2026-12-28) model-agnostic 9-row primary routing table. */
export const MODEL_ROUTER_V2_ROWS: ReadonlyArray<ModelRouterAgnosticRow> = [
  {
    row: 1,
    work: msg("Understand video or audio"),
    modelId: "gemini-helium",
    displayName: "Gemini Helium",
    driver: "antigravity",
    startEffort: "high",
  },
  {
    row: 2,
    work: msg("Independent review / second opinion (cross-provider)"),
    modelId: "gpt-6.3-astra",
    displayName: "Opus / Neon / Astra",
    driver: "cross",
    startEffort: "medium",
  },
  {
    row: 3,
    work: msg("Find files, search code, read & summarize logs"),
    modelId: "gpt-6-luna",
    displayName: "GPT-6 Luna",
    driver: "codex",
    startEffort: "high",
  },
  {
    row: 4,
    work: msg("Classify, tag, or extract at any volume"),
    modelId: "gpt-6-luna",
    displayName: "GPT-6 Luna",
    driver: "codex",
    startEffort: "low / high",
  },
  {
    row: 5,
    work: msg("Operate apps through the screen"),
    modelId: "claude-sonnet-5-6",
    displayName: "Sonnet 5.6",
    driver: "claudeAgent",
    startEffort: "medium",
  },
  {
    row: 6,
    work: msg("Finished office files (reports, spreadsheets, slides)"),
    modelId: "gemini-helium",
    displayName: "Gemini Helium",
    driver: "antigravity",
    startEffort: "high",
  },
  {
    row: 7,
    work: msg("Well-scoped code edit with an automatic check"),
    modelId: "gpt-6.2-sol",
    displayName: "GPT-6.2 Sol",
    driver: "codex",
    startEffort: "medium",
  },
  {
    row: 8,
    work: msg("Unchecked scoped edit, web app from spec, routine review, short research"),
    modelId: "claude-sonnet-5-6",
    displayName: "Sonnet 5.6",
    driver: "claudeAgent",
    startEffort: "medium",
  },
  {
    row: 9,
    work: msg("Features, unclear bugs, refactors, architecture, deep research, migrations"),
    modelId: "claude-opus-5-6",
    displayName: "Opus 5.6",
    driver: "claudeAgent",
    startEffort: "medium",
  },
];

/** Structured copy of the Model Router v2 provider ladders used by Coordinator mode. */
export const MODEL_ROUTER_PLAYBOOK: ReadonlyArray<ModelRouterPlaybookProvider> = [
  {
    driver: "claudeAgent",
    label: msg("Claude"),
    effortOption: "effort",
    ladder: "Haiku 5.5 -> Sonnet 5.6 -> Opus 5.6 -> Fable 5.2",
    note: msg(
      "Rows 5, 8, and 9 by default (plus cross-family reviews of OpenAI). Never above high; Fable 5.2 is reserved for explicit requests or second-opinion escalation.",
    ),
    entries: [
      {
        modelId: "claude-haiku-5-5",
        displayName: "Haiku 5.5",
        startEffort: "medium",
        escalateTo: "Sonnet 5.6",
        summary: msg("Claude fallback for search, logs, and extraction (<=100K prompts)"),
        tier: "light",
      },
      {
        modelId: "claude-sonnet-5-6",
        displayName: "Sonnet 5.6",
        startEffort: "medium",
        escalateTo: "Opus 5.6",
        summary: msg(
          "Screen work, unchecked scoped edits, web apps from spec, short research, drafts",
        ),
        tier: "scoped",
      },
      {
        modelId: "claude-opus-5-6",
        displayName: "Opus 5.6",
        startEffort: "medium",
        escalateTo: "GPT-6.3 Astra",
        summary: msg(
          "Features, unclear bugs, refactors, architecture, deep research, OpenAI review",
        ),
        tier: "daily",
      },
      {
        modelId: "claude-fable-5-2",
        displayName: "Fable 5.2",
        startEffort: "medium",
        escalateTo: "high",
        summary: msg("Excluded by default; used only when named or escalating Claude-only reviews"),
        tier: "hardest",
      },
    ],
  },
  {
    driver: "codex",
    label: msg("OpenAI"),
    effortOption: "reasoningEffort",
    ladder: "GPT-6 Luna -> GPT-6.2 Sol -> GPT-6.3 Astra",
    note: msg(
      'Rows 2, 3, 4, and 7 by default. Always pass serviceTier: "default". Effort cap <= high (Astra xhigh only as final escalation). GPT-6.1 Terra excluded by default.',
    ),
    entries: [
      {
        modelId: "gpt-6-luna",
        displayName: "GPT-6 Luna",
        startEffort: "high / low",
        escalateTo: "GPT-6.2 Sol",
        summary: msg("Default for file search, log reading, classification & extraction (<=272K)"),
        tier: "light",
      },
      {
        modelId: "gpt-6.2-sol",
        displayName: "GPT-6.2 Sol",
        startEffort: "medium",
        escalateTo: "Opus 5.6",
        summary: msg("Default for well-scoped code edits backed by a test, build, or script check"),
        tier: "scoped",
      },
      {
        modelId: "gpt-6.3-astra",
        displayName: "GPT-6.3 Astra",
        startEffort: "medium",
        escalateTo: "high -> xhigh",
        summary: msg(
          "Cross-family independent review of Claude work and final escalation after Opus",
        ),
        tier: "hardest",
      },
    ],
  },
  {
    driver: "antigravity",
    label: msg("Gemini"),
    effortOption: "thought_level",
    ladder: "Helium -> 4 Neon -> 4 Carbon",
    note: msg(
      "Rows 1 and 6 by default (plus 3rd-family reviews on Neon). Effort cap <= high; Carbon reserved for explicit asks or Neon review escalation.",
    ),
    entries: [
      {
        modelId: "gemini-helium",
        displayName: "Gemini Helium",
        startEffort: "high",
        escalateTo: "4 Neon",
        summary: msg(
          "Default for video/audio understanding and finished reports, spreadsheets, slides",
        ),
        tier: "scoped",
      },
      {
        modelId: "gemini-4-neon",
        displayName: "Gemini 4 Neon",
        startEffort: "medium",
        escalateTo: "GPT-6.3 Astra",
        summary: msg(
          "Independent review when Claude & OpenAI co-authored; escalation after Helium",
        ),
        tier: "daily",
      },
      {
        modelId: "gemini-4-carbon",
        displayName: "Gemini 4 Carbon",
        startEffort: "medium",
        escalateTo: "high",
        summary: msg("Excluded by default; used only when named or escalating Neon reviews"),
        tier: "hardest",
      },
    ],
  },
];

export interface CoordinatorWorkerPoolProvider {
  readonly driver: ModelRouterPlaybookProvider["driver"];
  readonly label: string | Msg;
  readonly ready: boolean;
  readonly availableModelCount: number;
  readonly instanceIds: ReadonlyArray<string>;
}

/** Matches the live environment's provider catalog against the Model Router pool. */
export function resolveCoordinatorWorkerPool(
  providers:
    | ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "enabled" | "status" | "models">>
    | undefined,
): ReadonlyArray<CoordinatorWorkerPoolProvider> {
  const list = providers ?? [];
  return MODEL_ROUTER_PLAYBOOK.map((playbook) => {
    const matching = list.filter(
      (provider) => provider.driver === playbook.driver && provider.enabled,
    );
    const readyProviders = matching.filter((provider) => provider.status === "ready");
    const active = readyProviders.length > 0 ? readyProviders : matching;
    const modelSlugs = new Set(active.flatMap((provider) => provider.models.map((m) => m.slug)));
    return {
      driver: playbook.driver,
      label: playbook.label,
      ready: readyProviders.length > 0,
      availableModelCount: modelSlugs.size,
      instanceIds: active.map((provider) => provider.instanceId),
    };
  });
}

const EFFORT_OPTION_IDS = ["effort", "reasoningEffort", "thought_level", "thinking_level"] as const;

/** Extracts the routed effort/thinking value from a worker's model selection options. */
export function extractModelSelectionEffort(
  selection: Pick<ModelSelection, "options"> | null | undefined,
): string | null {
  const options = selection?.options;
  if (!options || options.length === 0) return null;
  for (const id of EFFORT_OPTION_IDS) {
    const match = options.find((option) => option.id === id);
    if (match && typeof match.value === "string" && match.value.trim().length > 0) {
      return match.value.trim();
    }
  }
  return null;
}

export interface CoordinatorPullRequestEntry {
  readonly key: string;
  readonly link: ThreadPullRequestLink;
  readonly sourceThreadId: ThreadId;
  readonly sourceTitle: string;
  readonly isCoordinatorThread: boolean;
}

export interface CoordinatorOverviewRow {
  readonly row: ThreadSubagentOverviewRow;
  readonly bucket: CoordinatorThreadBucket;
  readonly pinned: boolean;
  readonly effortLabel: string | null;
  readonly pullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly primaryPullRequest: ThreadPullRequestLink | null;
  readonly mergedPullRequestCount: number;
  readonly openPullRequestCount: number;
  readonly attentionKind: "approval" | "user_input" | null;
}

export interface CoordinatorOverviewSummary {
  readonly rows: ReadonlyArray<CoordinatorOverviewRow>;
  readonly pinnedRows: ReadonlyArray<CoordinatorOverviewRow>;
  readonly byBucket: Readonly<
    Record<CoordinatorThreadBucket, ReadonlyArray<CoordinatorOverviewRow>>
  >;
  readonly unpinnedByBucket: Readonly<
    Record<CoordinatorThreadBucket, ReadonlyArray<CoordinatorOverviewRow>>
  >;
  readonly counts: Readonly<Record<CoordinatorThreadBucket, number>>;
  readonly totalCount: number;
  readonly pullRequests: ReadonlyArray<CoordinatorPullRequestEntry>;
  readonly attentionCount: number;
}

export type CoordinatorThreadsFilter = "all" | "needs_you" | "active" | "pull_requests";

export interface CoordinatorInboxDigest {
  readonly needsYou: ReadonlyArray<CoordinatorOverviewRow>;
  readonly stillWorking: ReadonlyArray<CoordinatorOverviewRow>;
  readonly done: ReadonlyArray<CoordinatorOverviewRow>;
  readonly totalCount: number;
  readonly allClear: boolean;
}

function visiblePullRequestsOf(
  shell: Pick<OrchestrationV2ThreadShell, "pullRequests"> | null | undefined,
): ReadonlyArray<ThreadPullRequestLink> {
  return (shell?.pullRequests ?? []).filter((link) => link.source !== "stack-dismissed");
}

function isPullRequestLanding(link: ThreadPullRequestLink): boolean {
  const snapshot = link.snapshot;
  if (!snapshot || snapshot.state !== "open" || snapshot.isDraft) return false;
  return snapshot.reviewDecision === "approved";
}

function isPullRequestOpen(link: ThreadPullRequestLink): boolean {
  return link.snapshot?.state === "open";
}

function isPullRequestMergedOrClosed(link: ThreadPullRequestLink): boolean {
  const state = link.snapshot?.state;
  return state === "merged" || state === "closed";
}

function isSettledAfterLatestCompletion(
  shell: Pick<
    OrchestrationV2ThreadShell,
    "settledOverride" | "settledAt" | "latestRunCompletedAt" | "lastResultAt" | "latestRunQuiet"
  > | null,
  rowCompletedAt: DateTime.Utc | null,
): boolean {
  if (shell === null || shell.settledOverride !== "settled") return false;
  const completedAt = latestResultCompletedAt(shell) ?? rowCompletedAt;
  if (shell.settledAt == null || completedAt === null) return true;
  return DateTime.toEpochMillis(shell.settledAt) >= DateTime.toEpochMillis(completedAt);
}

const EXPLICIT_USER_DECISION_PATTERNS: ReadonlyArray<RegExp> = [
  /^#{1,4}\s*(?:decision|decisions|question|questions)\s+(?:for\s+(?:the\s+)?user|for\s+you|needed)\b/im,
  /\b(?:which|what)\s+(?:option|replacement|approach|direction|one|path|model)\s+(?:should|would|do)\s+(?:i|we|you)\b/i,
  /\breply\s+(?:with\s+)?["'“][^"'”]+["'”]/i,
  /\bhow\s+would\s+you\s+like\s+(?:me\s+)?to\s+proceed\b/i,
  /\b(?:please\s+)?(?:confirm|choose|pick|let\s+me\s+know)\s+(?:with\s+(?:the\s+)?user|which|how|whether|if\s+you|before)\b/i,
  /\b(?:please\s+)?(?:confirm|clarify)\s*:/i,
  /\b(?:needs?|awaiting|waiting\s+(?:for|on))\s+(?:the\s+)?(?:user(?:'s)?|your)\s+(?:confirmation|clarification|decision|input|approval)\b/i,
  /\b(?:want|would\s+you\s+like)\s+me\s+to\b[^.!?\n]*\?/i,
  /\bshould\s+i\b[^.!?\n]*\?/i,
];

const USER_DIRECTED_QUESTION_CUE =
  /\b(?:you|your|should\s+i|want\s+me|would\s+you|which|reply|confirm|prefer|proceed|option|choose|pick)\b/i;

/** Detects plain-text blockers or decision requests where a worker stopped to ask the user. */
export function assistantTextAwaitsUserDecision(text: string | null | undefined): boolean {
  if (!text) return false;
  const stripped = text.replace(/```[\s\S]*?```/g, "").trim();
  if (stripped.length === 0) return false;
  if (EXPLICIT_USER_DECISION_PATTERNS.some((pattern) => pattern.test(stripped))) {
    return true;
  }
  const lines = stripped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^[-*_]{3,}$/.test(line));
  const lastLine = lines.at(-1);
  if (!lastLine) return false;
  const withoutLinks = lastLine.replace(/https?:\/\/\S+/g, "").trim();
  return withoutLinks.endsWith("?") && USER_DIRECTED_QUESTION_CUE.test(withoutLinks);
}

/** Classifies a delegated worker thread into its Claude Projects (Beta) triage bucket. */
export function classifyCoordinatorWorkerBucket(input: {
  readonly row: ThreadSubagentOverviewRow;
  readonly parentThread: Pick<OrchestrationV2ThreadShell, "branch" | "worktreePath"> | null;
  readonly latestAssistantText?: string | null | undefined;
}): {
  readonly bucket: CoordinatorThreadBucket;
  readonly attentionKind: "approval" | "user_input" | null;
  readonly primaryPullRequest: ThreadPullRequestLink | null;
} {
  const { row } = input;
  const { childShell, status, active, rawSubagent } = row;
  const rawAttentionKind = childShell === null ? null : subagentRequest(childShell);
  const hasPendingCoordinatorQuestion =
    childShell !== null &&
    childShell.archivedAt === null &&
    childShell.settledOverride !== "settled" &&
    childShell.pendingRuntimeRequest?.kind === "user_input";
  const latestMessageText =
    input.latestAssistantText ??
    row.subagent?.result ??
    (childShell?.latestVisibleMessage?.role === "assistant"
      ? childShell.latestVisibleMessage.text
      : null);
  const hasConversationalQuestion =
    !active &&
    !row.subtreeActive &&
    childShell !== null &&
    childShell.archivedAt === null &&
    childShell.settledOverride !== "settled" &&
    assistantTextAwaitsUserDecision(latestMessageText);
  const attentionKind =
    rawAttentionKind ??
    (hasPendingCoordinatorQuestion || hasConversationalQuestion ? "user_input" : null);
  const prs = visiblePullRequestsOf(childShell);
  const landingPr = prs.find(isPullRequestLanding) ?? null;
  const openPr = landingPr ?? prs.find(isPullRequestOpen) ?? null;
  const primaryPullRequest = openPr ?? prs[0] ?? null;

  if (attentionKind !== null) {
    return { bucket: "waiting_on_you", attentionKind, primaryPullRequest };
  }
  if (active || row.subtreeActive) {
    return { bucket: "working", attentionKind: null, primaryPullRequest };
  }
  if (landingPr !== null) {
    return { bucket: "landing", attentionKind: null, primaryPullRequest: landingPr };
  }
  if (status === "waiting" || (status === "idle" && rawSubagent?.parked === true)) {
    return { bucket: "idle", attentionKind: null, primaryPullRequest };
  }
  if (childShell?.archivedAt != null) {
    return { bucket: "resolved", attentionKind: null, primaryPullRequest };
  }
  if (openPr !== null) {
    return { bucket: "ready_for_review", attentionKind: null, primaryPullRequest };
  }
  if (primaryPullRequest !== null && isPullRequestMergedOrClosed(primaryPullRequest)) {
    return { bucket: "resolved", attentionKind: null, primaryPullRequest };
  }
  if (status === "failed") {
    return { bucket: "ready_for_review", attentionKind: null, primaryPullRequest };
  }
  if (isSettledAfterLatestCompletion(childShell, row.completedAt)) {
    return { bucket: "resolved", attentionKind: null, primaryPullRequest };
  }
  // Completed/idle Coordinator workers and project threads stay in Ready for review even after
  // opening them and returning Back, until the user explicitly resolves (settles) or archives them.
  if (status === "completed" || status === "idle") {
    return { bucket: "ready_for_review", attentionKind: null, primaryPullRequest };
  }
  return { bucket: "resolved", attentionKind: null, primaryPullRequest };
}

function dateTimeEpochMs(value: DateTime.Utc | null | undefined): number {
  return value ? DateTime.toEpochMillis(value) : 0;
}

function projectThreadShellStatus(
  shell: OrchestrationV2ThreadShell,
): OrchestrationV2TurnItemStatus {
  const rawStatus =
    shell.activityRunStatus ?? (shell.status === "queued" ? "pending" : shell.status);
  const normalized = normalizeSubagentStatus(rawStatus);
  if (isOrchestrationV2WorkActive(normalized)) return normalized;
  const hasLiveSubagents =
    (shell.runningSubagentCount ?? 0) > 0 ||
    shell.pendingBackgroundTasks?.some((task) => task.kind === "subagent") === true;
  return hasLiveSubagents ? "running" : normalized;
}

/**
 * Merges same-project top-level threads (such as threads launched via `t3_thread_launch` or
 * started directly in the project) into a Coordinator's delegated worker rows so the
 * Project threads panel and header digest reflect all project work like Claude Projects (Beta).
 */
export function mergeCoordinatorProjectThreads(input: {
  readonly existingRows: ReadonlyArray<ThreadSubagentOverviewRow>;
  readonly coordinatorThreadId: ThreadId;
  readonly projectId: ProjectId | null;
  readonly projectShells: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly isThreadHidden?: ((threadId: ThreadId) => boolean) | undefined;
}): ReadonlyArray<ThreadSubagentOverviewRow> {
  if (input.projectId === null || input.projectShells.length === 0) {
    return input.existingRows;
  }

  const seenThreadIds = new Set<ThreadId>([input.coordinatorThreadId]);
  for (const row of input.existingRows) {
    if (row.childThreadId !== null) seenThreadIds.add(row.childThreadId);
  }

  const extraRows: ThreadSubagentOverviewRow[] = [];
  for (const shell of input.projectShells) {
    if (shell.projectId !== input.projectId) continue;
    if (seenThreadIds.has(shell.id)) continue;
    if (shell.deletedAt !== null) continue;
    if (input.isThreadHidden?.(shell.id) === true) continue;
    if (shell.lineage.sideChat === true) continue;
    if (shell.interactionMode === "coordinator") continue;
    // Nested subagents owned by another top-level project thread stay inside that thread's own view.
    if (
      shell.lineage.relationshipToParent === "subagent" &&
      shell.lineage.parentThreadId !== input.coordinatorThreadId
    ) {
      continue;
    }

    seenThreadIds.add(shell.id);
    const status = projectThreadShellStatus(shell);
    const active = isOrchestrationV2WorkActive(status);
    const startedAt = active
      ? (shell.activityRunStartedAt ?? shell.latestRunStartedAt ?? shell.createdAt)
      : (shell.latestRunStartedAt ?? shell.createdAt);
    const completedAt = active ? null : (shell.latestRunCompletedAt ?? null);
    const updatedAt = shell.updatedAt ?? completedAt ?? startedAt ?? null;
    extraRows.push({
      key: `thread:${shell.id}`,
      depth: 0,
      parentThreadId: input.coordinatorThreadId,
      childThreadId: shell.id,
      subagent: null,
      rawSubagent: null,
      childShell: shell,
      workflowGroup: null,
      stopTarget: resolveOverviewSubagentStopTarget({
        subagent: null,
        childThreadId: shell.id,
        childShell: shell,
        active,
      }),
      status,
      active,
      subtreeActive: active,
      childCount: shell.runningSubagentCount ?? 0,
      startedAt,
      completedAt,
      updatedAt,
      sortTimeMs: Math.max(
        dateTimeEpochMs(startedAt),
        dateTimeEpochMs(completedAt),
        dateTimeEpochMs(shell.updatedAt),
        dateTimeEpochMs(shell.createdAt),
      ),
    });
  }

  if (extraRows.length === 0) return input.existingRows;

  extraRows.sort((left, right) => {
    if (left.subtreeActive !== right.subtreeActive) return left.subtreeActive ? -1 : 1;
    if (left.sortTimeMs !== right.sortTimeMs) return right.sortTimeMs - left.sortTimeMs;
    return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
  });

  return [...input.existingRows, ...extraRows];
}

/** Builds the bucketed Overview model and aggregated PR list for a Coordinator thread. */
export function deriveCoordinatorOverview(input: {
  readonly rows: ReadonlyArray<ThreadSubagentOverviewRow>;
  readonly parentThread: Pick<
    OrchestrationV2ThreadShell,
    "id" | "title" | "branch" | "worktreePath" | "pullRequests"
  > | null;
  readonly latestAssistantTextByThreadId?: ReadonlyMap<ThreadId, string> | undefined;
}): CoordinatorOverviewSummary {
  const byBucketMutable: Record<CoordinatorThreadBucket, CoordinatorOverviewRow[]> = {
    waiting_on_you: [],
    working: [],
    ready_for_review: [],
    landing: [],
    idle: [],
    resolved: [],
  };
  const unpinnedByBucketMutable: Record<CoordinatorThreadBucket, CoordinatorOverviewRow[]> = {
    waiting_on_you: [],
    working: [],
    ready_for_review: [],
    landing: [],
    idle: [],
    resolved: [],
  };
  const pinnedRows: CoordinatorOverviewRow[] = [];
  const overviewRows: CoordinatorOverviewRow[] = [];
  const prByKey = new Map<string, CoordinatorPullRequestEntry>();

  const registerPullRequests = (
    links: ReadonlyArray<ThreadPullRequestLink>,
    sourceThreadId: ThreadId,
    sourceTitle: string,
    isCoordinatorThread: boolean,
  ) => {
    for (const link of links) {
      const key = `${link.host}:${link.repository}#${link.number}`;
      if (!prByKey.has(key)) {
        prByKey.set(key, { key, link, sourceThreadId, sourceTitle, isCoordinatorThread });
      }
    }
  };

  if (input.parentThread !== null) {
    registerPullRequests(
      visiblePullRequestsOf(input.parentThread),
      input.parentThread.id,
      input.parentThread.title,
      true,
    );
  }

  // Only top-level Coordinator threads (depth === 0) appear in triage buckets;
  // nested sub-shards stay inside their parent thread while still contributing PR links.
  for (const row of input.rows) {
    if (row.depth > 0) {
      if (row.childShell !== null) {
        registerPullRequests(
          visiblePullRequestsOf(row.childShell),
          row.childShell.id,
          row.childShell.title,
          false,
        );
      }
      continue;
    }
    const classification = classifyCoordinatorWorkerBucket({
      row,
      parentThread: input.parentThread,
      latestAssistantText:
        row.childThreadId !== null
          ? (input.latestAssistantTextByThreadId?.get(row.childThreadId) ?? null)
          : null,
    });
    const selection = row.subagent?.modelSelection ?? row.childShell?.modelSelection;
    const workerPullRequests = visiblePullRequestsOf(row.childShell);
    const mergedPullRequestCount = workerPullRequests.filter(
      (link) => link.snapshot?.state === "merged",
    ).length;
    const openPullRequestCount = workerPullRequests.filter(
      (link) => link.snapshot?.state === "open",
    ).length;
    const pinned = row.childShell?.pinnedAt != null;
    const overviewRow: CoordinatorOverviewRow = {
      row,
      bucket: classification.bucket,
      pinned,
      effortLabel: extractModelSelectionEffort(selection),
      pullRequests: workerPullRequests,
      primaryPullRequest: classification.primaryPullRequest,
      mergedPullRequestCount,
      openPullRequestCount,
      attentionKind: classification.attentionKind,
    };
    overviewRows.push(overviewRow);
    byBucketMutable[classification.bucket].push(overviewRow);
    if (pinned) {
      pinnedRows.push(overviewRow);
    } else {
      unpinnedByBucketMutable[classification.bucket].push(overviewRow);
    }

    if (row.childShell !== null) {
      registerPullRequests(workerPullRequests, row.childShell.id, row.childShell.title, false);
    }
  }

  const counts: Record<CoordinatorThreadBucket, number> = {
    waiting_on_you: byBucketMutable.waiting_on_you.length,
    working: byBucketMutable.working.length,
    ready_for_review: byBucketMutable.ready_for_review.length,
    landing: byBucketMutable.landing.length,
    idle: byBucketMutable.idle.length,
    resolved: byBucketMutable.resolved.length,
  };

  return {
    rows: overviewRows,
    pinnedRows,
    byBucket: byBucketMutable,
    unpinnedByBucket: unpinnedByBucketMutable,
    counts,
    totalCount: overviewRows.length,
    pullRequests: [...prByKey.values()],
    attentionCount: counts.waiting_on_you + counts.ready_for_review,
  };
}

/** Filters coordinator worker rows by search query and quick filter tab. */
export function filterCoordinatorOverviewRows(
  rows: ReadonlyArray<CoordinatorOverviewRow>,
  query: string,
  filter: CoordinatorThreadsFilter = "all",
): ReadonlyArray<CoordinatorOverviewRow> {
  const normalized = query.trim().toLowerCase();
  return rows.filter((entry) => {
    if (filter === "needs_you" && entry.bucket !== "waiting_on_you") return false;
    if (filter === "active" && entry.bucket !== "working" && entry.bucket !== "waiting_on_you") {
      return false;
    }
    if (filter === "pull_requests" && entry.pullRequests.length === 0) return false;
    if (normalized.length === 0) return true;
    const { row } = entry;
    const haystacks = [
      row.childShell?.title,
      row.subagent?.title,
      row.subagent?.prompt,
      row.subagent?.result,
      row.childShell?.branch,
      row.subagent?.model,
      row.childShell?.modelSelection?.model,
      entry.effortLabel,
      ...entry.pullRequests.flatMap((pr) => [`#${pr.number}`, pr.snapshot?.title]),
    ];
    return haystacks.some((value) => value?.toLowerCase().includes(normalized) === true);
  });
}

/** Groups delegated workers into Claude Projects' inbox digest: Needs you, Still working, Done. */
export function deriveCoordinatorInboxDigest(
  overview: Pick<CoordinatorOverviewSummary, "byBucket" | "totalCount">,
): CoordinatorInboxDigest {
  const needsYou = overview.byBucket.waiting_on_you;
  const stillWorking = [...overview.byBucket.working, ...overview.byBucket.idle];
  const done = [
    ...overview.byBucket.ready_for_review,
    ...overview.byBucket.landing,
    ...overview.byBucket.resolved,
  ];
  return {
    needsYou,
    stillWorking,
    done,
    totalCount: overview.totalCount,
    allClear: needsYou.length === 0 && stillWorking.length === 0 && overview.totalCount > 0,
  };
}

export const COORDINATOR_NOTIFICATION_PRESETS = [
  "all",
  "coordinator_and_threads",
  "coordinator_only",
  "needs_input",
  "nothing",
] as const;

export type CoordinatorNotificationPreset = (typeof COORDINATOR_NOTIFICATION_PRESETS)[number];

export const DEFAULT_COORDINATOR_NOTIFICATION_PRESET: CoordinatorNotificationPreset =
  "coordinator_and_threads";

export function isCoordinatorNotificationPreset(
  value: unknown,
): value is CoordinatorNotificationPreset {
  return (
    typeof value === "string" &&
    (COORDINATOR_NOTIFICATION_PRESETS as ReadonlyArray<string>).includes(value)
  );
}

/** Whether a notification event in a Coordinator project should alert under the chosen preset. */
export function shouldNotifyCoordinatorThread(input: {
  readonly preset: CoordinatorNotificationPreset;
  readonly isCoordinatorThread: boolean;
  readonly kind: "completion" | "input" | "error";
}): boolean {
  switch (input.preset) {
    case "nothing":
      return false;
    case "all":
      return true;
    case "coordinator_only":
      return input.isCoordinatorThread;
    case "needs_input":
      return input.kind === "input" || input.kind === "error";
    case "coordinator_and_threads":
      return input.isCoordinatorThread || input.kind === "input" || input.kind === "error";
  }
}

/** Extracts the most relevant question or confirmation paragraph from a plain-text worker message. */
export function extractAssistantDecisionExcerpt(text: string | null | undefined): string {
  if (!text) return "";
  const stripped = text.replace(/```[\s\S]*?```/g, "").trim();
  if (stripped.length === 0) return "";
  const blocks = stripped
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]!;
    if (assistantTextAwaitsUserDecision(block)) {
      return block.length > 360 ? `${block.slice(0, 357)}…` : block;
    }
  }
  const fallback = blocks.at(-1) ?? stripped;
  return fallback.length > 360 ? `${fallback.slice(0, 357)}…` : fallback;
}

export type CoordinatorArtifactKind =
  | "plan"
  | "pull_request"
  | "file"
  | "report"
  | "html_render"
  | "mcp_app";

export interface CoordinatorArtifactItem {
  readonly id: string;
  readonly kind: CoordinatorArtifactKind;
  readonly title: string;
  readonly previewLines: ReadonlyArray<string>;
  readonly badgeLabel: string | Msg | null;
  readonly mergedCount?: number;
  readonly sourceThreadId: ThreadId;
  readonly sourceTitle: string;
  readonly updatedAt: string | null;
  readonly filePath: string | null;
  readonly pullRequest: ThreadPullRequestLink | null;
  readonly htmlRender?: HtmlRenderReference | null;
  readonly mcpApp?: McpAppReference | null;
}

function summarizeLines(text: string | null | undefined, maxLines = 3): ReadonlyArray<string> {
  if (!text) return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .filter((line) => line.length > 0)
    .slice(0, maxLines);
}

function extractPlanHeading(markdown: string, fallback: string): string {
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      const heading = line.replace(/^#+\s*/, "").trim();
      if (heading.length > 0) return heading;
    }
    return line.slice(0, 84);
  }
  return fallback;
}

/**
 * Collects tangible outputs (HTML renders, MCP apps, plans, pull requests, changed files, and
 * worker reports) across both the Coordinator and its worker threads for the Artifacts carousel.
 */
export function deriveCoordinatorArtifacts(input: {
  readonly overview: Pick<CoordinatorOverviewSummary, "rows" | "pullRequests">;
  readonly projection: {
    readonly thread: Pick<OrchestrationV2ThreadProjection["thread"], "id" | "title">;
    readonly turnItems: ReadonlyArray<
      OrchestrationV2ThreadProjection["turnItems"][number] | ThreadStructureTurnItem
    >;
  } | null;
  readonly workerTurnItemsByThreadId?: ReadonlyMap<
    ThreadId,
    ReadonlyArray<OrchestrationV2ThreadProjection["turnItems"][number] | ThreadStructureTurnItem>
  >;
}): ReadonlyArray<CoordinatorArtifactItem> {
  const items: CoordinatorArtifactItem[] = [];
  const seenIds = new Set<string>();
  const pushUnique = (item: CoordinatorArtifactItem) => {
    if (seenIds.has(item.id)) return;
    seenIds.add(item.id);
    items.push(item);
  };

  const collectTurnItems = (
    sourceThreadId: ThreadId,
    sourceTitle: string,
    turnItems: ReadonlyArray<
      OrchestrationV2ThreadProjection["turnItems"][number] | ThreadStructureTurnItem
    >,
  ) => {
    for (const turnItem of turnItems) {
      const updatedAt =
        "updatedAt" in turnItem && turnItem.updatedAt
          ? DateTime.formatIso(turnItem.updatedAt)
          : null;
      if (turnItem.type === "proposed_plan") {
        const heading = extractPlanHeading(turnItem.markdown, turnItem.title ?? sourceTitle);
        pushUnique({
          id: `plan:${turnItem.planId}`,
          kind: "plan",
          title: heading,
          previewLines: summarizeLines(turnItem.markdown, 3),
          badgeLabel: msg("Plan"),
          sourceThreadId,
          sourceTitle,
          updatedAt,
          filePath: null,
          pullRequest: null,
        });
      } else if (turnItem.type === "file_change") {
        const fileName = turnItem.fileName;
        const baseName = fileName.split(/[\\/]/).at(-1) ?? fileName;
        const additions = turnItem.additions ?? 0;
        const deletions = turnItem.deletions ?? 0;
        const stats = additions > 0 || deletions > 0 ? `+${additions} -${deletions}` : null;
        pushUnique({
          id: `file:${fileName}`,
          kind: "file",
          title: baseName,
          previewLines: [fileName],
          badgeLabel: stats,
          sourceThreadId,
          sourceTitle,
          updatedAt,
          filePath: fileName,
          pullRequest: null,
        });
      } else if (turnItem.type === "dynamic_tool") {
        const htmlRender = htmlRenderFromToolItem(turnItem);
        if (htmlRender !== undefined) {
          pushUnique({
            id: `html:${htmlRender.attachmentId}`,
            kind: "html_render",
            title: htmlRender.title,
            previewLines: [sourceTitle],
            badgeLabel: "HTML",
            sourceThreadId,
            sourceTitle,
            updatedAt,
            filePath: null,
            pullRequest: null,
            htmlRender,
          });
          continue;
        }
        const mcpApp = mcpAppFromToolItem(turnItem);
        if (mcpApp !== undefined) {
          pushUnique({
            id: `app:${mcpApp.attachmentId}`,
            kind: "mcp_app",
            title: mcpApp.tool,
            previewLines: [mcpApp.server, sourceTitle],
            badgeLabel: msg("App"),
            sourceThreadId,
            sourceTitle,
            updatedAt,
            filePath: null,
            pullRequest: null,
            mcpApp,
          });
        }
      }
    }
  };

  if (input.projection !== null) {
    collectTurnItems(
      input.projection.thread.id,
      input.projection.thread.title,
      input.projection.turnItems,
    );
  }

  if (input.workerTurnItemsByThreadId && input.workerTurnItemsByThreadId.size > 0) {
    const titleByThreadId = new Map<ThreadId, string>();
    for (const entry of input.overview.rows) {
      const targetId = entry.row.childShell?.id ?? entry.row.subagent?.childThreadId ?? null;
      if (!targetId) continue;
      const title = entry.row.childShell?.title ?? entry.row.subagent?.title ?? "";
      if (title.length > 0) titleByThreadId.set(targetId, title);
    }
    for (const [workerThreadId, turnItems] of input.workerTurnItemsByThreadId) {
      if (workerThreadId === input.projection?.thread.id) continue;
      const sourceTitle = titleByThreadId.get(workerThreadId) ?? String(workerThreadId);
      collectTurnItems(workerThreadId, sourceTitle, turnItems);
    }
  }

  for (const prEntry of input.overview.pullRequests) {
    const snapshot = prEntry.link.snapshot;
    const stateLabel: string | Msg =
      snapshot?.state === "merged"
        ? msg("Merged")
        : snapshot?.reviewDecision === "approved"
          ? msg("Approved")
          : snapshot?.isDraft
            ? msg("Draft")
            : snapshot?.state === "closed"
              ? msg("Closed")
              : msg("Open");
    const diffLine =
      snapshot?.additions !== undefined && snapshot?.deletions !== undefined
        ? `+${snapshot.additions} -${snapshot.deletions}`
        : null;
    pushUnique({
      id: `pr:${prEntry.key}`,
      kind: "pull_request",
      title: snapshot?.title ?? `#${prEntry.link.number}`,
      previewLines: [
        `#${prEntry.link.number}${diffLine ? ` · ${diffLine}` : ""}`,
        prEntry.sourceTitle,
      ],
      badgeLabel: stateLabel,
      sourceThreadId: prEntry.sourceThreadId,
      sourceTitle: prEntry.sourceTitle,
      updatedAt: snapshot?.updatedAt ?? prEntry.link.linkedAt,
      filePath: null,
      pullRequest: prEntry.link,
    });
  }

  for (const entry of input.overview.rows) {
    const result = entry.row.subagent?.result?.trim();
    if (!result || result.length < 24) continue;
    const targetId = entry.row.childShell?.id ?? entry.row.subagent?.childThreadId ?? null;
    if (!targetId) continue;
    const title = entry.row.childShell?.title ?? entry.row.subagent?.title ?? result.slice(0, 48);
    pushUnique({
      id: `report:${entry.row.key}`,
      kind: "report",
      title,
      previewLines: summarizeLines(result, 3),
      badgeLabel: entry.mergedPullRequestCount > 0 ? null : msg("Report"),
      ...(entry.mergedPullRequestCount > 0 ? { mergedCount: entry.mergedPullRequestCount } : {}),
      sourceThreadId: targetId,
      sourceTitle: title,
      updatedAt: entry.row.updatedAt ? DateTime.formatIso(entry.row.updatedAt) : null,
      filePath: null,
      pullRequest: entry.primaryPullRequest,
    });
  }

  return [...items].sort((left, right) => {
    const leftMs = left.updatedAt ? Date.parse(left.updatedAt) : 0;
    const rightMs = right.updatedAt ? Date.parse(right.updatedAt) : 0;
    return (Number.isNaN(rightMs) ? 0 : rightMs) - (Number.isNaN(leftMs) ? 0 : leftMs);
  });
}

/** Well-known project instruction and memory filenames surfaced at the top of the Context tab. */
const COORDINATOR_INSTRUCTION_FILES = [
  "CLAUDE.md",
  "AGENTS.md",
  ".claude/CLAUDE.md",
  "README.md",
  ".cursorrules",
  "t3.json",
] as const;

export interface ClassifiedProjectContextEntries {
  readonly instructionFiles: ReadonlyArray<ProjectEntry>;
  readonly directories: ReadonlyArray<ProjectEntry>;
  readonly files: ReadonlyArray<ProjectEntry>;
}

/** Separates workspace entries into instruction/memory files, folders, and regular files. */
export function classifyProjectContextEntries(
  entries: ReadonlyArray<ProjectEntry>,
  query = "",
): ClassifiedProjectContextEntries {
  const normalizedQuery = query.trim().toLowerCase();
  const instructionSet = new Set<string>(
    COORDINATOR_INSTRUCTION_FILES.map((name) => name.toLowerCase()),
  );
  const instructionFiles: ProjectEntry[] = [];
  const directories: ProjectEntry[] = [];
  const files: ProjectEntry[] = [];

  for (const entry of entries) {
    if (normalizedQuery.length > 0 && !entry.path.toLowerCase().includes(normalizedQuery)) {
      continue;
    }
    if (entry.kind === "directory") {
      directories.push(entry);
      continue;
    }
    const lower = entry.path.toLowerCase();
    const baseName = lower.split(/[\\/]/).at(-1) ?? lower;
    if (instructionSet.has(lower) || instructionSet.has(baseName)) {
      instructionFiles.push(entry);
    } else {
      files.push(entry);
    }
  }

  const byPath = (left: ProjectEntry, right: ProjectEntry) => left.path.localeCompare(right.path);
  return {
    instructionFiles: [...instructionFiles].sort(byPath),
    directories: [...directories].sort(byPath),
    files: [...files].sort(byPath),
  };
}

export type CoordinatorProjectDirectorySort = "recent" | "name" | "activity";

export interface CoordinatorProjectCardSummary {
  readonly project: EnvironmentProject;
  readonly pinned: boolean;
  readonly coordinatorThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly latestCoordinatorThread: EnvironmentThreadShell | null;
  readonly activeCoordinatorCount: number;
  readonly activeThreadCount: number;
  readonly needsYouCount: number;
  readonly openPullRequestCount: number;
  readonly totalThreadCount: number;
  readonly trackedRepoCount: number;
  readonly lastActivityAt: string;
}

function parseTimestamp(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Aggregates projects and their Coordinator threads for the Projects (Beta) 2-column directory. */
export function deriveCoordinatorProjectDirectory(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}): ReadonlyArray<CoordinatorProjectCardSummary> {
  const threadsByProjectKey = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of input.threads) {
    if (thread.deletedAt !== null || thread.archivedAt !== null) continue;
    const key = `${thread.environmentId}:${thread.projectId}`;
    const bucket = threadsByProjectKey.get(key);
    if (bucket) bucket.push(thread);
    else threadsByProjectKey.set(key, [thread]);
  }

  const cards: CoordinatorProjectCardSummary[] = [];
  for (const project of input.projects) {
    if (project.archivedAt != null) continue;
    const key = `${project.environmentId}:${project.id}`;
    const projectThreads = threadsByProjectKey.get(key) ?? [];
    const coordinatorThreads = projectThreads
      .filter((thread) => thread.interactionMode === "coordinator")
      .sort((left, right) => parseTimestamp(right.updatedAt) - parseTimestamp(left.updatedAt));

    let activeCoordinatorCount = 0;
    let activeThreadCount = 0;
    let needsYouCount = 0;
    const seenPrKeys = new Set<string>();
    let latestMs = parseTimestamp(project.updatedAt);
    let lastActivityAt = project.updatedAt;

    for (const thread of projectThreads) {
      const updatedMs = parseTimestamp(thread.updatedAt);
      if (updatedMs > latestMs) {
        latestMs = updatedMs;
        lastActivityAt = thread.updatedAt;
      }
      const isThreadActive =
        thread.runtime?.status === "running" ||
        thread.runtime?.status === "starting" ||
        (thread.runningSubagentCount ?? 0) > 0;
      if (isThreadActive) {
        activeThreadCount += 1;
        if (thread.interactionMode === "coordinator") {
          activeCoordinatorCount += 1;
        }
      }
      if (
        thread.hasPendingApprovals ||
        thread.hasPendingUserInput ||
        thread.pendingSubagentRequest != null
      ) {
        needsYouCount += 1;
      }
      for (const pr of thread.pullRequests) {
        if (pr.source === "stack-dismissed") continue;
        if (pr.snapshot?.state === "open") {
          seenPrKeys.add(`${pr.host}:${pr.repository}#${pr.number}`);
        }
      }
    }

    cards.push({
      project,
      pinned: Boolean(project.pinnedAt),
      coordinatorThreads,
      latestCoordinatorThread: coordinatorThreads[0] ?? null,
      activeCoordinatorCount,
      activeThreadCount,
      needsYouCount,
      openPullRequestCount: seenPrKeys.size,
      totalThreadCount: projectThreads.length,
      trackedRepoCount: 1 + (project.trackedFolders?.length ?? 0),
      lastActivityAt,
    });
  }

  return cards;
}

/** Filters and sorts Projects (Beta) directory cards by query and chosen ordering. */
export function filterAndSortCoordinatorProjects(
  cards: ReadonlyArray<CoordinatorProjectCardSummary>,
  query: string,
  sort: CoordinatorProjectDirectorySort = "recent",
): ReadonlyArray<CoordinatorProjectCardSummary> {
  const normalized = query.trim().toLowerCase();
  const filtered =
    normalized.length === 0
      ? cards
      : cards.filter((card) => {
          const haystacks = [
            card.project.title,
            card.project.workspaceRoot,
            card.project.repositoryIdentity?.displayName,
            card.latestCoordinatorThread?.title,
            ...(card.project.trackedFolders ?? []).map((folder) => folder.name),
          ];
          return haystacks.some((value) => value?.toLowerCase().includes(normalized) === true);
        });

  return [...filtered].sort((left, right) => {
    if (sort === "name") {
      return left.project.title.localeCompare(right.project.title);
    }
    if (sort === "activity") {
      const leftScore =
        left.needsYouCount * 100 +
        (left.activeCoordinatorCount + left.activeThreadCount) * 20 +
        left.coordinatorThreads.length * 5 +
        left.openPullRequestCount;
      const rightScore =
        right.needsYouCount * 100 +
        (right.activeCoordinatorCount + right.activeThreadCount) * 20 +
        right.coordinatorThreads.length * 5 +
        right.openPullRequestCount;
      if (rightScore !== leftScore) return rightScore - leftScore;
    }
    return parseTimestamp(right.lastActivityAt) - parseTimestamp(left.lastActivityAt);
  });
}

export interface CoordinatorSuggestedThread {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly modelHint: string | null;
}

/**
 * Extracts clickable "Suggested threads" cards from a Coordinator response when the model emits
 * either a fenced ```suggested-threads JSON array or a `### Suggested threads` bullet section.
 */
export function parseCoordinatorSuggestedThreads(
  text: string | null | undefined,
): ReadonlyArray<CoordinatorSuggestedThread> {
  if (!text || text.trim().length === 0) return [];
  const results: CoordinatorSuggestedThread[] = [];
  const seen = new Set<string>();

  const pushSuggestion = (title: string, prompt: string, modelHint: string | null) => {
    const cleanTitle = title.trim();
    const cleanPrompt = prompt.trim();
    if (cleanTitle.length === 0 || cleanPrompt.length === 0) return;
    const key = cleanTitle.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    results.push({
      id: `suggested:${results.length + 1}:${key.slice(0, 32)}`,
      title: cleanTitle,
      prompt: cleanPrompt,
      modelHint: modelHint?.trim() || null,
    });
  };

  const fencedMatches = text.matchAll(/```suggested-threads\s*\n([\s\S]*?)```/gi);
  for (const match of fencedMatches) {
    try {
      const parsed: unknown = JSON.parse(match[1] ?? "");
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (typeof item !== "object" || item === null) continue;
        const record = item as Record<string, unknown>;
        if (typeof record.title === "string" && typeof record.prompt === "string") {
          pushSuggestion(
            record.title,
            record.prompt,
            typeof record.model === "string" ? record.model : null,
          );
        }
      }
    } catch {
      // Ignore malformed suggestion fences.
    }
  }

  if (results.length > 0) return results.slice(0, 8);

  const headingMatch = /(?:^|\n)#{2,4}\s+Suggested threads\s*\n([\s\S]*?)(?=\n#{1,4}\s|$)/i.exec(
    text,
  );
  if (headingMatch?.[1]) {
    for (const rawLine of headingMatch[1].split(/\r?\n/)) {
      const bullet = /^\s*(?:[-*]|\d+\.)\s+\*\*([^*]{2,90})\*\*\s*[:-]\s*(.{8,360})$/.exec(
        rawLine.trim(),
      );
      if (bullet?.[1] && bullet[2]) {
        pushSuggestion(bullet[1], bullet[2], null);
      }
    }
  }

  return results.slice(0, 8);
}
