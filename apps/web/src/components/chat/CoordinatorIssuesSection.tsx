import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { IssueListEntry } from "@t3tools/contracts/issue";
import { T, useGT, Var } from "gt-react";
import { PlayIcon } from "lucide-react";
import { useState } from "react";

import { useRightPanelStore } from "~/rightPanelStore";
import { useQuietThreadShell } from "~/state/entities";
import { useIssueList } from "~/state/issues";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { newMessageId } from "~/lib/utils";

import { IssueGlyph } from "../issue/issuePresentation";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

/**
 * Project-scoped open Issues section inside the Coordinator PRs & Issues tab, wired to T3's
 * IssueService (`useIssueList`) with 1-click "Send to Coordinator" dispatch.
 */
export function CoordinatorIssuesSection(props: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props.threadRef;
  const coordinatorShell = useQuietThreadShell(props.threadRef);
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [dispatchingKey, setDispatchingKey] = useState<string | null>(null);

  const targets =
    props.projectId !== null
      ? [
          {
            environmentId,
            input: {
              state: "open" as const,
              projectId: props.projectId,
              limit: 20,
            },
          },
        ]
      : [];

  const issueList = useIssueList(targets);
  const entries = issueList.answers.flatMap(([, answer]) => answer.entries);

  const dispatchIssue = async (entry: IssueListEntry) => {
    if (!props.canOperate || dispatchingKey !== null || !coordinatorShell) return;
    const entryKey = `${entry.tracker}:${entry.host}:${entry.scope}:${entry.key}`;
    setDispatchingKey(entryKey);
    const prompt = `Triage and tackle issue ${entry.displayKey} ("${entry.title}", ${entry.url}). Route via Model Router v2 into a dedicated workstream thread and report back with plan, implementation/PR, or questions.`;
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: prompt,
          attachments: [],
        },
        modelSelection: coordinatorShell.modelSelection,
        runtimeMode: coordinatorShell.runtimeMode,
        interactionMode: "coordinator",
        createdAt: new Date().toISOString(),
      },
    });
    setDispatchingKey(null);
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: gt`Dispatched issue to Coordinator`,
        description: `${entry.displayKey}: ${entry.title}`,
      });
    } else {
      toastManager.add({
        type: "error",
        title: gt`Could not dispatch issue`,
      });
    }
  };

  if (props.projectId === null) return null;
  if (!issueList.isPending && entries.length === 0) return null;

  return (
    <section
      data-coordinator-issues-section=""
      className="flex flex-col gap-1 border-t border-border/60 p-2"
    >
      <div className="flex items-center justify-between gap-2 px-1 py-0.5">
        <span className="flex items-center gap-1.5 font-medium text-2xs text-muted-foreground">
          <IssueGlyph.issue className="size-3 shrink-0" />
          <T>Open issues</T>
          {entries.length > 0 ? (
            <span className="tabular-nums text-muted-foreground/75">{entries.length}</span>
          ) : null}
        </span>
        <button
          type="button"
          aria-label={gt`Refresh issues`}
          disabled={issueList.isPending}
          onClick={() => issueList.refresh()}
          className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          <RefreshIcon className="size-3" refreshing={issueList.isPending} />
        </button>
      </div>

      <div role="list" aria-label={gt`Project open issues`} className="flex flex-col gap-0.5">
        {entries.map((entry) => {
          const entryKey = `${entry.tracker}:${entry.host}:${entry.scope}:${entry.key}`;
          const busy = dispatchingKey === entryKey;
          return (
            <div
              key={entryKey}
              role="listitem"
              className="group/issue-row flex w-full items-start gap-1 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent/55"
            >
              <button
                type="button"
                onClick={() => {
                  useRightPanelStore.getState().openIssue(props.threadRef, {
                    projectId: entry.projectId,
                    tracker: entry.tracker,
                    host: entry.host,
                    scope: entry.scope,
                    key: entry.key,
                    url: entry.url,
                  });
                }}
                className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                    {entry.displayKey}
                  </span>
                  <span
                    className="min-w-0 flex-1 truncate font-medium text-foreground text-xs"
                    dir={textDirection(entry.title)}
                  >
                    {entry.title}
                  </span>
                </div>
                {entry.labels.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1 text-3xs text-muted-foreground">
                    {entry.labels.slice(0, 3).map((label) => (
                      <span
                        key={label.name}
                        className="rounded bg-muted/70 px-1 py-px text-muted-foreground"
                      >
                        {label.name}
                      </span>
                    ))}
                  </div>
                ) : null}
              </button>
              {props.canOperate ? (
                <SharedTooltipTrigger
                  label={gt`Dispatch ${{ key: entry.displayKey }} to Coordinator`}
                  render={
                    <Button
                      type="button"
                      size="icon-micro"
                      variant="ghost-muted"
                      className="mt-0.5 shrink-0"
                      disabled={dispatchingKey !== null}
                      aria-label={gt`Dispatch ${{ key: entry.displayKey }} to Coordinator`}
                      onClick={() => void dispatchIssue(entry)}
                    >
                      <PlayIcon aria-hidden className={busy ? "size-3 animate-pulse" : "size-3"} />
                    </Button>
                  }
                />
              ) : null}
            </div>
          );
        })}
      </div>
      {issueList.error ? (
        <p className="px-1 text-2xs text-destructive">
          <T>
            Could not load issues: <Var>{issueList.error}</Var>
          </T>
        </p>
      ) : null}
    </section>
  );
}
