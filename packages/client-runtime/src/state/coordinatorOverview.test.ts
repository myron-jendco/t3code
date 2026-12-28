import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { assert, describe, it } from "@effect/vitest";

import {
  classifyCoordinatorWorkerBucket,
  deriveCoordinatorInboxDigest,
  deriveCoordinatorOverview,
  extractModelSelectionEffort,
  filterCoordinatorOverviewRows,
  resolveCoordinatorWorkerPool,
} from "./coordinatorOverview.ts";
import type { ThreadSubagentOverviewRow } from "./threadSubagents.ts";

function makeChildShell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    id: ThreadId.make(id),
    projectId: ProjectId.make("proj-1"),
    title: `Worker ${id}`,
    branch: null,
    worktreePath: null,
    archivedAt: null,
    settledAt: null,
    activeRunId: null,
    creationSource: "mcp",
    lineage: {
      relationshipToParent: "subagent",
      parentThreadId: ThreadId.make("parent"),
    },
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    pullRequests: [],
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-5-6",
      options: [{ id: "effort", value: "medium" }],
    },
    ...overrides,
  } as unknown as OrchestrationV2ThreadShell;
}

function makeRow(
  id: string,
  overrides: Partial<ThreadSubagentOverviewRow> = {},
): ThreadSubagentOverviewRow {
  return {
    key: id,
    depth: 0,
    parentThreadId: ThreadId.make("parent"),
    childThreadId: ThreadId.make(id),
    subagent: null,
    rawSubagent: null,
    childShell: makeChildShell(id),
    workflowGroup: null,
    stopTarget: null,
    status: "completed",
    active: false,
    subtreeActive: false,
    childCount: 0,
    startedAt: null,
    completedAt: null,
    updatedAt: null,
    sortTimeMs: 0,
    ...overrides,
  };
}

function makePrLink(
  number: number,
  state: "open" | "merged" | "closed",
  reviewDecision: "approved" | "changes-requested" | "review-required" | null = null,
): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "acme/app",
    number,
    url: `https://github.com/acme/app/pull/${number}`,
    source: "agent",
    snapshot: {
      state,
      title: `PR #${number}`,
      headBranch: `feat/${number}`,
      baseBranch: "main",
      isDraft: false,
      updatedAt: null,
      syncedAt: "2026-12-27T00:00:00.000Z",
      reviewDecision,
    },
  } as unknown as ThreadPullRequestLink;
}

