import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  assistantTextAwaitsUserDecision,
  parseCoordinatorSuggestedThreads,
  type CoordinatorSuggestedThread,
} from "@t3tools/client-runtime/state/coordinator-overview";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import type { EnvironmentId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { formatModelSlugName } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  CornerDownRightIcon,
  ListPlusIcon,
  PlayIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import {
  readResponseSubagents,
  readThreadTurnItems,
  useQuietThreadShell,
  useVisibleThreadShells,
} from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";

import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

interface DispatchCue {
  readonly threadId: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly title: string;
}

/**
 * Rich Claude Desktop Projects-style footnotes below Coordinator assistant responses:
 * - Indented curved `↳` clickable worker thread cues with live status, model, and PR pills
 * - 1-click "Suggested threads" cards (`Start thread` / `Start all`) when proposed by Coordinator
 */
export function CoordinatorAssistantFootnotes(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly sourceItemId: TurnItemId | undefined;
  readonly runId: RunId | null | undefined;
  readonly text: string;
  readonly streaming: boolean;
  readonly onSendMessage: ((text: string) => Promise<void>) | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const coordinatorShell = useQuietThreadShell(props.threadRef);
  const visibleShells = useVisibleThreadShells();
  const [launchedIds, setLaunchedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [launching, setLaunching] = useState(false);

  if (props.threadRef === null || coordinatorShell?.interactionMode !== "coordinator") {
    return null;
  }

  const panelRef = props.threadRef;
  const cuesByKey = new Map<string, DispatchCue>();

  if (props.sourceItemId !== undefined) {
    for (const reported of readResponseSubagents(panelRef, props.sourceItemId)) {
      const envId = reported.environmentId ?? panelRef.environmentId;
      const key = `${envId}:${reported.threadId}`;
      if (!cuesByKey.has(key)) {
        cuesByKey.set(key, {
          threadId: reported.threadId,
          environmentId: envId,
          title: reported.title,
        });
      }
    }
  }

  if (props.runId) {
    for (const projected of readThreadTurnItems(panelRef)) {
      const item = projected.item;
      if (item.runId !== props.runId || item.type !== "subagent" || item.childThreadId === null) {
        continue;
      }
      const key = `${panelRef.environmentId}:${item.childThreadId}`;
      if (!cuesByKey.has(key)) {
        cuesByKey.set(key, {
          threadId: item.childThreadId,
          environmentId: panelRef.environmentId,
          title: item.title ?? gt`Worker thread`,
        });
      }
    }
  }

  const cues = [...cuesByKey.values()];
  const suggestedThreads = props.streaming ? [] : parseCoordinatorSuggestedThreads(props.text);

  if (cues.length === 0 && suggestedThreads.length === 0) {
    return null;
  }

  const shellByKey = new Map(
    visibleShells.map((shell) => [`${shell.environmentId}:${shell.id}`, shell] as const),
  );

  const openWorker = (cue: DispatchCue) => {
    openSideThread({
      threadRef: scopeThreadRef(cue.environmentId, cue.threadId),
      panelRef,
      intent: "primary",
      navigate: (ref) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(ref),
        }),
    });
  };

  const launchSuggestions = async (items: ReadonlyArray<CoordinatorSuggestedThread>) => {
    if (!props.onSendMessage || launching || items.length === 0) return;
    setLaunching(true);
    const prompt =
      items.length === 1
        ? `Start a workstream thread for "${items[0]!.title}": ${items[0]!.prompt}`
        : `Start separate workstream threads for each of these:\n${items
            .map((item, idx) => `${idx + 1}. **${item.title}**: ${item.prompt}`)
            .join("\n")}`;
    let succeeded = false;
    try {
      await props.onSendMessage(prompt);
      succeeded = true;
    } catch {
      // Errors are surfaced by the composer/session mutation pipeline.
    }
    if (succeeded) {
      setLaunchedIds((prev) => new Set([...prev, ...items.map((item) => item.id)]));
    }
    setLaunching(false);
  };

  return (
    <div data-coordinator-assistant-footnotes="" className="mt-2 flex flex-col gap-2">
      {cues.length > 0 ? (
        <div className="flex flex-col gap-1 pl-1">
          {cues.map((cue) => {
            const shell = shellByKey.get(`${cue.environmentId}:${cue.threadId}`);
            const rawStatus = shell?.source.activityRunStatus ?? shell?.source.status ?? null;
            const isWorking =
              shell !== undefined &&
              (rawStatus === "running" ||
                rawStatus === "starting" ||
                rawStatus === "preparing" ||
                rawStatus === "queued" ||
                (shell.source.runningSubagentCount ?? 0) > 0);
            const needsInput =
              shell !== undefined &&
              (shell.source.pendingRuntimeRequest !== null ||
                (shell.source.latestVisibleMessage?.role === "assistant" &&
                  assistantTextAwaitsUserDecision(shell.source.latestVisibleMessage.text)));
            const isFailed = rawStatus === "failed";
            const modelSlug = shell?.source.modelSelection?.model ?? null;
            const primaryPr = (shell?.source.pullRequests ?? []).find(
              (pr) => pr.source !== "stack-dismissed",
            );
            const displayTitle = formatSubagentDisplayTitle(shell?.title || cue.title);

            return (
              <button
                key={`${cue.environmentId}:${cue.threadId}`}
                type="button"
                data-coordinator-thread-cue={cue.threadId}
                onClick={() => openWorker(cue)}
                className="group/cue flex w-fit max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-xs transition-colors hover:bg-accent/65 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <CornerDownRightIcon
                  aria-hidden
                  className="size-3 shrink-0 text-muted-foreground/65"
                />
                <span className="min-w-0 truncate font-medium text-foreground/90 group-hover/cue:text-primary">
                  {displayTitle}
                </span>
                {modelSlug ? (
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {formatModelSlugName(modelSlug)}
                  </span>
                ) : null}
                {primaryPr ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted/70 px-1 py-px font-mono text-3xs text-foreground/80">
                    <PullRequestGlyph.pullRequest className="size-2.5 text-muted-foreground" />
                    {`#${primaryPr.number}`}
                  </span>
                ) : null}
                {needsInput ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 text-2xs font-medium text-warning-foreground">
                    <TriangleAlertIcon aria-hidden className="size-3 text-warning" />
                    <T>Needs you</T>
                  </span>
                ) : isWorking ? (
                  <Spinner size="xs" aria-label={gt`Working`} className="shrink-0" />
                ) : isFailed ? (
                  <span className="shrink-0 text-2xs text-destructive">
                    <T>Failed</T>
                  </span>
                ) : (
                  <CheckIcon aria-hidden className="size-3 shrink-0 text-success" />
                )}
              </button>
            );
          })}
        </div>
      ) : null}

      {suggestedThreads.length > 0 && props.onSendMessage ? (
        <div
          data-coordinator-suggested-threads=""
          className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/20 p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-xs text-foreground">
              <ListPlusIcon aria-hidden className="size-3.5 text-primary" />
              <T>Suggested threads</T>
            </span>
            {suggestedThreads.length > 1 ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={launching}
                onClick={() => void launchSuggestions(suggestedThreads)}
              >
                <PlayIcon aria-hidden className="size-3" />
                <T>Start all</T>
              </Button>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            {suggestedThreads.map((item) => {
              const started = launchedIds.has(item.id);
              return (
                <div
                  key={item.id}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-md border border-border/60 bg-card/80 px-2.5 py-1.5",
                    started && "opacity-65",
                  )}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-medium text-foreground text-xs">
                      {item.title}
                    </span>
                    <span className="line-clamp-1 text-2xs text-muted-foreground">
                      {item.prompt}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant={started ? "ghost" : "secondary"}
                    disabled={launching || started}
                    onClick={() => void launchSuggestions([item])}
                  >
                    {started ? (
                      <>
                        <CheckIcon aria-hidden className="size-3 text-success" />
                        <T>Started</T>
                      </>
                    ) : (
                      <>
                        <PlayIcon aria-hidden className="size-3" />
                        <T>Start</T>
                      </>
                    )}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
