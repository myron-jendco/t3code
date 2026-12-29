import {
  DEFAULT_COORDINATOR_NOTIFICATION_PRESET,
  deriveCoordinatorInboxDigest,
  deriveCoordinatorOverview,
  mergeCoordinatorProjectThreads,
  type CoordinatorNotificationPreset,
} from "@t3tools/client-runtime/state/coordinator-overview";
import { deriveThreadSubagentsOverview } from "@t3tools/client-runtime/state/thread-subagents";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  BellIcon,
  BellOffIcon,
  CheckIcon,
  ChevronDownIcon,
  LayersIcon,
  PanelRightIcon,
  SettingsIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import {
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useProjectLatestAssistantText,
  useProjects,
  useQuietThreadProjection,
  useQuietThreadShell,
  useReopenedRemoteTasks,
  useVisibleThreadShells,
} from "~/state/entities";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { useUiStateStore } from "~/uiStateStore";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { CoordinatorInboxDigestContent } from "./CoordinatorInboxDigest";
import { CoordinatorProjectSettingsDialog } from "./CoordinatorProjectSettingsDialog";

export function CoordinatorHeaderStrip(props: {
  readonly threadRef: ScopedThreadRef;
  readonly orchestratorModelLabel: string | null;
  readonly overviewOpen: boolean;
  readonly onToggleOverview: () => void;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId } = props.threadRef;
  const projection = useQuietThreadProjection(props.threadRef)?.projection ?? null;
  const currentShell = useQuietThreadShell(props.threadRef);
  const descendantShells = useDescendantSubagentShells(props.threadRef);
  const visibleThreadShells = useVisibleThreadShells();
  const hiddenKeys = useHiddenThreadKeys();
  const reopenedRemoteTasks = useReopenedRemoteTasks(props.threadRef);
  const allProjects = useProjects();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const [digestExpanded, setDigestExpanded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const currentProjectId = currentShell?.projectId ?? projection?.thread.projectId ?? null;
  const currentProject =
    currentProjectId !== null
      ? (allProjects.find(
          (candidate) =>
            candidate.environmentId === environmentId && candidate.id === currentProjectId,
        ) ?? null)
      : null;
  const providers = providersByEnvironment.get(environmentId);
  const projectKey = currentProjectId !== null ? `${environmentId}:${currentProjectId}` : null;
  const notificationPreset = useUiStateStore((state) =>
    projectKey === null
      ? DEFAULT_COORDINATOR_NOTIFICATION_PRESET
      : (state.coordinatorNotificationPresetByProjectKey[projectKey] ??
        DEFAULT_COORDINATOR_NOTIFICATION_PRESET),
  );
  const setNotificationPreset = useUiStateStore((state) => state.setCoordinatorNotificationPreset);
  const osNotificationsDenied =
    typeof Notification !== "undefined" && Notification.permission === "denied";
  const latestAssistantTextByThreadId = useProjectLatestAssistantText(
    environmentId,
    currentProjectId,
    threadId,
  );
  const projectShells = visibleThreadShells
    .filter(
      (shell) =>
        shell.environmentId === environmentId &&
        currentProjectId !== null &&
        shell.projectId === currentProjectId,
    )
    .map((shell) => shell.source);
  const isThreadHidden = (targetId: ThreadId) =>
    hiddenKeys.has(threadKey({ environmentId, threadId: targetId }));

  const subagents = deriveThreadSubagentsOverview({
    currentThreadId: threadId,
    projection,
    shells: descendantShells,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
    isThreadHidden,
    childShellsComplete: true,
    resolve: m,
  });
  const mergedRows = mergeCoordinatorProjectThreads({
    existingRows: subagents.rows,
    coordinatorThreadId: threadId,
    projectId: currentProjectId,
    projectShells,
    isThreadHidden,
  });
  const overview = deriveCoordinatorOverview({
    rows: mergedRows,
    parentThread: currentShell?.source ?? projection?.thread ?? null,
    latestAssistantTextByThreadId,
  });
  const digest = deriveCoordinatorInboxDigest(overview);

  const hasAttention = overview.counts.waiting_on_you > 0;

  return (
    <div data-coordinator-header-strip="" className="shrink-0 border-b border-border/60">
      <div className="flex items-center justify-between gap-3 bg-muted/20 px-4 py-1.5 text-xs">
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
              aria-expanded={digestExpanded}
              data-coordinator-digest-toggle=""
              onClick={() => setDigestExpanded((open) => !open)}
              className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 text-2xs tabular-nums text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {overview.counts.waiting_on_you > 0 ? (
                <span className="inline-flex items-center gap-1 font-medium text-warning-foreground">
                  <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                  <T>
                    <Var>{overview.counts.waiting_on_you}</Var> needs you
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
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  "size-3 shrink-0 text-muted-foreground/75 transition-transform duration-150",
                  !digestExpanded && "-rotate-90",
                )}
              />
            </button>
          )}

          {projectKey !== null ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Project notifications`}
                    data-coordinator-notifications-trigger=""
                  />
                }
              >
                {notificationPreset === "nothing" ? (
                  <BellOffIcon aria-hidden className="size-3.5 text-muted-foreground/75" />
                ) : (
                  <BellIcon
                    aria-hidden
                    className={cn(
                      "size-3.5",
                      osNotificationsDenied ? "text-warning" : "text-muted-foreground",
                    )}
                  />
                )}
              </MenuTrigger>
              <MenuPopup align="end" className="min-w-56">
                {(
                  [
                    {
                      id: "all" as CoordinatorNotificationPreset,
                      label: gt`All new messages`,
                      detail: gt`Includes replies in every worker thread`,
                    },
                    {
                      id: "coordinator_and_threads" as CoordinatorNotificationPreset,
                      label: gt`Coordinator and threads`,
                      detail: gt`Main chat and any worker that needs you`,
                    },
                    {
                      id: "coordinator_only" as CoordinatorNotificationPreset,
                      label: gt`Coordinator only`,
                      detail: gt`Only updates in the Coordinator chat`,
                    },
                    {
                      id: "needs_input" as CoordinatorNotificationPreset,
                      label: gt`Needs your input`,
                      detail: gt`Only questions, approvals, and errors`,
                    },
                    {
                      id: "nothing" as CoordinatorNotificationPreset,
                      label: gt`Nothing`,
                      detail: gt`Mute alerts for this project`,
                    },
                  ] as const
                ).map((option) => (
                  <MenuItem
                    key={option.id}
                    onClick={() => setNotificationPreset(projectKey, option.id)}
                  >
                    <div className="flex w-full items-start gap-2 py-0.5">
                      <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
                        {notificationPreset === option.id ? (
                          <CheckIcon aria-hidden className="size-3.5 text-primary" />
                        ) : null}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="font-medium text-xs text-foreground">{option.label}</span>
                        <span className="text-2xs text-muted-foreground">{option.detail}</span>
                      </span>
                    </div>
                  </MenuItem>
                ))}
                {osNotificationsDenied ? (
                  <>
                    <MenuSeparator />
                    <div className="px-2.5 py-1.5 text-2xs text-warning">
                      <T>Browser or OS notifications are currently blocked for this site.</T>
                    </div>
                  </>
                ) : null}
              </MenuPopup>
            </Menu>
          ) : null}

          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Project settings`}
            data-coordinator-settings-trigger=""
            onClick={() => setSettingsOpen(true)}
          >
            <SettingsIcon aria-hidden className="size-3.5 text-muted-foreground" />
          </Button>

          <Button
            type="button"
            size="xs"
            variant={props.overviewOpen ? "secondary" : "ghost"}
            onClick={props.onToggleOverview}
            aria-pressed={props.overviewOpen}
            aria-label={props.overviewOpen ? gt`Hide project threads` : gt`Show project threads`}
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
            <T>Threads</T>
          </Button>
        </div>
      </div>

      {digestExpanded ? (
        <CoordinatorInboxDigestContent
          digest={digest}
          environmentId={environmentId}
          onOpenThread={props.onOpenThread}
        />
      ) : null}

      <CoordinatorProjectSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        threadRef={props.threadRef}
        project={currentProject}
        providers={providers}
        overview={overview}
      />
    </div>
  );
}
