import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { msg, type Msg } from "gt-i18n";
import { subagentRequest } from "./threads.ts";
import type { ThreadSubagentOverviewRow } from "./threadSubagents.ts";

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

/** Structured copy of the Model Router playbook used by Coordinator mode. */
export const MODEL_ROUTER_PLAYBOOK: ReadonlyArray<ModelRouterPlaybookProvider> = [
  {
    driver: "claudeAgent",
    label: msg("Claude"),
    effortOption: "effort",
    ladder: "Haiku 5.5 -> Sonnet 5.6 -> Opus 5.6 -> Fable 5.2",
    note: msg("Default provider. Never plan above high; step up a model at lower effort instead."),
    entries: [
      {
        modelId: "claude-haiku-5-5",
        displayName: "Haiku 5.5",
        startEffort: "medium",
        escalateTo: "Sonnet 5.6",
        summary: msg("File search, reading logs, summarizing, classification (read-only scouts)"),
        tier: "light",
      },
      {
        modelId: "claude-sonnet-5-6",
        displayName: "Sonnet 5.6",
        startEffort: "medium",
        escalateTo: "high",
        summary: msg("Well-scoped fixes, feature iteration, spec-driven coding, review, docs"),
        tier: "scoped",
      },
      {
        modelId: "claude-opus-5-6",
        displayName: "Opus 5.6",
        startEffort: "medium",
        escalateTo: "high",
        summary: msg("General engineering, debugging, multi-PR work, migrations, vision loops"),
        tier: "daily",
      },
      {
        modelId: "claude-fable-5-2",
        displayName: "Fable 5.2",
        startEffort: "medium",
        escalateTo: "high",
        summary: msg("Major refactors, architecture planning, deep research, long unattended runs"),
        tier: "hardest",
      },
    ],
  },
  {
    driver: "codex",
    label: msg("OpenAI"),
    effortOption: "reasoningEffort",
    ladder: "GPT-6 Luna -> GPT-6.1 Terra -> GPT-6.2 Sol -> GPT-6.3 Astra",
    note: msg(
      'Always pass serviceTier: "default" unless speed is requested. Great for second-opinion reviews and UI mockups.',
    ),
    entries: [
      {
        modelId: "gpt-6-luna",
        displayName: "GPT-6 Luna",
        startEffort: "low / high",
        escalateTo: "xhigh",
        summary: msg("Small clear edits, high-volume extraction, constrained follow-up triage"),
        tier: "light",
      },
      {
        modelId: "gpt-6.1-terra",
        displayName: "GPT-6.1 Terra",
        startEffort: "medium",
        escalateTo: "GPT-6.2 Sol",
        summary: msg("Visual charts, writing, computer use, verifiable focused fixes"),
        tier: "scoped",
      },
      {
        modelId: "gpt-6.2-sol",
        displayName: "GPT-6.2 Sol",
        startEffort: "medium",
        escalateTo: "xhigh",
        summary: msg("Everyday coding, bug fixes, features, multistep test-and-revise work"),
        tier: "daily",
      },
      {
        modelId: "gpt-6.3-astra",
        displayName: "GPT-6.3 Astra",
        startEffort: "medium",
        escalateTo: "xhigh",
        summary: msg("Cross-service debugging, UI from mockup, complex conflicting evidence"),
        tier: "hardest",
      },
    ],
  },
  {
    driver: "antigravity",
    label: msg("Gemini"),
    effortOption: "thought_level",
    ladder: "Helium -> 4 Neon -> 4 Carbon",
    note: msg("Best for video/audio inputs and high-volume parallel subagents or test verifiers."),
    entries: [
      {
        modelId: "gemini-helium",
        displayName: "Gemini Helium",
        startEffort: "high",
        escalateTo: "4 Neon",
        summary: msg(
          "Parallel subagents, test runs, boilerplate, high-volume coding & computer use",
        ),
        tier: "scoped",
      },
      {
        modelId: "gemini-4-neon",
        displayName: "Gemini 4 Neon",
        startEffort: "high",
        escalateTo: "xhigh",
        summary: msg("Complex software engineering, planning and verifying for Helium workers"),
        tier: "daily",
      },
      {
        modelId: "gemini-4-carbon",
        displayName: "Gemini 4 Carbon",
        startEffort: "medium",
        escalateTo: "high",
        summary: msg("Hard architecture, race-condition root cause, security verification"),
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

/** Classifies a delegated worker thread into its Claude Projects (Beta) triage bucket. */
export function classifyCoordinatorWorkerBucket(input: {
  readonly row: ThreadSubagentOverviewRow;
  readonly parentThread: Pick<OrchestrationV2ThreadShell, "branch" | "worktreePath"> | null;
}): {
  readonly bucket: CoordinatorThreadBucket;
  readonly attentionKind: "approval" | "user_input" | null;
  readonly primaryPullRequest: ThreadPullRequestLink | null;
} {
  const { row, parentThread } = input;
  const { childShell, status, active, rawSubagent } = row;
  const rawAttentionKind = childShell === null ? null : subagentRequest(childShell);
  const hasPendingCoordinatorQuestion =
    childShell !== null &&
    childShell.archivedAt === null &&
    childShell.settledOverride !== "settled" &&
    childShell.pendingRuntimeRequest?.kind === "user_input";
  const attentionKind = rawAttentionKind ?? (hasPendingCoordinatorQuestion ? "user_input" : null);
  const prs = visiblePullRequestsOf(childShell);
  const landingPr = prs.find(isPullRequestLanding) ?? null;
  const openPr = landingPr ?? prs.find(isPullRequestOpen) ?? null;
  const primaryPullRequest = openPr ?? prs[0] ?? null;

  if (attentionKind !== null) {
    return { bucket: "waiting_on_you", attentionKind, primaryPullRequest };
  }
  if (active) {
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
  if (childShell?.settledOverride === "settled") {
    return { bucket: "resolved", attentionKind: null, primaryPullRequest };
  }
  const hasDistinctBranchOrWorktree =
    childShell !== null &&
    ((childShell.branch !== null && childShell.branch !== parentThread?.branch) ||
      (childShell.worktreePath !== null && childShell.worktreePath !== parentThread?.worktreePath));
  if ((status === "completed" || status === "idle") && hasDistinctBranchOrWorktree) {
    return { bucket: "ready_for_review", attentionKind: null, primaryPullRequest };
  }
  return { bucket: "resolved", attentionKind: null, primaryPullRequest };
}

/** Builds the bucketed Overview model and aggregated PR list for a Coordinator thread. */
export function deriveCoordinatorOverview(input: {
  readonly rows: ReadonlyArray<ThreadSubagentOverviewRow>;
  readonly parentThread: Pick<
    OrchestrationV2ThreadShell,
    "id" | "title" | "branch" | "worktreePath" | "pullRequests"
  > | null;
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

  // Only top-level delegated rows appear in triage buckets; nested rows remain visible in tree order.
  for (const row of input.rows) {
    const classification = classifyCoordinatorWorkerBucket({
      row,
      parentThread: input.parentThread,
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
