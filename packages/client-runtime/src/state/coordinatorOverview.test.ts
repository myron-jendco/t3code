import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import {
  assistantTextAwaitsUserDecision,
  classifyCoordinatorWorkerBucket,
  classifyProjectContextEntries,
  deriveCoordinatorArtifacts,
  deriveCoordinatorInboxDigest,
  deriveCoordinatorOverview,
  deriveCoordinatorProjectDirectory,
  extractAssistantDecisionExcerpt,
  extractModelSelectionEffort,
  filterAndSortCoordinatorProjects,
  filterCoordinatorOverviewRows,
  mergeCoordinatorProjectThreads,
  parseCoordinatorSuggestedThreads,
  resolveCoordinatorWorkerPool,
  shouldNotifyCoordinatorThread,
} from "./coordinatorOverview.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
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
      childShell: makeChildShell("w6", {
        branch: "main",
        settledOverride: "settled",
        settledAt: DateTime.makeUnsafe("2026-12-29T00:16:00.000Z"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-12-29T00:15:00.000Z"),
      }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: resolvedScout, parentThread: parent }).bucket,
      "resolved",
    );

    const unreadReport = makeRow("w7", {
      status: "completed",
      childShell: makeChildShell("w7", {
        branch: "main",
        lastVisitedAt: DateTime.makeUnsafe("2026-12-29T00:10:00.000Z"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-12-29T00:15:00.000Z"),
      }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: unreadReport, parentThread: parent }).bucket,
      "ready_for_review",
    );

    const completedAfterEarlierSettle = makeRow("w8", {
      status: "completed",
      childShell: makeChildShell("w8", {
        branch: "main",
        settledOverride: "settled",
        settledAt: DateTime.makeUnsafe("2026-12-29T00:24:00.000Z"),
        lastVisitedAt: DateTime.makeUnsafe("2026-12-29T00:24:00.000Z"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-12-29T00:34:00.000Z"),
      }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: completedAfterEarlierSettle, parentThread: parent })
        .bucket,
      "ready_for_review",
    );

    // Visiting a completed worker and pressing Back must keep it in ready_for_review until explicitly resolved.
    const visitedUnsettledWorker = makeRow("w9", {
      status: "completed",
      childShell: makeChildShell("w9", {
        branch: "main",
        settledOverride: null,
        lastVisitedAt: DateTime.makeUnsafe("2026-12-29T00:35:00.000Z"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-12-29T00:34:00.000Z"),
      }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({ row: visitedUnsettledWorker, parentThread: parent }).bucket,
      "ready_for_review",
    );

    const visitedUnsettledProjectThread = makeRow("mcp:uiux", {
      status: "completed",
      childShell: makeChildShell("mcp:uiux", {
        branch: "main",
        settledOverride: null,
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: ThreadId.make("mcp:uiux"),
        } as never,
        lastVisitedAt: DateTime.makeUnsafe("2026-12-29T01:19:08.338Z"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-12-29T01:19:08.290Z"),
      }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({
        row: visitedUnsettledProjectThread,
        parentThread: parent,
      }).bucket,
      "ready_for_review",
    );

    const questionText =
      '## Decision for the user\n**Which replacement should I use?**\n\nReply "use Neon directly" or "repair the tool".';
    assert.equal(assistantTextAwaitsUserDecision(questionText), true);
    assert.equal(
      assistantTextAwaitsUserDecision(
        '**Please confirm with the user:** I had asked about closing "#5 **to** #8", meaning all four, and this request says "#5 **and** #8".',
      ),
      true,
    );
    assert.equal(
      assistantTextAwaitsUserDecision(
        "Finished audit. PR #12 is open.\n```ts\nconst x = a ? b : c;\n```",
      ),
      false,
    );
    const awaitingQuestion = classifyCoordinatorWorkerBucket({
      row: visitedUnsettledProjectThread,
      parentThread: parent,
      latestAssistantText: questionText,
    });
    assert.equal(awaitingQuestion.bucket, "waiting_on_you");
    assert.equal(awaitingQuestion.attentionKind, "user_input");

    const settledQuestionThread = makeRow("mcp:uiux-resolved", {
      status: "completed",
      childShell: makeChildShell("mcp:uiux-resolved", {
        branch: "main",
        settledOverride: "settled",
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: ThreadId.make("mcp:uiux-resolved"),
        } as never,
        lastVisitedAt: DateTime.makeUnsafe("2026-12-29T01:25:00.000Z"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-12-29T01:19:08.290Z"),
      }),
    });
    assert.equal(
      classifyCoordinatorWorkerBucket({
        row: settledQuestionThread,
        parentThread: parent,
        latestAssistantText: questionText,
      }).bucket,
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

  it("excludes nested subagent grandchildren (depth > 0) from Coordinator triage buckets while keeping their PRs", () => {
    const parentWorker = makeRow("slop-audit", {
      depth: 0,
      status: "completed",
      childCount: 2,
      childShell: makeChildShell("slop-audit", {
        branch: "main",
        lastVisitedAt: DateTime.makeUnsafe("2026-12-29T00:24:00.000Z"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-12-29T00:34:00.000Z"),
      }),
    });
    const nestedShard1 = makeRow("review-s08", {
      depth: 1,
      parentThreadId: ThreadId.make("slop-audit"),
      status: "completed",
      childShell: makeChildShell("review-s08", {
        branch: "main",
        lastVisitedAt: null,
        latestRunCompletedAt: DateTime.makeUnsafe("2026-12-29T00:30:00.000Z"),
        pullRequests: [makePrLink(99, "open")],
      }),
    });
    const nestedShard2 = makeRow("challenge-b12", {
      depth: 1,
      parentThreadId: ThreadId.make("slop-audit"),
      status: "completed",
      childShell: makeChildShell("challenge-b12", {
        branch: "main",
        lastVisitedAt: null,
        latestRunCompletedAt: DateTime.makeUnsafe("2026-12-29T00:32:00.000Z"),
      }),
    });

    const overview = deriveCoordinatorOverview({
      parentThread: {
        id: ThreadId.make("coord-1"),
        title: "Coordinator",
        branch: "main",
        worktreePath: null,
        pullRequests: [],
      },
      rows: [parentWorker, nestedShard1, nestedShard2],
    });

    assert.equal(overview.totalCount, 1);
    assert.equal(overview.counts.ready_for_review, 1);
    assert.equal(overview.rows[0]?.row.childThreadId, ThreadId.make("slop-audit"));
    assert.equal(overview.pullRequests.length, 1);
    assert.equal(overview.pullRequests[0]?.link.number, 99);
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

  it("derives deduplicated artifacts from PRs and worker reports", () => {
    const overview = deriveCoordinatorOverview({
      parentThread: {
        id: ThreadId.make("coord-art"),
        title: "Repo Reviews",
        branch: "main",
        worktreePath: null,
        pullRequests: [],
      },
      rows: [
        makeRow("w-art", {
          status: "completed",
          subagent: {
            title: "Speed up storefront search",
            result:
              "Eliminated duplicate Algolia calls and reduced search p95 from 310 ms to 66 ms.",
          } as never,
          childShell: makeChildShell("w-art", {
            title: "Speed up storefront search",
            pullRequests: [makePrLink(92, "merged")],
          }),
        }),
      ],
    });

    const artifacts = deriveCoordinatorArtifacts({ overview, projection: null });
    assert.equal(artifacts.length, 2);
    assert.deepEqual(artifacts.map((item) => item.kind).toSorted(), ["pull_request", "report"]);
  });

  it("classifies project context entries into instruction files, folders, and files", () => {
    const classified = classifyProjectContextEntries([
      { path: "src", kind: "directory" },
      { path: "CLAUDE.md", kind: "file" },
      { path: "README.md", kind: "file" },
      { path: "package.json", kind: "file" },
      { path: "apps", kind: "directory" },
    ]);
    assert.deepEqual(
      classified.instructionFiles.map((e) => e.path),
      ["CLAUDE.md", "README.md"],
    );
    assert.deepEqual(
      classified.directories.map((e) => e.path),
      ["apps", "src"],
    );
    assert.deepEqual(
      classified.files.map((e) => e.path),
      ["package.json"],
    );
  });

  it("derives, filters, and sorts the Projects (Beta) directory cards", () => {
    const envId = EnvironmentId.make("local");
    const makeProject = (
      id: string,
      title: string,
      overrides: Partial<EnvironmentProject> = {},
    ): EnvironmentProject =>
      ({
        environmentId: envId,
        id: ProjectId.make(id),
        title,
        workspaceRoot: `/repos/${id}`,
        repositoryIdentity: null,
        defaultModelSelection: null,
        scripts: [],
        trackedFolders: [],
        pinnedAt: null,
        archivedAt: null,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
        deletedAt: null,
        ...overrides,
      }) as EnvironmentProject;

    const makeThread = (
      id: string,
      projectId: string,
      overrides: Partial<EnvironmentThreadShell> = {},
    ): EnvironmentThreadShell =>
      ({
        environmentId: envId,
        id: ThreadId.make(id),
        projectId: ProjectId.make(projectId),
        title: `Thread ${id}`,
        interactionMode: "coordinator",
        runtime: { status: "running" },
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        pendingSubagentRequest: null,
        runningSubagentCount: 2,
        pullRequests: [makePrLink(418, "open")],
        updatedAt: "2026-12-27T10:00:00.000Z",
        archivedAt: null,
        deletedAt: null,
        ...overrides,
      }) as unknown as EnvironmentThreadShell;

    const cards = deriveCoordinatorProjectDirectory({
      projects: [
        makeProject("p-alpha", "Alpha Service", {
          pinnedAt: "2026-12-25T00:00:00.000Z",
          updatedAt: "2026-12-22T00:00:00.000Z",
        }),
        makeProject("p-beta", "Repo Reviews", {
          updatedAt: "2026-12-26T00:00:00.000Z",
        }),
      ],
      threads: [
        makeThread("t-1", "p-beta", {
          hasPendingUserInput: true,
          updatedAt: "2026-12-27T12:00:00.000Z",
        }),
      ],
    });

    assert.equal(cards.length, 2);
    const byName = filterAndSortCoordinatorProjects(cards, "", "name");
    assert.equal(byName[0]?.project.title, "Alpha Service");
    const byActivity = filterAndSortCoordinatorProjects(cards, "", "activity");
    assert.equal(byActivity[0]?.project.title, "Repo Reviews");
    assert.equal(byActivity[0]?.needsYouCount, 1);
    assert.equal(byActivity[0]?.openPullRequestCount, 1);
    assert.equal(byActivity[0]?.activeCoordinatorCount, 1);
    assert.equal(byActivity[0]?.activeThreadCount, 1);

    const searchFiltered = filterAndSortCoordinatorProjects(cards, "reviews", "recent");
    assert.equal(searchFiltered.length, 1);
    assert.equal(searchFiltered[0]?.project.id, ProjectId.make("p-beta"));
  });

  it("merges top-level and launched project threads while excluding nested subagents and duplicates", () => {
    const coordId = ThreadId.make("coord-1");
    const existingWorker = makeRow("worker-1", { active: true, status: "running" });

    const launchedThread = makeChildShell("mcp:launched-1", {
      projectId: ProjectId.make("proj-1"),
      title: "10WH — Runtime performance",
      interactionMode: "default",
      status: "idle",
      activityRunStatus: null,
      runningSubagentCount: 6,
      deletedAt: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: ThreadId.make("mcp:launched-1"),
      } as never,
    });

    const nestedSubagentOfLaunched = makeChildShell("thread:subagent:nested-1", {
      projectId: ProjectId.make("proj-1"),
      interactionMode: "default",
      status: "running",
      deletedAt: null,
      lineage: {
        parentThreadId: ThreadId.make("mcp:launched-1"),
        relationshipToParent: "subagent",
        rootThreadId: ThreadId.make("mcp:launched-1"),
      } as never,
    });

    const duplicateExisting = makeChildShell("worker-1", {
      projectId: ProjectId.make("proj-1"),
      interactionMode: "default",
      status: "running",
      deletedAt: null,
      lineage: {
        parentThreadId: coordId,
        relationshipToParent: "subagent",
        rootThreadId: coordId,
      } as never,
    });

    const otherCoordinator = makeChildShell("coord-2", {
      projectId: ProjectId.make("proj-1"),
      interactionMode: "coordinator",
      status: "idle",
      deletedAt: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: ThreadId.make("coord-2"),
      } as never,
    });

    const otherProjectThread = makeChildShell("other-proj-thread", {
      projectId: ProjectId.make("proj-2"),
      interactionMode: "default",
      status: "running",
      deletedAt: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: ThreadId.make("other-proj-thread"),
      } as never,
    });

    const merged = mergeCoordinatorProjectThreads({
      existingRows: [existingWorker],
      coordinatorThreadId: coordId,
      projectId: ProjectId.make("proj-1"),
      projectShells: [
        launchedThread,
        nestedSubagentOfLaunched,
        duplicateExisting,
        otherCoordinator,
        otherProjectThread,
      ],
    });

    assert.equal(merged.length, 2);
    assert.equal(merged[0]?.childThreadId, ThreadId.make("worker-1"));
    assert.equal(merged[1]?.childThreadId, ThreadId.make("mcp:launched-1"));
    assert.equal(merged[1]?.active, true);
    assert.equal(merged[1]?.status, "running");
    assert.equal(merged[1]?.childCount, 6);

    const overview = deriveCoordinatorOverview({
      rows: merged,
      parentThread: {
        id: coordId,
        title: "Coordinator",
        branch: "main",
        worktreePath: null,
        pullRequests: [],
      },
    });
    assert.equal(overview.counts.working, 2);
    assert.equal(overview.totalCount, 2);
  });

  it("evaluates all five coordinator notification presets accurately", () => {
    assert.equal(
      shouldNotifyCoordinatorThread({
        preset: "nothing",
        isCoordinatorThread: true,
        kind: "input",
      }),
      false,
    );
    assert.equal(
      shouldNotifyCoordinatorThread({
        preset: "all",
        isCoordinatorThread: false,
        kind: "completion",
      }),
      true,
    );
    assert.equal(
      shouldNotifyCoordinatorThread({
        preset: "coordinator_only",
        isCoordinatorThread: true,
        kind: "completion",
      }),
      true,
    );
    assert.equal(
      shouldNotifyCoordinatorThread({
        preset: "coordinator_only",
        isCoordinatorThread: false,
        kind: "input",
      }),
      false,
    );
    assert.equal(
      shouldNotifyCoordinatorThread({
        preset: "needs_input",
        isCoordinatorThread: true,
        kind: "completion",
      }),
      false,
    );
    assert.equal(
      shouldNotifyCoordinatorThread({
        preset: "needs_input",
        isCoordinatorThread: false,
        kind: "input",
      }),
      true,
    );
    assert.equal(
      shouldNotifyCoordinatorThread({
        preset: "coordinator_and_threads",
        isCoordinatorThread: true,
        kind: "completion",
      }),
      true,
    );
    assert.equal(
      shouldNotifyCoordinatorThread({
        preset: "coordinator_and_threads",
        isCoordinatorThread: false,
        kind: "completion",
      }),
      false,
    );
    assert.equal(
      shouldNotifyCoordinatorThread({
        preset: "coordinator_and_threads",
        isCoordinatorThread: false,
        kind: "input",
      }),
      true,
    );
  });

  it("extracts the decision paragraph and strips code blocks from worker questions", () => {
    const excerpt = extractAssistantDecisionExcerpt(
      "Investigated the checkout query.\n\n```sql\nSELECT * FROM orders;\n```\n\nPlease confirm with the user: Should we drop legacy v1 tokens or keep dual-read for 14 days?",
    );
    assert.include(excerpt, "Please confirm with the user:");
    assert.notInclude(excerpt, "SELECT * FROM orders");
  });

  it("aggregates child-worker html_render, mcp_app, proposed_plan, and file_change artifacts", () => {
    const coordId = ThreadId.make("coord-artifacts");
    const workerId = ThreadId.make("worker-artifacts");
    const overview = deriveCoordinatorOverview({
      parentThread: {
        id: coordId,
        title: "Coordinator",
        branch: "main",
        worktreePath: null,
        pullRequests: [],
      },
      rows: [
        makeRow("worker-artifacts", {
          status: "completed",
          childShell: makeChildShell("worker-artifacts", {
            title: "Telemetry visualization",
          }),
        }),
      ],
    });

    const workerTurnItems = new Map([
      [
        workerId,
        [
          {
            type: "proposed_plan",
            planId: "plan-child-1",
            title: "Child plan",
            markdown: "# Rollout Plan\nStep 1: Ship metrics",
            updatedAt: DateTime.makeUnsafe("2026-12-28T10:00:00.000Z"),
          },
          {
            type: "file_change",
            fileName: "src/telemetry/report.ts",
            additions: 42,
            deletions: 7,
            updatedAt: DateTime.makeUnsafe("2026-12-28T10:01:00.000Z"),
          },
          {
            type: "dynamic_tool",
            toolName: "html_render",
            status: "completed",
            output: {
              htmlRender: {
                attachmentId: "att-html-1",
                title: "Latency comparison chart",
                height: 540,
              },
            },
            updatedAt: DateTime.makeUnsafe("2026-12-28T10:02:00.000Z"),
          },
          {
            type: "dynamic_tool",
            toolName: "stripe.dashboard",
            status: "completed",
            output: {
              t3McpApp: {
                attachmentId: "att-app-1",
                server: "stripe",
                tool: "dashboard",
                resourceUri: "ui://stripe/dashboard",
              },
            },
            updatedAt: DateTime.makeUnsafe("2026-12-28T10:03:00.000Z"),
          },
        ] as never,
      ],
    ]);

    const artifacts = deriveCoordinatorArtifacts({
      overview,
      projection: {
        thread: { id: coordId, title: "Coordinator" },
        turnItems: [],
      },
      workerTurnItemsByThreadId: workerTurnItems,
    });

    assert.isTrue(artifacts.some((a) => a.kind === "plan" && a.title === "Rollout Plan"));
    assert.isTrue(
      artifacts.some(
        (a) =>
          a.kind === "file" &&
          a.filePath === "src/telemetry/report.ts" &&
          a.badgeLabel === "+42 -7",
      ),
    );
    const htmlArtifact = artifacts.find((a) => a.kind === "html_render");
    assert.isDefined(htmlArtifact);
    assert.equal(htmlArtifact?.htmlRender?.attachmentId, "att-html-1");
    assert.equal(htmlArtifact?.sourceThreadId, workerId);
    const mcpArtifact = artifacts.find((a) => a.kind === "mcp_app");
    assert.isDefined(mcpArtifact);
    assert.equal(mcpArtifact?.mcpApp?.attachmentId, "att-app-1");
  });

  it("parses suggested thread cards from fenced JSON and markdown heading sections", () => {
    const fromFence = parseCoordinatorSuggestedThreads(
      'Here are follow-ups:\n```suggested-threads\n[{"title":"Audit API auth","prompt":"Review all auth middleware for token edge cases","model":"claude-opus-5-6"},{"title":"Speed up CI","prompt":"Profile slow test shards"}]\n```',
    );
    assert.equal(fromFence.length, 2);
    assert.equal(fromFence[0]?.title, "Audit API auth");
    assert.equal(fromFence[0]?.modelHint, "claude-opus-5-6");
    assert.equal(fromFence[1]?.title, "Speed up CI");

    const fromHeading = parseCoordinatorSuggestedThreads(
      "Summary done.\n\n### Suggested threads\n- **Migrate checkout hooks**: Convert legacy hooks into typed actions and add tests.\n- **Verify staging deploy**: Run smoke tests against staging.",
    );
    assert.equal(fromHeading.length, 2);
    assert.equal(fromHeading[0]?.title, "Migrate checkout hooks");
    assert.include(fromHeading[1]?.prompt ?? "", "smoke tests");
  });
});