describe("coordinatorOverview", () => {
  it("extracts effort/thinking options across Claude, OpenAI, and Gemini", () => {
    assert.equal(
      extractModelSelectionEffort({ options: [{ id: "effort", value: "medium" }] }),
      "medium",
    );
    assert.equal(
      extractModelSelectionEffort({ options: [{ id: "reasoningEffort", value: "xhigh" }] }),
      "xhigh",
    );
    assert.equal(
      extractModelSelectionEffort({ options: [{ id: "thought_level", value: "high" }] }),
      "high",
    );
    assert.equal(extractModelSelectionEffort({ options: [] }), null);
  });

  it("classifies worker threads into Claude Projects triage buckets", () => {
    const parent = { branch: "main", worktreePath: null };

    const waiting = makeRow("w1", {
      active: true,
      status: "running",
      childShell: makeChildShell("w1", {
        status: "running",
        activeRunId: "run-1" as never,
        pendingRuntimeRequest: { kind: "approval" } as never,
      }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: waiting, parentThread: parent }).bucket,
      "waiting_on_you",
    );

    const working = makeRow("w2", { active: true, status: "running" });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: working, parentThread: parent }).bucket,
      "working",
    );

    const readyPr = makeRow("w3", {
      status: "idle",
      // Even after settlement sweeps, an open unapproved PR stays ready_for_review until merged/archived.
      childShell: makeChildShell("w3", {
        settledAt: "2026-12-27T00:05:00.000Z" as never,
        settledOverride: "settled",
        pullRequests: [makePrLink(42, "open", null)],
      }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: readyPr, parentThread: parent }).bucket,
      "ready_for_review",
    );

    const archivedPr = makeRow("w3b", {
      status: "completed",
      childShell: makeChildShell("w3b", {
        archivedAt: "2026-12-27T00:06:00.000Z" as never,
        pullRequests: [makePrLink(44, "open", null)],
      }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: archivedPr, parentThread: parent }).bucket,
      "resolved",
    );

    const landingPr = makeRow("w4", {
      status: "completed",
      childShell: makeChildShell("w4", { pullRequests: [makePrLink(43, "open", "approved")] }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: landingPr, parentThread: parent }).bucket,
      "landing",
    );

    const readyBranch = makeRow("w5", {
      status: "completed",
      childShell: makeChildShell("w5", { branch: "feat/checkout-refactor" }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: readyBranch, parentThread: parent }).bucket,
      "ready_for_review",
    );

    const resolvedScout = makeRow("w6", {
      status: "completed",
      childShell: makeChildShell("w6", { branch: "main" }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: resolvedScout, parentThread: parent }).bucket,
      "resolved",
    );
  });

  it("aggregates worker buckets and deduplicates pull requests across coordinator and workers", () => {
    const overview = deriveCoordinatorOverview({
      parentThread: {
        id: ThreadId.make("coord-1"),
        title: "Checkout migration",
        branch: "main",
        worktreePath: null,
        pullRequests: [makePrLink(10, "open")],
      },
      rows: [
        makeRow("w1", { active: true, status: "running" }),
        makeRow("w2", {
          status: "completed",
          childShell: makeChildShell("w2", {
            pullRequests: [makePrLink(10, "open"), makePrLink(11, "open", "approved")],
            modelSelection: {
              instanceId: ProviderInstanceId.make("codex"),
              model: "gpt-6.3-astra",
              options: [{ id: "reasoningEffort", value: "medium" }],
            },
          }),
        }),
      ],
    });

    assert.equal(overview.totalCount, 2);
    assert.equal(overview.counts.working, 1);
    assert.equal(overview.counts.landing, 1);
    assert.equal(overview.pullRequests.length, 2);
    assert.equal(overview.byBucket.landing[0]?.effortLabel, "medium");
  });

  it("maps live server providers into the Model Router worker pool", () => {
    const pool = resolveCoordinatorWorkerPool([
      {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        status: "ready",
        models: [{ slug: "claude-sonnet-5-6" } as never, { slug: "claude-opus-5-6" } as never],
      },
      {
        instanceId: ProviderInstanceId.make("codex"),
        driver: ProviderDriverKind.make("codex"),
        enabled: true,
        status: "disabled",
        models: [],
      },
    ]);

    assert.equal(pool.find((p) => p.driver === "claudeAgent")?.ready, true);
    assert.equal(pool.find((p) => p.driver === "claudeAgent")?.availableModelCount, 2);
    assert.equal(pool.find((p) => p.driver === "codex")?.ready, false);
    assert.equal(pool.find((p) => p.driver === "antigravity")?.ready, false);
  });

  it("separates pinned threads, counts merged PRs, filters by query, and derives inbox digest", () => {
    const overview = deriveCoordinatorOverview({
      parentThread: {
        id: ThreadId.make("coord-2"),
        title: "Repo Reviews",
        branch: "main",
        worktreePath: null,
        pullRequests: [],
      },
      rows: [
        makeRow("p1", {
          status: "completed",
          childShell: makeChildShell("p1", {
            title: "Speed up the Jendco storefront",
            pinnedAt: "2026-12-27T00:00:00.000Z" as never,
            pullRequests: [makePrLink(91, "merged"), makePrLink(92, "merged")],
          }),
        }),
        makeRow("r1", {
          active: true,
          status: "running",
          childShell: makeChildShell("r1", {
            title: "Improve organic and AI search",
            pullRequests: [makePrLink(93, "open")],
          }),
        }),
      ],
    });

    assert.equal(overview.pinnedRows.length, 1);
    assert.equal(overview.pinnedRows[0]?.mergedPullRequestCount, 2);
    assert.equal(overview.unpinnedByBucket.resolved.length, 0);
    assert.equal(overview.unpinnedByBucket.working.length, 1);

    const filteredByPr = filterCoordinatorOverviewRows(overview.rows, "#93", "pull_requests");
    assert.equal(filteredByPr.length, 1);
    assert.equal(filteredByPr[0]?.row.childShell?.title, "Improve organic and AI search");

    const digest = deriveCoordinatorInboxDigest(overview);
    assert.equal(digest.stillWorking.length, 1);
    assert.equal(digest.done.length, 1);
    assert.equal(digest.needsYou.length, 0);
    assert.equal(digest.allClear, false);
  });

  it("classifies unresolved message-mode worker questions in waiting_on_you until settled", () => {
    const activeQuestion = classifyCoordinatorWorkerBucket({
      parentThread: { branch: "main", worktreePath: null },
      row: makeRow("msg-q", {
        status: "completed",
        childShell: makeChildShell("msg-q", {
          status: "completed",
          activityRunStatus: null,
          pendingRuntimeRequest: {
            id: "req-msg-q" as never,
            kind: "user_input",
            createdAt: "2026-12-27T00:00:00.000Z" as never,
            blocking: false,
          },
        }),
      }),
    });
    assert.equal(activeQuestion.bucket, "waiting_on_you");
    assert.equal(activeQuestion.attentionKind, "user_input");

    const settledQuestion = classifyCoordinatorWorkerBucket({
      parentThread: { branch: "main", worktreePath: null },
      row: makeRow("msg-q-settled", {
        status: "completed",
        childShell: makeChildShell("msg-q-settled", {
          status: "completed",
          activityRunStatus: null,
          settledOverride: "settled",
          pendingRuntimeRequest: {
            id: "req-msg-q-settled" as never,
            kind: "user_input",
            createdAt: "2026-12-27T00:00:00.000Z" as never,
            blocking: false,
          },
        }),
      }),
    });
    assert.equal(settledQuestion.bucket, "resolved");
    assert.equal(settledQuestion.attentionKind, null);
  });
});
