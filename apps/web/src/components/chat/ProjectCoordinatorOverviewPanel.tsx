import { useAtomValue } from "@effect/atom-react";
import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  COORDINATOR_THREAD_BUCKETS,
  deriveCoordinatorArtifacts,
  deriveCoordinatorOverview,
  filterCoordinatorOverviewRows,
  mergeCoordinatorProjectThreads,
  MODEL_ROUTER_PLAYBOOK,
  MODEL_ROUTER_V2_ROWS,
  resolveCoordinatorWorkerPool,
  type CoordinatorArtifactItem,
  type CoordinatorOverviewRow,
  type CoordinatorPullRequestEntry,
  type CoordinatorThreadBucket,
  type CoordinatorThreadsFilter,
} from "@t3tools/client-runtime/state/coordinator-overview";
import {
  sideThreadComposer,
  sideThreadKindOf,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  formatSubagentDisplayTitle,
  resolveSubagentMetadata,
  subagentCardDetail,
  subagentDetailPreview,
} from "@t3tools/client-runtime/state/subagent-display";
import { promptTitle } from "@t3tools/client-runtime/state/subagentRuntime";
import { deriveThreadSubagentsOverview } from "@t3tools/client-runtime/state/thread-subagents";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ServerProvider } from "@t3tools/contracts/server";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  FileCode2Icon,
  FileDiffIcon,
  FilesIcon,
  FileTextIcon,
  GitBranchIcon,
  LayersIcon,
  ListChecksIcon,
  PinIcon,
  PinOffIcon,
  RotateCcwIcon,
  RouteIcon,
  SearchIcon,
  SquareIcon,
  TerminalSquareIcon,
  XIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { RelativeTime } from "~/components/RelativeTime";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  readThreadShell,
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useProjectLatestAssistantText,
  useProjects,
  useQuietThreadProjection,
  useQuietThreadShell,
  useReopenedRemoteTasks,
  useServerConfigs,
  useVisibleThreadShells,
} from "~/state/entities";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment, threadFamilies } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";

