import { deriveCoordinatorOverview } from "@t3tools/client-runtime/state/coordinator-overview";
import { deriveThreadSubagentsOverview } from "@t3tools/client-runtime/state/thread-subagents";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { LayersIcon, PanelRightIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import {
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useQuietThreadProjection,
  useQuietThreadShell,
  useReopenedRemoteTasks,
} from "~/state/entities";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { Button } from "../ui/button";

export function CoordinatorHeaderStrip(props: {
  readonly threadRef: ScopedThreadRef;
  readonly orchestratorModelLabel: string | null;
  readonly overviewOpen: boolean;
  readonly onToggleOverview: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId } = props.threadRef;
  const projection = useQuietThreadProjection(props.threadRef)?.projection ?? null;
  const currentShell = useQuietThreadShell(props.threadRef);
  const descendantShells = useDescendantSubagentShells(props.threadRef);
  const hiddenKeys = useHiddenThreadKeys();
  const reopenedRemoteTasks = useReopenedRemoteTasks(props.threadRef);

  const subagents = deriveThreadSubagentsOverview({
    currentThreadId: threadId,
    projection,
    shells: descendantShells,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
    isThreadHidden: (targetId) => hiddenKeys.has(threadKey({ environmentId, threadId: targetId })),
    childShellsComplete: true,
    resolve: m,
  });
  const overview = deriveCoordinatorOverview({
    rows: subagents.rows,
    parentThread: currentShell?.source ?? projection?.thread ?? null,
  });

  const hasAttention = overview.counts.waiting_on_you > 0;

  return (
    <div
      data-coordinator-header-strip=""
      className="flex shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-muted/20 px-4 py-1.5 text-xs"
    >
      <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <LayersIcon aria-hidden className="size-3.5 shrink-0 text-foreground/75" />
        {props.orchestratorModelLabel ? (
          <span className="min-w-0 truncate">
            <span className="font-medium text-foreground">
              <T>Orchestrator</T>
            </span>
            <span aria-hidden className="mx-1.5 text-muted-foreground/50">
              ·
            </span>
            <span>{props.orchestratorModelLabel}</span>
          </span>
        ) : (
          <span className="shrink-0 font-medium text-foreground">
            <T>Project coordinator</T>
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {overview.totalCount === 0 ? (
          <span className="hidden text-muted-foreground md:inline">
            <T>Routes all work via Model Router subagents</T>
          </span>
        ) : (
          <button
            type="button"
            onClick={props.onToggleOverview}
            className="flex cursor-pointer items-center gap-2.5 text-2xs tabular-nums text-muted-foreground transition-colors hover:text-foreground"
          >
            {overview.counts.waiting_on_you > 0 ? (
              <span className="inline-flex items-center gap-1 font-medium text-warning-foreground">
                <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                <T>
                  <Var>{overview.counts.waiting_on_you}</Var> waiting on you
                </T>
              </span>
            ) : null}
            {overview.counts.working > 0 ? (
              <span className="inline-flex items-center gap-1 text-info">
                <span aria-hidden className="size-1.5 rounded-full bg-info" />
                <T>
                  <Var>{overview.counts.working}</Var> working
                </T>
              </span>
            ) : null}
            {overview.counts.ready_for_review > 0 ? (
              <span className="inline-flex items-center gap-1 text-success-foreground">
                <span aria-hidden className="size-1.5 rounded-full bg-success" />
                <T>
                  <Var>{overview.counts.ready_for_review}</Var> ready for review
                </T>
              </span>
            ) : null}
            {overview.counts.waiting_on_you === 0 &&
            overview.counts.working === 0 &&
            overview.counts.ready_for_review === 0 ? (
              <span>
                {gt`${plural(
                  { count: overview.totalCount },
                  {
                    one: part`${{ count: overview.totalCount }} worker thread`,
                    other: part`${{ count: overview.totalCount }} worker threads`,
                  },
                )}`}
              </span>
            ) : null}
          </button>
        )}

        <Button
          type="button"
          size="xs"
          variant={props.overviewOpen ? "secondary" : "ghost"}
          onClick={props.onToggleOverview}
          aria-pressed={props.overviewOpen}
          aria-label={
            props.overviewOpen ? gt`Hide coordinator overview` : gt`Show coordinator overview`
          }
        >
          <span className="relative inline-flex items-center">
            <PanelRightIcon aria-hidden className="size-3.5" />
            {hasAttention && !props.overviewOpen ? (
              <span
                aria-hidden
                className={cn("absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-warning")}
              />
            ) : null}
          </span>
          <T>Overview</T>
        </Button>
      </div>
    </div>
  );
}