import { ThreadHoverCardPopup } from "../ThreadHoverCard";
import { useOpenThreadFamily } from "../ThreadRouteView";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import { AgentElapsed } from "./AgentElapsed";
import { CoordinatorContextPanel } from "./CoordinatorContextPanel";
import { SubagentTooltipContent } from "./SubagentTooltipContent";
import { ThreadRelationshipIcon, threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import {
  resolvePanelSubagentStopTarget,
  toSubagentElapsedInput,
  type PanelSubagentStopTarget,
} from "./threadSubagentsPanel.logic";
import { EnvironmentSubagentAvatar } from "./V2LifecycleRow";

type OverviewTab = "threads" | "context" | "pull-requests" | "routing";

function nonEmptyTitle(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function formatCompactPreview(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^Requested model [^;\n]+;\s*the provider reported running [^\n]+?\.(?=\s|$)\s*/i, "")
    .replace(
      /\[([^\]]+)(?:$|\](?:(\([^)\s]*(?:\)|$))|\((?:[^)\s]*\]\()?)?)/g,
      (match, label: string, destination?: string) => (destination === undefined ? match : label),
    )
    .replace(/[*`#]+/g, "")
    .trim();
  return subagentCardDetail(cleaned.length > 0 ? cleaned : raw);
}

function focusOpenedPanelThread(parentRef: ScopedThreadRef, childThreadId: ThreadId) {
  const kind = sideThreadKindOf(
    readThreadShell(scopeThreadRef(parentRef.environmentId, childThreadId))?.source ?? null,
  );
  requestWorkspaceFocus(
    kind !== null && sideThreadComposer(kind) === "composer"
      ? {
          area: "panel",
          selector: `[data-side-chat-pane="${CSS.escape(childThreadId)}"] [data-workspace-area="composer"] [contenteditable="true"]`,
        }
      : { area: "panel" },
  );
}

function bucketDotClass(bucket: CoordinatorThreadBucket): string {
  switch (bucket) {
    case "waiting_on_you":
      return "bg-warning";
    case "working":
      return "bg-info";
    case "ready_for_review":
      return "bg-success";
    case "landing":
      return "bg-primary";
    case "idle":
      return "bg-muted-foreground/60";
    case "resolved":
      return "bg-muted-foreground/40";
  }
}

function OverviewSectionHeader(props: {
  readonly label: string;
  readonly count: number;
  readonly dotClass?: string;
  readonly icon?: ReactNode;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={props.expanded}
      onClick={props.onToggle}
      className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {props.icon ??
        (props.dotClass ? (
          <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", props.dotClass)} />
        ) : null)}
      <span className="min-w-0 truncate font-medium text-muted-foreground text-xs">
        {props.label}
      </span>
      <span aria-hidden className="text-muted-foreground/45 text-2xs">
        ·
      </span>
      <span className="shrink-0 text-2xs tabular-nums text-muted-foreground/80">{props.count}</span>
      <ChevronDownIcon
        aria-hidden
        className={cn(
          "size-3 shrink-0 text-muted-foreground/75 transition-transform duration-150",
          !props.expanded && "-rotate-90",
        )}
      />
    </button>
  );
}

function OverviewBucketHeader(props: {
  readonly bucket: CoordinatorThreadBucket;
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const label =
    props.bucket === "waiting_on_you"
      ? gt`Needs you`
      : props.bucket === "working"
        ? gt`Working`
        : props.bucket === "ready_for_review"
          ? gt`Ready for review`
          : props.bucket === "landing"
            ? gt`Landing`
            : props.bucket === "idle"
              ? gt`Idle`
              : gt`Resolved`;
  return (
    <OverviewSectionHeader
      label={label}
      count={props.count}
      dotClass={bucketDotClass(props.bucket)}
      expanded={props.expanded}
      onToggle={props.onToggle}
    />
  );
}

function WorkerRowAction(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          data-coordinator-worker-action=""
          variant="ghost"
          size="icon-micro"
          aria-label={props.label}
          disabled={props.disabled}
          onClick={(event) => {
            event.stopPropagation();
            props.onClick();
          }}
        >
          {props.children}
        </Button>
      }
      label={props.label}
    />
  );
}

function CoordinatorWorkerRow(props: {
  readonly entry: CoordinatorOverviewRow;
  readonly latestAssistantText?: string | null | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly currentThread: {
    readonly projectId: ProjectId;
    readonly worktreePath: string | null;
    readonly branch: string | null;
  } | null;
  readonly currentProject: ReturnType<typeof useProjects>[number] | undefined;
  readonly projectsById: ReadonlyMap<string, ReturnType<typeof useProjects>[number]>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByInstanceId: ReadonlyMap<string, ServerProvider>;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly canOperate: boolean;
  readonly canOperateWorkflow: boolean;
  readonly stoppingId: string | null;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
  readonly onOpenInMain: (threadId: ThreadId) => void;
  readonly onResolve: (threadId: ThreadId) => void;
  readonly onReopen: (threadId: ThreadId) => void;
  readonly onTogglePin: (threadId: ThreadId, currentlyPinned: boolean) => void;
  readonly onStopTarget: (stopKey: string, target: PanelSubagentStopTarget) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const { entry } = props;
  const { row, pinned, effortLabel, primaryPullRequest, mergedPullRequestCount, attentionKind } =
    entry;
  const { subagent, rawSubagent, childShell, childThreadId, status, active } = row;

  const title = formatSubagentDisplayTitle(
    nonEmptyTitle(childShell?.title) ??
      nonEmptyTitle(subagent?.title) ??
      (subagent && subagent.prompt.trim().length > 0 ? promptTitle(subagent.prompt) : null) ??
      gt`Worker thread`,
  );
  const metadataSelection =
    subagent?.modelSelection ?? (subagent?.model?.trim() ? undefined : childShell?.modelSelection);
  const providerInstanceId =
    metadataSelection?.instanceId ?? subagent?.providerInstanceId ?? childShell?.providerInstanceId;
  const provider =
    providerInstanceId !== undefined
      ? props.providersByInstanceId.get(providerInstanceId)
      : undefined;
  const driver = provider?.driver ?? subagent?.driver;
  const childProject =
    childShell?.projectId !== undefined ? props.projectsById.get(childShell.projectId) : undefined;
  const metadata = resolveSubagentMetadata(
    {
      model: subagent?.model ?? null,
      modelSelection: metadataSelection,
      provider,
      parentThread: props.currentThread,
      childThread: childShell,
      parentProject: props.currentProject,
      childProject,
    },
    m,
  );
  const modelLabel = metadata.modelSlug !== null ? metadata.modelLabel : null;
  const branchLabel =
    childShell?.branch && childShell.branch !== props.currentThread?.branch
      ? childShell.branch
      : null;
  const failed = status === "failed";
  const attention =
    attentionKind === "approval"
      ? gt`Needs approval`
      : attentionKind === "user_input"
        ? gt`Needs input`
        : null;
  const preview = formatCompactPreview(
    (subagent ? subagentDetailPreview(subagent) : null) ??
      props.latestAssistantText ??
      (childShell?.latestVisibleMessage?.role === "assistant"
        ? childShell.latestVisibleMessage.text
        : null),
  );
  const timing = toSubagentElapsedInput(row);
  const hasElapsed = deriveSubagentElapsedMs(timing, 0) !== null;
  const shownStatus = status === "idle" && rawSubagent?.parked === true ? "waiting" : status;
  const baseStopTarget = resolvePanelSubagentStopTarget({
    subagent: rawSubagent ?? subagent,
    childThreadId,
    childThread: childShell,
    active,
    canOperate: props.canOperate,
    canOperateWorkflow: props.canOperateWorkflow,
  });
  const stopTarget: PanelSubagentStopTarget | null =
    baseStopTarget ??
    (active &&
    childThreadId !== null &&
    childShell !== null &&
    props.canOperate &&
    subagent === null
      ? { kind: "thread", input: { threadId: childThreadId } }
      : null);
  const runningNestedSubagentCount = childShell?.runningSubagentCount ?? 0;
  const stopKey =
    stopTarget?.kind === "workflow"
      ? stopTarget.input.subagentId
      : (childThreadId ?? subagent?.id ?? row.key);
  const isOpenInPanel =
    childThreadId !== null && props.openSurfaceIds.has(`thread:${childThreadId}`);
  const triggerProps =
    childThreadId !== null
      ? trigger((intent) => props.onOpenSideThread(childThreadId, intent))
      : null;
  const canResolve =
    childThreadId !== null &&
    props.canOperate &&
    ((entry.bucket === "ready_for_review" && primaryPullRequest?.snapshot?.state !== "open") ||
      (entry.bucket === "waiting_on_you" && childShell?.pendingRuntimeRequest === null));
  const canReopen =
    childThreadId !== null &&
    props.canOperate &&
    entry.bucket === "resolved" &&
    childShell !== null &&
    childShell.archivedAt === null &&
    childShell.settledOverride === "settled" &&
    primaryPullRequest?.snapshot?.state !== "merged" &&
    primaryPullRequest?.snapshot?.state !== "closed";
  const hasActions = stopTarget !== null || childThreadId !== null;
  const updatedIso = !active && row.updatedAt ? DateTime.formatIso(row.updatedAt) : null;

  const rowBody = (
    <div className="flex min-w-0 flex-1 items-start gap-2.5">
      <div className="mt-0.5 shrink-0">
        {providerInstanceId ? (
          <EnvironmentSubagentAvatar
            environmentId={props.threadRef.environmentId}
            providerInstanceId={providerInstanceId}
            driver={driver}
            status={status}
          />
        ) : (
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted">
            <ThreadRelationshipIcon
              driver={driver}
              provider={provider}
              fallbackIcon={BotIcon}
              status={status}
            />
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="min-w-0 truncate font-medium text-foreground text-sm"
            dir={textDirection(title)}
          >
            {title}
          </span>
          {isOpenInPanel ? <span className="size-1.5 shrink-0 rounded-full bg-primary/70" /> : null}
          <span
            className={cn(
              "ml-auto flex shrink-0 items-center gap-1 text-2xs tabular-nums",
              hasActions &&
                "transition-opacity group-hover/coord-row:opacity-0 group-has-[[data-coordinator-worker-action]:focus-visible]/coord-row:opacity-0 pointer-coarse:opacity-0",
              attention
                ? "font-medium text-warning-foreground"
                : active
                  ? "text-info"
                  : failed
                    ? "text-destructive"
                    : "text-muted-foreground",
            )}
          >
            {attention ? (
              <span>{attention}</span>
            ) : active || failed || !hasElapsed ? (
              <span>{threadRelationshipStatusLabel(shownStatus, m)}</span>
            ) : null}
            {hasElapsed ? (
              <>
                {attention || active || failed ? <span aria-hidden>·</span> : null}
                <span className="text-muted-foreground">
                  <AgentElapsed
                    environmentId={props.threadRef.environmentId}
                    agent={timing}
                    compact
                  />
                </span>
              </>
            ) : updatedIso ? (
              <RelativeTime timestamp={updatedIso} />
            ) : null}
          </span>
        </div>

        {preview ? (
          <p
            dir="auto"
            className={cn(
              "min-w-0 truncate text-xs leading-4",
              failed ? "text-destructive/90" : "text-muted-foreground/85",
            )}
          >
            {preview}
          </p>
        ) : null}

        {modelLabel ||
        primaryPullRequest ||
        mergedPullRequestCount > 0 ||
        branchLabel ||
        runningNestedSubagentCount > 0 ? (
          <div className="mt-1 flex min-w-0 flex-col gap-1 border-l border-border/65 pl-2.5 text-2xs text-muted-foreground">
            {primaryPullRequest || mergedPullRequestCount > 0 ? (
              <div className="flex min-w-0 items-center gap-1.5 font-mono text-foreground/80">
                <PullRequestGlyph.pullRequest className="size-3 shrink-0 text-muted-foreground" />
                {mergedPullRequestCount > 1 && primaryPullRequest?.snapshot?.state !== "open" ? (
                  <span>
                    <T>
                      <Var>{mergedPullRequestCount}</Var> merged
                    </T>
                  </span>
                ) : primaryPullRequest ? (
                  <>
                    <span>{`#${primaryPullRequest.number}`}</span>
                    {primaryPullRequest.snapshot?.state === "merged" ? (
                      <span className="font-sans text-muted-foreground">
                        <T>Merged</T>
                      </span>
                    ) : primaryPullRequest.snapshot?.reviewDecision === "approved" ? (
                      <span className="font-sans text-success-foreground">
                        <T>Approved</T>
                      </span>
                    ) : primaryPullRequest.snapshot?.isDraft ? (
                      <span className="font-sans text-muted-foreground">
                        <T>Draft</T>
                      </span>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}
            {modelLabel || branchLabel || runningNestedSubagentCount > 0 ? (
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                {modelLabel ? (
                  <span className="shrink-0 font-medium text-foreground/75">
                    {effortLabel ? `${modelLabel} · ${effortLabel}` : modelLabel}
                  </span>
                ) : null}
                {runningNestedSubagentCount > 0 ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums text-info">
                    <BotIcon aria-hidden className="size-2.5 shrink-0" />
                    <span>{runningNestedSubagentCount}</span>
                  </span>
                ) : null}
                {branchLabel ? (
                  <span className="inline-flex min-w-0 max-w-36 shrink-0 items-center gap-0.5 font-mono text-muted-foreground/90">
                    <GitBranchIcon aria-hidden className="size-2.5 shrink-0" />
                    <MiddleTruncate value={branchLabel} showTitle={false} />
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );

  const tooltip =
    subagent && providerInstanceId ? (
      <ThreadHoverCardPopup side="left">
        <SubagentTooltipContent
          title={title}
          model={subagent.model ?? null}
          providerInstanceId={providerInstanceId}
          origin={subagent.origin}
          modelSelection={metadataSelection}
          provider={provider}
          providers={props.providers}
          driver={driver}
          elapsed={
            hasElapsed ? (
              <AgentElapsed environmentId={props.threadRef.environmentId} agent={timing} />
            ) : null
          }
          status={shownStatus}
          result={subagent.result}
          progress={subagent.progress}
          parentThread={props.currentThread ?? undefined}
          childThread={childShell ?? undefined}
          parentProject={props.currentProject}
          childProject={childProject}
        />
      </ThreadHoverCardPopup>
    ) : (
      <TooltipPopup side="left">
        <span className="block font-medium">{title}</span>
        <span className="block text-muted-foreground">
          {attention ?? threadRelationshipStatusLabel(shownStatus, m)}
        </span>
      </TooltipPopup>
    );

  return (
    <div
      role="listitem"
      data-coordinator-worker-row={childThreadId ?? row.key}
      className="group/coord-row relative flex w-full items-start rounded-lg px-2 py-2 transition-colors hover:bg-accent/55"
    >
      <Tooltip>
        <TooltipTrigger
          delay={350}
          render={
            triggerProps ? (
              <button
                type="button"
                {...triggerProps}
                className="flex min-w-0 flex-1 cursor-pointer items-start text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
              />
            ) : (
              <div className="flex min-w-0 flex-1 items-start text-left" />
            )
          }
        >
          {rowBody}
        </TooltipTrigger>
        {tooltip}
      </Tooltip>
      {hasActions ? (
        <div
          className={cn(
            "pointer-events-none absolute top-1.5 right-1.5 flex items-center gap-0.5 rounded-md bg-background/95 px-1 py-0.5 opacity-0 transition-opacity",
            "group-hover/coord-row:pointer-events-auto group-hover/coord-row:opacity-100",
            "has-[[data-coordinator-worker-action]:focus-visible]:pointer-events-auto has-[[data-coordinator-worker-action]:focus-visible]:opacity-100",
            "pointer-coarse:pointer-events-auto pointer-coarse:opacity-100",
          )}
        >
          {stopTarget !== null ? (
            <WorkerRowAction
              label={gt`Stop worker thread`}
              disabled={props.stoppingId !== null}
              onClick={() => props.onStopTarget(stopKey, stopTarget)}
            >
              {props.stoppingId === stopKey ? (
                <Spinner size="xs" />
              ) : (
                <SquareIcon aria-hidden className="size-3 fill-current text-destructive" />
              )}
            </WorkerRowAction>
          ) : null}
          {canResolve && childThreadId !== null ? (
            <WorkerRowAction label={gt`Resolve`} onClick={() => props.onResolve(childThreadId)}>
              <CheckIcon aria-hidden className="size-3.5 text-success" />
            </WorkerRowAction>
          ) : null}
          {canReopen && childThreadId !== null ? (
            <WorkerRowAction label={gt`Reopen`} onClick={() => props.onReopen(childThreadId)}>
              <RotateCcwIcon aria-hidden className="size-3.5" />
            </WorkerRowAction>
          ) : null}
          {childThreadId !== null && props.canOperate ? (
            <WorkerRowAction
              label={pinned ? gt`Unpin thread` : gt`Pin thread`}
              onClick={() => props.onTogglePin(childThreadId, pinned)}
            >
              {pinned ? (
                <PinOffIcon aria-hidden className="size-3.5" />
              ) : (
                <PinIcon aria-hidden className="size-3.5" />
              )}
            </WorkerRowAction>
          ) : null}
          {childThreadId !== null ? (
            <WorkerRowAction
              label={gt`Open in main view`}
              onClick={() => props.onOpenInMain(childThreadId)}
            >
              <ArrowUpRightIcon aria-hidden className="size-3.5" />
            </WorkerRowAction>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CoordinatorArtifactsCarousel(props: {
  readonly artifacts: ReadonlyArray<CoordinatorArtifactItem>;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onOpenArtifact: (artifact: CoordinatorArtifactItem) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  if (props.artifacts.length === 0) return null;

  return (
    <section data-coordinator-artifacts-strip="" className="flex flex-col gap-1.5">
      <button
        type="button"
        aria-expanded={props.expanded}
        onClick={props.onToggle}
        className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-accent/55 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="font-medium text-2xs text-muted-foreground">
          <T>Artifacts</T>
        </span>
        <span className="text-2xs tabular-nums text-muted-foreground/75">
          {props.artifacts.length}
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-muted-foreground/70 transition-transform",
            !props.expanded && "-rotate-90",
          )}
        />
      </button>

      {props.expanded ? (
        <div
          role="list"
          aria-label={gt`Project artifacts`}
          className="flex gap-2 overflow-x-auto px-1 pb-1"
        >
          {props.artifacts.map((artifact) => {
            const kindIcon =
              artifact.kind === "pull_request" ? (
                <PullRequestGlyph.pullRequest className="size-3 shrink-0 text-info" />
              ) : artifact.kind === "plan" ? (
                <ListChecksIcon aria-hidden className="size-3 shrink-0 text-primary" />
              ) : artifact.kind === "file" ? (
                <FileCode2Icon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              ) : (
                <FileTextIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              );

            return (
              <button
                key={artifact.id}
                type="button"
                role="listitem"
                data-coordinator-artifact-card={artifact.kind}
                onClick={() => props.onOpenArtifact(artifact)}
                className="group flex w-38 shrink-0 cursor-pointer flex-col overflow-hidden rounded-lg border border-border/75 bg-card/90 text-left shadow-2xs transition-colors hover:border-border hover:bg-accent/45 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <div className="flex h-15 flex-col gap-1 border-b border-border/50 bg-muted/35 p-2">
                  <div className="flex items-center justify-between gap-1">
                    {kindIcon}
                    {artifact.mergedCount && artifact.mergedCount > 0 ? (
                      <span className="truncate font-medium text-3xs text-muted-foreground">
                        <T>
                          <Var>{artifact.mergedCount}</Var> merged
                        </T>
                      </span>
                    ) : artifact.badgeLabel ? (
                      <span className="truncate font-medium text-3xs text-muted-foreground">
                        {typeof artifact.badgeLabel === "string"
                          ? artifact.badgeLabel
                          : m(artifact.badgeLabel)}
                      </span>
                    ) : null}
                  </div>
                  <p className="line-clamp-2 text-3xs text-muted-foreground/90 leading-snug">
                    {artifact.previewLines[0] ?? artifact.sourceTitle}
                  </p>
                </div>
                <div className="flex flex-col gap-0.5 px-2 py-1.5">
                  <span className="truncate font-medium text-foreground text-2xs">
                    {artifact.title}
                  </span>
                  <div className="flex items-center justify-between gap-1 text-3xs text-muted-foreground">
                    <span className="truncate">
                      {formatSubagentDisplayTitle(artifact.sourceTitle)}
                    </span>
                    {artifact.updatedAt ? (
                      <span className="shrink-0 tabular-nums">
                        <RelativeTime timestamp={artifact.updatedAt} />
                      </span>
                    ) : null}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

function CoordinatorPullRequestsList(props: {
  readonly pullRequests: ReadonlyArray<CoordinatorPullRequestEntry>;
  readonly projectId: ProjectId | null;
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  if (props.pullRequests.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
        <PullRequestGlyph.pullRequest className="size-6 text-muted-foreground/50" />
        <p className="font-medium text-foreground text-sm">
          <T>No pull requests yet</T>
        </p>
        <p className="max-w-60 text-muted-foreground text-xs leading-relaxed">
          <T>Pull requests opened by worker threads will collect here for review.</T>
        </p>
      </div>
    );
  }
  return (
    <ScrollArea scrollFade className="min-h-0 flex-1">
      <div role="list" aria-label={gt`Project pull requests`} className="flex flex-col gap-0.5 p-2">
        {props.pullRequests.map((entry) => {
          const snapshot = entry.link.snapshot;
          const prTitle = snapshot?.title ?? `#${entry.link.number}`;
          const stateLabel = snapshot
            ? snapshot.state === "merged"
              ? gt`Merged`
              : snapshot.state === "closed"
                ? gt`Closed`
                : snapshot.isDraft
                  ? gt`Draft`
                  : snapshot.reviewDecision === "approved"
                    ? gt`Approved`
                    : gt`Open`
            : gt`Open`;
          return (
            <button
              key={entry.key}
              type="button"
              role="listitem"
              onClick={() => {
                if (!props.projectId) return;
                useRightPanelStore.getState().openPullRequest(props.threadRef, {
                  projectId: props.projectId,
                  repository: entry.link.repository,
                  number: entry.link.number,
                  ...(entry.link.host ? { host: entry.link.host } : {}),
                });
              }}
              className="flex w-full cursor-pointer flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-accent/55 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <PullRequestGlyph.pullRequest className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {`#${entry.link.number}`}
                </span>
                <span
                  className="min-w-0 flex-1 truncate font-medium text-foreground text-sm"
                  dir={textDirection(prTitle)}
                >
                  {prTitle}
                </span>
                <span className="shrink-0 text-2xs text-muted-foreground">{stateLabel}</span>
              </div>
              <div className="flex min-w-0 items-center gap-2 text-2xs text-muted-foreground">
                <span className="min-w-0 truncate" dir={textDirection(entry.sourceTitle)}>
                  {entry.isCoordinatorThread
                    ? gt`Coordinator thread`
                    : formatSubagentDisplayTitle(entry.sourceTitle)}
                </span>
                {snapshot?.additions !== undefined && snapshot?.deletions !== undefined ? (
                  <span className="ml-auto shrink-0 font-mono tabular-nums">
                    <span className="text-success-foreground">{`+${snapshot.additions}`}</span>{" "}
                    <span className="text-destructive-foreground">{`-${snapshot.deletions}`}</span>
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
    </ScrollArea>
  );
}

function CoordinatorRoutingPlaybookTab(props: {
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
}) {
  const m = useMessages();
  const pool = resolveCoordinatorWorkerPool(props.providers);
  return (
    <ScrollArea scrollFade className="min-h-0 flex-1">
      <div className="flex flex-col gap-5 p-3">
        <section className="flex flex-col gap-2">
          <h3 className="font-medium text-foreground text-xs">
            <T>Connected worker pool</T>
          </h3>
          <div className="divide-y divide-border/60 rounded-lg border border-border/60 bg-muted/20">
            {pool.map((item) => (
              <div key={item.driver} className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      item.ready ? "bg-success" : "bg-muted-foreground/35",
                    )}
                  />
                  <span className="truncate font-medium text-foreground text-xs">
                    {m(item.label)}
                  </span>
                </div>
                <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                  {item.ready ? (
                    <T>
                      Ready · <Var>{item.availableModelCount}</Var> models
                    </T>
                  ) : (
                    <T>Unavailable</T>
                  )}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-1.5">
          <h3 className="font-medium text-foreground text-xs">
            <T>Orchestrator rules (Model Router v2)</T>
          </h3>
          <ul className="flex flex-col gap-1 text-muted-foreground text-xs leading-relaxed">
            <li>
              <T>
                Model-agnostic: picks the cheapest model from any provider expected to pass its
                check.
              </T>
            </li>
            <li>
              <T>
                Effort cap is high across all providers (Astra xhigh only on final escalation), with
                standard pricing on Codex.
              </T>
            </li>
            <li>
              <T>
                Escalation (max 3 re-runs): fix check/brief, raise effort, then step up cross-family
                at medium.
              </T>
            </li>
          </ul>
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="font-medium text-foreground text-xs">
            <T>Model-agnostic routing table</T>
          </h3>
          <div className="divide-y divide-border/50 rounded-lg border border-border/60 bg-muted/15">
            {MODEL_ROUTER_V2_ROWS.map((item) => (
              <div key={item.row} className="flex flex-col gap-0.5 px-3 py-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-foreground text-xs">
                    {`${item.row}. ${item.displayName}`}
                  </span>
                  <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                    {item.startEffort}
                  </span>
                </div>
                <p className="text-2xs text-muted-foreground leading-snug">{m(item.work)}</p>
              </div>
            ))}
          </div>
        </section>

        {MODEL_ROUTER_PLAYBOOK.map((provider) => {
          const live = pool.find((entry) => entry.driver === provider.driver);
          return (
            <section key={provider.driver} className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-medium text-foreground text-xs">{m(provider.label)}</h3>
                <span className="truncate font-mono text-2xs text-muted-foreground">
                  {provider.effortOption}
                </span>
              </div>
              <p className="text-2xs text-muted-foreground leading-relaxed">{m(provider.note)}</p>
              <div className="divide-y divide-border/50 border-y border-border/50">
                {provider.entries.map((entry) => (
                  <div
                    key={entry.modelId}
                    className={cn(
                      "flex flex-col gap-0.5 py-2",
                      live && !live.ready && "opacity-60",
                    )}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium text-foreground text-xs">
                        {entry.displayName}
                      </span>
                      <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                        {`${entry.startEffort} -> ${entry.escalateTo}`}
                      </span>
                    </div>
                    <p className="text-2xs text-muted-foreground leading-snug">
                      {m(entry.summary)}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </ScrollArea>
  );
}

export function ProjectCoordinatorOverviewPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onOpenDiff?: (() => void) | undefined;
  readonly onOpenFiles?: (() => void) | undefined;
  readonly onOpenTerminal?: (() => void) | undefined;
}) {
  const configs = useServerConfigs();
  if (configs.get(props.threadRef.environmentId) === undefined) return null;
  return (
    <EnabledProjectCoordinatorOverviewPanel
      key={`${props.threadRef.environmentId}:${props.threadRef.threadId}`}
      {...props}
    />
  );
}

function EnabledProjectCoordinatorOverviewPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onOpenDiff?: (() => void) | undefined;
  readonly onOpenFiles?: (() => void) | undefined;
  readonly onOpenTerminal?: (() => void) | undefined;
}) {
  const { threadRef } = props;
  const { environmentId, threadId } = threadRef;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();

  useOpenThreadFamily(threadRef, true);
  const familyReadState = threadFamilyRead(
    useAtomValue(threadFamilies.familyAtom(environmentId, threadId)),
  );
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const currentShell = useQuietThreadShell(threadRef);
  const descendantShells = useDescendantSubagentShells(threadRef);
  const visibleThreadShells = useVisibleThreadShells();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const hiddenKeys = useHiddenThreadKeys();
  const allProjects = useProjects();
  const reopenedRemoteTasks = useReopenedRemoteTasks(threadRef);
  const openSurfaces = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).surfaces,
  );
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const stopWorkflowCommand = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const visitThreadCommand = useAtomCommand(threadEnvironment.visit, {
    reportFailure: false,
  });
  const settleThreadCommand = useOrchestrationCommand(threadEnvironment.settle, {
    reportFailure: false,
  });
  const unsettleThreadCommand = useOrchestrationCommand(threadEnvironment.unsettle, {
    reportFailure: false,
  });
  const pinThreadCommand = useOrchestrationCommand(threadEnvironment.pin, {
    reportFailure: false,
  });
  const unpinThreadCommand = useOrchestrationCommand(threadEnvironment.unpin, {
    reportFailure: false,
  });
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canOperateWorkflow = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(environmentId),
  );
  const [activeTab, setActiveTab] = useState<OverviewTab>("threads");
  const [searchQuery, setSearchQuery] = useState("");
  const [threadsFilter, setThreadsFilter] = useState<CoordinatorThreadsFilter>("all");
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<Readonly<Record<string, boolean>>>({});

  const currentThread = projection?.thread ?? currentShell?.source ?? null;
  const latestAssistantTextByThreadId = useProjectLatestAssistantText(
    environmentId,
    currentThread?.projectId ?? null,
    threadId,
  );
  const projectShells = visibleThreadShells
    .filter(
      (shell) =>
        shell.environmentId === environmentId &&
        currentThread?.projectId !== undefined &&
        shell.projectId === currentThread.projectId,
    )
    .map((shell) => shell.source);
  const isThreadHidden = (targetId: ThreadId) =>
    hiddenKeys.has(threadKey({ environmentId, threadId: targetId }));
  const subagentsOverview = deriveThreadSubagentsOverview({
    currentThreadId: threadId,
    projection,
    shells: descendantShells,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
    isThreadHidden,
    childShellsComplete: familyReadState === "settled",
    resolve: m,
  });
  const mergedRows = mergeCoordinatorProjectThreads({
    existingRows: subagentsOverview.rows,
    coordinatorThreadId: threadId,
    projectId: currentThread?.projectId ?? null,
    projectShells,
    isThreadHidden,
  });
  const coordinatorOverview = deriveCoordinatorOverview({
    rows: mergedRows,
    parentThread: currentShell?.source ?? projection?.thread ?? null,
    latestAssistantTextByThreadId,
  });
  const coordinatorArtifacts = deriveCoordinatorArtifacts({
    overview: coordinatorOverview,
    projection,
  });

  const projectsById = new Map<string, ReturnType<typeof useProjects>[number]>();
  for (const project of allProjects) {
    if (project.environmentId === environmentId) projectsById.set(project.id, project);
  }
  const providers = providersByEnvironment.get(environmentId);
  const providersByInstanceId = new Map<string, ServerProvider>();
  for (const provider of providers ?? []) {
    providersByInstanceId.set(provider.instanceId, provider);
  }
  const workerPool = resolveCoordinatorWorkerPool(providers);
  const openSurfaceIds = new Set(openSurfaces.map((surface) => surface.id));

  const currentProject =
    currentThread?.projectId !== undefined
      ? (projectsById.get(currentThread.projectId) ?? null)
      : null;
  const currentWorkspaceCwd = currentThread?.worktreePath ?? currentProject?.workspaceRoot ?? null;

  const openArtifact = (artifact: CoordinatorArtifactItem) => {
    if (artifact.filePath) {
      useRightPanelStore.getState().openFile(threadRef, projectPanelPath(artifact.filePath));
      return;
    }
    if (artifact.pullRequest && currentThread?.projectId) {
      useRightPanelStore.getState().openPullRequest(threadRef, {
        projectId: currentThread.projectId,
        repository: artifact.pullRequest.repository,
        number: artifact.pullRequest.number,
        host: artifact.pullRequest.host,
      });
      return;
    }
    if (artifact.sourceThreadId !== threadId) {
      openSide(artifact.sourceThreadId, "primary");
    }
  };

  const openSide = (targetThreadId: ThreadId, intent: SideThreadOpenIntent) => {
    const target = openSideThread({
      threadRef: scopeThreadRef(environmentId, targetThreadId),
      panelRef: threadRef,
      intent,
      navigate: (ref) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(ref),
        }),
    });
    if (target === "panel") focusOpenedPanelThread(threadRef, targetThreadId);
  };

  const openInMain = (targetThreadId: ThreadId) => {
    if (targetThreadId === threadId) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, targetThreadId)),
    });
  };

  const stopTarget = async (stopKey: string, target: PanelSubagentStopTarget) => {
    if (stoppingId !== null) return;
    setStoppingId(stopKey);
    const result =
      target.kind === "workflow"
        ? await stopWorkflowCommand({ environmentId, input: target.input })
        : await interruptTurn({ environmentId, input: target.input });
    setStoppingId(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: target.kind === "workflow" ? gt`Could not stop workflow` : gt`Could not stop worker`,
      });
    }
  };

  const resolveWorker = async (targetThreadId: ThreadId) => {
    const visitedAt = new Date().toISOString();
    const visitResult = await visitThreadCommand({
      environmentId,
      input: { threadId: targetThreadId, visitedAt },
    });
    const settleResult = await settleThreadCommand({
      environmentId,
      input: { threadId: targetThreadId },
    });
    if (visitResult._tag === "Failure" && settleResult._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Failed to settle thread`,
      });
    }
  };

  const reopenWorker = async (targetThreadId: ThreadId) => {
    const result = await unsettleThreadCommand({
      environmentId,
      input: { threadId: targetThreadId, reason: "user" },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Failed to un-settle thread`,
      });
    }
  };

  const togglePinWorker = async (targetThreadId: ThreadId, currentlyPinned: boolean) => {
    const result = currentlyPinned
      ? await unpinThreadCommand({ environmentId, input: { threadId: targetThreadId } })
      : await pinThreadCommand({ environmentId, input: { threadId: targetThreadId } });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: currentlyPinned ? gt`Could not unpin thread` : gt`Could not pin thread`,
      });
    }
  };

  const hasNonResolved =
    coordinatorOverview.counts.waiting_on_you +
      coordinatorOverview.counts.working +
      coordinatorOverview.counts.ready_for_review +
      coordinatorOverview.counts.landing +
      coordinatorOverview.counts.idle >
    0;
  const isSectionExpanded = (sectionKey: string, defaultExpanded: boolean) =>
    collapsedSections[sectionKey] === undefined ? defaultExpanded : !collapsedSections[sectionKey];
  const toggleSection = (sectionKey: string, currentlyExpanded: boolean) => {
    setCollapsedSections((prev) => ({ ...prev, [sectionKey]: currentlyExpanded }));
  };
  const hasSearchOrFilter = searchQuery.trim().length > 0 || threadsFilter !== "all";
  const filteredRows = hasSearchOrFilter
    ? filterCoordinatorOverviewRows(coordinatorOverview.rows, searchQuery, threadsFilter)
    : coordinatorOverview.rows;
  const visiblePinnedRows = hasSearchOrFilter
    ? filteredRows.filter((entry) => entry.pinned)
    : coordinatorOverview.pinnedRows;
  const visibleUnpinnedByBucket = (bucket: CoordinatorThreadBucket) =>
    hasSearchOrFilter
      ? filteredRows.filter((entry) => !entry.pinned && entry.bucket === bucket)
      : coordinatorOverview.unpinnedByBucket[bucket];

  const loadingEmpty =
    coordinatorOverview.totalCount === 0 &&
    (familyReadState === "pending" ||
      (familyReadState !== "failed" &&
        ((currentShell?.runningSubagentCount ?? 0) > 0 ||
          (currentShell?.pendingBackgroundTasks.some((task) => task.kind === "subagent") ??
            false))));

  return (
    <TooltipProvider>
      <div
        data-testid="project-coordinator-overview-panel"
        className="flex h-full min-h-0 flex-col bg-background"
      >
        <div className="flex shrink-0 flex-col gap-2 border-b border-border/60 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <LayersIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <h2 className="truncate font-medium text-foreground text-sm">
                <T>Project threads</T>
              </h2>
              <Badge variant="secondary" size="sm">
                <T>Beta</T>
              </Badge>
            </div>
            {coordinatorOverview.totalCount > 0 ? (
              <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                {gt`${plural(
                  { count: coordinatorOverview.totalCount },
                  {
                    one: part`${{ count: coordinatorOverview.totalCount }} thread`,
                    other: part`${{ count: coordinatorOverview.totalCount }} threads`,
                  },
                )}`}
              </span>
            ) : null}
          </div>

          <div
            role="tablist"
            aria-label={gt`Project coordinator sections`}
            className="grid grid-cols-4 rounded-lg bg-muted/50 p-0.5"
          >
            {(
              [
                {
                  id: "threads" as const,
                  label: gt`Threads`,
                  count: coordinatorOverview.totalCount,
                },
                {
                  id: "context" as const,
                  label: gt`Context`,
                  count: null,
                },
                {
                  id: "pull-requests" as const,
                  label: gt`PRs`,
                  count: coordinatorOverview.pullRequests.length,
                },
                {
                  id: "routing" as const,
                  label: gt`Routing`,
                  count: null,
                },
              ] as const
            ).map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "flex h-6.5 cursor-pointer items-center justify-center gap-1 rounded-md px-2 font-medium text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    selected
                      ? "bg-background text-foreground shadow-2xs ring-1 ring-inset ring-border/60"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span className="truncate">{tab.label}</span>
                  {tab.count !== null && tab.count > 0 ? (
                    <span className="text-2xs tabular-nums text-muted-foreground">{tab.count}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {activeTab === "context" ? (
          <CoordinatorContextPanel
            threadRef={threadRef}
            project={currentProject}
            cwd={currentWorkspaceCwd}
          />
        ) : activeTab === "pull-requests" ? (
          <CoordinatorPullRequestsList
            pullRequests={coordinatorOverview.pullRequests}
            projectId={currentThread?.projectId ?? null}
            threadRef={threadRef}
          />
        ) : activeTab === "routing" ? (
          <CoordinatorRoutingPlaybookTab providers={providers} />
        ) : loadingEmpty ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
            <Spinner size="sm" />
            <p className="text-muted-foreground text-xs">
              <T>Loading worker threads…</T>
            </p>
          </div>
        ) : coordinatorOverview.totalCount === 0 ? (
          <ScrollArea scrollFade className="min-h-0 flex-1">
            <div className="flex flex-col gap-5 px-4 py-6">
              <div className="flex flex-col gap-1.5">
                <h3 className="font-medium text-foreground text-sm">
                  <T>Project coordinator</T>
                </h3>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  <T>
                    Hand your orchestrator bigger jobs. It splits up the work, picks the right model
                    and effort for each piece, and runs worker threads side by side.
                  </T>
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-muted-foreground text-xs">
                    <T>Available worker pool</T>
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab("routing")}
                    className="inline-flex cursor-pointer items-center gap-1 text-2xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <RouteIcon aria-hidden className="size-3" />
                    <T>View routing table</T>
                  </button>
                </div>
                <div className="divide-y divide-border/60 rounded-lg border border-border/60 bg-muted/20">
                  {workerPool.map((item) => (
                    <div
                      key={item.driver}
                      className="flex items-center justify-between gap-2 px-3 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden
                          className={cn(
                            "size-1.5 rounded-full",
                            item.ready ? "bg-success" : "bg-muted-foreground/35",
                          )}
                        />
                        <span className="font-medium text-foreground text-xs">{m(item.label)}</span>
                      </div>
                      <span className="text-2xs tabular-nums text-muted-foreground">
                        {item.ready ? (
                          <T>
                            <Var>{item.availableModelCount}</Var> models ready
                          </T>
                        ) : (
                          <T>Not connected</T>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {familyReadState === "failed" ? (
                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                  <span>
                    <T>Could not load worker threads</T>
                  </span>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => threadFamilies.refresh(appAtomRegistry, environmentId, threadId)}
                  >
                    <T>Retry</T>
                  </Button>
                </div>
              ) : null}
            </div>
          </ScrollArea>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-col gap-1.5 border-b border-border/50 px-2.5 py-2">
              <div className="relative flex items-center">
                <SearchIcon
                  aria-hidden
                  className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground/75"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={gt`Search threads`}
                  aria-label={gt`Search threads`}
                  data-coordinator-thread-search=""
                  className="h-7.5 w-full rounded-md border border-border/60 bg-muted/35 pr-7 pl-8 text-xs text-foreground placeholder:text-muted-foreground/75 focus:border-ring/60 focus:bg-background focus:outline-hidden"
                />
                {searchQuery.length > 0 ? (
                  <button
                    type="button"
                    aria-label={gt`Clear search`}
                    onClick={() => setSearchQuery("")}
                    className="absolute right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <XIcon aria-hidden className="size-3" />
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: "all" as const, label: gt`All` },
                    { id: "needs_you" as const, label: gt`Needs you` },
                    { id: "active" as const, label: gt`Active` },
                    { id: "pull_requests" as const, label: gt`PRs` },
                  ] as const
                ).map((chip) => {
                  const selected = threadsFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setThreadsFilter(chip.id)}
                      className={cn(
                        "inline-flex h-5.5 cursor-pointer items-center rounded-md px-2 font-medium text-2xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        selected
                          ? "bg-accent text-foreground"
                          : "text-muted-foreground hover:bg-accent/45 hover:text-foreground",
                      )}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <ScrollArea scrollFade className="min-h-0 flex-1">
              <div className="flex flex-col gap-3 p-2">
                {filteredRows.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center">
                    <p className="font-medium text-foreground text-xs">
                      <T>No matching threads</T>
                    </p>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setSearchQuery("");
                        setThreadsFilter("all");
                      }}
                    >
                      <T>Reset filter</T>
                    </Button>
                  </div>
                ) : (
                  <>
                    {!hasSearchOrFilter && coordinatorArtifacts.length > 0 ? (
                      <CoordinatorArtifactsCarousel
                        artifacts={coordinatorArtifacts}
                        expanded={isSectionExpanded("artifacts", true)}
                        onToggle={() =>
                          toggleSection("artifacts", isSectionExpanded("artifacts", true))
                        }
                        onOpenArtifact={openArtifact}
                      />
                    ) : null}

                    {visiblePinnedRows.length > 0 ? (
                      <section data-coordinator-bucket="pinned" className="flex flex-col gap-0.5">
                        <OverviewSectionHeader
                          label={gt`Pinned`}
                          count={visiblePinnedRows.length}
                          icon={
                            <PinIcon
                              aria-hidden
                              className="size-3 shrink-0 text-muted-foreground"
                            />
                          }
                          expanded={isSectionExpanded("pinned", true)}
                          onToggle={() =>
                            toggleSection("pinned", isSectionExpanded("pinned", true))
                          }
                        />
                        {isSectionExpanded("pinned", true) ? (
                          <div role="list" className="flex flex-col gap-0.5">
                            {visiblePinnedRows.map((entry) => (
                              <CoordinatorWorkerRow
                                key={entry.row.key}
                                entry={entry}
                                latestAssistantText={
                                  entry.row.childThreadId !== null
                                    ? (latestAssistantTextByThreadId.get(entry.row.childThreadId) ??
                                      null)
                                    : null
                                }
                                threadRef={threadRef}
                                currentThread={currentThread}
                                currentProject={
                                  currentThread?.projectId !== undefined
                                    ? projectsById.get(currentThread.projectId)
                                    : undefined
                                }
                                projectsById={projectsById}
                                providers={providers}
                                providersByInstanceId={providersByInstanceId}
                                openSurfaceIds={openSurfaceIds}
                                canOperate={canOperate}
                                canOperateWorkflow={canOperateWorkflow}
                                stoppingId={stoppingId}
                                onOpenSideThread={openSide}
                                onOpenInMain={openInMain}
                                onResolve={(id) => void resolveWorker(id)}
                                onReopen={(id) => void reopenWorker(id)}
                                onTogglePin={(id, pinnedNow) => void togglePinWorker(id, pinnedNow)}
                                onStopTarget={(key, target) => void stopTarget(key, target)}
                              />
                            ))}
                          </div>
                        ) : null}
                      </section>
                    ) : null}

                    {COORDINATOR_THREAD_BUCKETS.map((bucket) => {
                      const items = visibleUnpinnedByBucket(bucket);
                      if (items.length === 0) return null;
                      const defaultExpanded =
                        bucket !== "resolved" || hasSearchOrFilter || !hasNonResolved;
                      const expanded = isSectionExpanded(bucket, defaultExpanded);
                      return (
                        <section
                          key={bucket}
                          data-coordinator-bucket={bucket}
                          className="flex flex-col gap-0.5"
                        >
                          <OverviewBucketHeader
                            bucket={bucket}
                            count={items.length}
                            expanded={expanded}
                            onToggle={() => toggleSection(bucket, expanded)}
                          />
                          {expanded ? (
                            <div role="list" className="flex flex-col gap-0.5">
                              {items.map((entry) => (
                                <CoordinatorWorkerRow
                                  key={entry.row.key}
                                  entry={entry}
                                  latestAssistantText={
                                    entry.row.childThreadId !== null
                                      ? (latestAssistantTextByThreadId.get(
                                          entry.row.childThreadId,
                                        ) ?? null)
                                      : null
                                  }
                                  threadRef={threadRef}
                                  currentThread={currentThread}
                                  currentProject={
                                    currentThread?.projectId !== undefined
                                      ? projectsById.get(currentThread.projectId)
                                      : undefined
                                  }
                                  projectsById={projectsById}
                                  providers={providers}
                                  providersByInstanceId={providersByInstanceId}
                                  openSurfaceIds={openSurfaceIds}
                                  canOperate={canOperate}
                                  canOperateWorkflow={canOperateWorkflow}
                                  stoppingId={stoppingId}
                                  onOpenSideThread={openSide}
                                  onOpenInMain={openInMain}
                                  onResolve={(id) => void resolveWorker(id)}
                                  onReopen={(id) => void reopenWorker(id)}
                                  onTogglePin={(id, pinnedNow) =>
                                    void togglePinWorker(id, pinnedNow)
                                  }
                                  onStopTarget={(key, target) => void stopTarget(key, target)}
                                />
                              ))}
                            </div>
                          ) : null}
                        </section>
                      );
                    })}
                  </>
                )}
              </div>
            </ScrollArea>
          </div>
        )}

        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 px-3 py-1.5 text-2xs text-muted-foreground">
          <span className="min-w-0 truncate tabular-nums">
            {coordinatorOverview.counts.working > 0 ? (
              <T>
                <Var>{coordinatorOverview.counts.working}</Var> working
              </T>
            ) : coordinatorOverview.counts.waiting_on_you > 0 ? (
              <T>
                <Var>{coordinatorOverview.counts.waiting_on_you}</Var> waiting on you
              </T>
            ) : coordinatorOverview.counts.ready_for_review > 0 ? (
              <T>
                <Var>{coordinatorOverview.counts.ready_for_review}</Var> ready for review
              </T>
            ) : (
              <T>Model router active</T>
            )}
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            {props.onOpenDiff ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    variant="ghost-muted"
                    size="icon-micro"
                    aria-label={gt`Open diff`}
                    onClick={props.onOpenDiff}
                  >
                    <FileDiffIcon className="size-3.5" />
                  </Button>
                }
                label={gt`Diff`}
                side="top"
              />
            ) : null}
            {props.onOpenFiles ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    variant="ghost-muted"
                    size="icon-micro"
                    aria-label={gt`Open files`}
                    onClick={props.onOpenFiles}
                  >
                    <FilesIcon className="size-3.5" />
                  </Button>
                }
                label={gt`Files`}
                side="top"
              />
            ) : null}
            {props.onOpenTerminal ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    variant="ghost-muted"
                    size="icon-micro"
                    aria-label={gt`Open terminal`}
                    onClick={props.onOpenTerminal}
                  >
                    <TerminalSquareIcon className="size-3.5" />
                  </Button>
                }
                label={gt`Terminal`}
                side="top"
              />
            ) : null}
          </div>
        </footer>
      </div>
    </TooltipProvider>
  );
}
