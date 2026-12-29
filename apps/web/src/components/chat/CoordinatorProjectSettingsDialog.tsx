import {
  DEFAULT_COORDINATOR_NOTIFICATION_PRESET,
  type CoordinatorNotificationPreset,
  type CoordinatorOverviewSummary,
} from "@t3tools/client-runtime/state/coordinator-overview";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ExternalLinkIcon,
  PauseCircleIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useUiStateStore } from "~/uiStateStore";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { CoordinatorRoutingPolicyEditor } from "./CoordinatorRoutingPolicyEditor";
import { CoordinatorCollaborationAndSafetySection } from "./CoordinatorCollaborationAndSafetySection";
import { CoordinatorCrossProjectSection } from "./CoordinatorCrossProjectSection";
import { CoordinatorRemotePoolSection } from "./CoordinatorRemotePoolSection";
import { CoordinatorSchedulesTab } from "./CoordinatorSchedulesTab";

type SettingsModalTab = "general" | "routing" | "schedules" | "network" | "safety";

/**
 * In-context Project Settings modal launched directly from the Coordinator header strip so users
 * can adjust notifications, edit Model Router routing overrides, manage project schedules, pause
 * all active project work, or restart the Coordinator session without leaving the conversation.
 */
export function CoordinatorProjectSettingsDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly threadRef: ScopedThreadRef;
  readonly project: EnvironmentProject | null;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly overview: CoordinatorOverviewSummary;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { environmentId, threadId } = props.threadRef;
  const projectId = props.project?.id ?? null;
  const projectKey = projectId !== null ? `${environmentId}:${projectId}` : null;

  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const stopSession = useAtomCommand(threadEnvironment.stopSession, { reportFailure: false });
  const setScheduledTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    m,
  );

  const notificationPreset = useUiStateStore((state) =>
    projectKey === null
      ? DEFAULT_COORDINATOR_NOTIFICATION_PRESET
      : (state.coordinatorNotificationPresetByProjectKey[projectKey] ??
        DEFAULT_COORDINATOR_NOTIFICATION_PRESET),
  );
  const setNotificationPreset = useUiStateStore((state) => state.setCoordinatorNotificationPreset);

  const [activeTab, setActiveTab] = useState<SettingsModalTab>("general");
  const [pausing, setPausing] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const activeWorkerIds = props.overview.rows
    .filter((entry) => entry.row.active && entry.row.childThreadId !== null)
    .map((entry) => entry.row.childThreadId!);
  const projectThreadIds = new Set<string>(
    props.overview.rows
      .map((entry) => entry.row.childThreadId)
      .filter((id): id is NonNullable<typeof id> => id !== null),
  );
  const enabledProjectSchedules = (tasksQuery.data?.tasks ?? []).filter(
    (task) => projectId !== null && task.projectId === projectId && task.enabled,
  );

  const handlePauseProject = async () => {
    if (!canOperate || pausing) return;
    setPausing(true);
    let stoppedWorkers = 0;
    let pausedSchedules = 0;

    await interruptTurn({ environmentId, input: { threadId } });
    for (const workerId of activeWorkerIds) {
      const res = await interruptTurn({ environmentId, input: { threadId: workerId } });
      if (res._tag === "Success") stoppedWorkers += 1;
    }
    for (const task of enabledProjectSchedules) {
      const res = await setScheduledTaskEnabled({
        environmentId,
        input: { id: task.id, enabled: false },
      });
      if (res._tag === "Success") pausedSchedules += 1;
    }

    setPausing(false);
    toastManager.add({
      type: "success",
      title: gt`Project paused`,
      description: gt`Interrupted ${{ workers: stoppedWorkers }} active worker(s) and paused ${{ schedules: pausedSchedules }} schedule(s).`,
    });
  };

  const handleRestartCoordinator = async () => {
    if (!canOperate || restarting) return;
    setRestarting(true);
    await interruptTurn({ environmentId, input: { threadId } });
    const res = await stopSession({ environmentId, input: { threadId } });
    setRestarting(false);
    if (res._tag === "Success") {
      toastManager.add({
        type: "success",
        title: gt`Coordinator session restarted`,
        description: gt`Your conversation and worker threads are preserved. Send your next message to start a fresh session.`,
      });
      props.onOpenChange(false);
    } else {
      toastManager.add({
        type: "error",
        title: gt`Could not restart Coordinator session`,
      });
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {props.project ? (
              <T>
                Project settings · <Var>{props.project.title}</Var>
              </T>
            ) : (
              <T>Project settings</T>
            )}
          </DialogTitle>
          <DialogDescription>
            <T>
              Configure Coordinator alerts, per-project Model Router overrides, schedules, and
              emergency controls without leaving this thread.
            </T>
          </DialogDescription>
        </DialogHeader>

        <div className="px-6 pt-1">
          <div
            role="tablist"
            aria-label={gt`Project settings sections`}
            className="grid grid-cols-5 rounded-lg bg-muted/50 p-0.5"
          >
            {(
              [
                { id: "general" as const, label: gt`General` },
                { id: "routing" as const, label: gt`Routing` },
                { id: "schedules" as const, label: gt`Schedules` },
                { id: "network" as const, label: gt`Remote & Links` },
                { id: "safety" as const, label: gt`Ops & Safety` },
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
                    "flex h-7 cursor-pointer items-center justify-center rounded-md px-2 font-medium text-xs transition-colors",
                    selected
                      ? "bg-background text-foreground shadow-2xs ring-1 ring-inset ring-border/60"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <DialogPanel className="max-h-[65vh]">
          {activeTab === "general" ? (
            <div className="flex flex-col gap-4">
              {props.project ? (
                <div className="flex flex-col gap-1 rounded-lg border border-border/60 bg-muted/20 p-3">
                  <span className="font-medium text-foreground text-xs">{props.project.title}</span>
                  <span className="truncate font-mono text-2xs text-muted-foreground">
                    {props.project.workspaceRoot}
                  </span>
                </div>
              ) : null}

              {projectKey !== null ? (
                <section className="flex flex-col gap-2">
                  <h3 className="font-medium text-foreground text-xs">
                    <T>Notification preset</T>
                  </h3>
                  <div className="flex flex-col gap-1">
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
                    ).map((option) => {
                      const active = notificationPreset === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => setNotificationPreset(projectKey, option.id)}
                          className={cn(
                            "flex w-full cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                            active
                              ? "border-primary/40 bg-primary/5"
                              : "border-border/60 bg-card/60 hover:bg-accent/50",
                          )}
                        >
                          <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                            {active ? (
                              <CheckIcon aria-hidden className="size-3.5 text-primary" />
                            ) : null}
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="font-medium text-xs text-foreground">
                              {option.label}
                            </span>
                            <span className="text-2xs text-muted-foreground">{option.detail}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {props.project ? (
                <div className="flex justify-end border-t border-border/50 pt-3">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      props.onOpenChange(false);
                      void navigate({
                        to: "/settings/projects",
                        search: {
                          project: `${environmentId}:${props.project!.id}`,
                          machine: undefined,
                        },
                      });
                    }}
                  >
                    <ExternalLinkIcon aria-hidden className="size-3" />
                    <T>Open full project settings</T>
                  </Button>
                </div>
              ) : null}
            </div>
          ) : activeTab === "routing" ? (
            <CoordinatorRoutingPolicyEditor
              environmentId={environmentId}
              projectId={projectId}
              providers={props.providers}
            />
          ) : activeTab === "schedules" ? (
            <div className="-mx-3 flex min-h-56 flex-col">
              <CoordinatorSchedulesTab environmentId={environmentId} projectId={projectId} />
            </div>
          ) : activeTab === "network" ? (
            <div className="flex flex-col gap-3">
              <CoordinatorRemotePoolSection environmentId={environmentId} projectId={projectId} />
              <CoordinatorCrossProjectSection
                environmentId={environmentId}
                projectId={projectId}
                cwd={props.project?.workspaceRoot ?? null}
              />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <CoordinatorCollaborationAndSafetySection
                threadRef={props.threadRef}
                projectId={projectId}
                projectThreadIds={projectThreadIds}
              />

              <div className="flex items-start gap-2.5 rounded-lg border border-border/60 bg-muted/20 p-3">
                <ShieldCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-medium text-foreground text-xs">
                    <T>Coordinator write guardrails active</T>
                  </span>
                  <p className="text-2xs text-muted-foreground leading-relaxed">
                    <T>
                      Claude Coordinators block Edit, Write, Bash, and native Agent tools. Codex
                      Coordinators run inside a read-only sandbox so all code edits happen inside
                      delegated worker threads.
                    </T>
                  </p>
                </div>
              </div>

              <div className="flex items-start justify-between gap-3 rounded-lg border border-warning/35 bg-warning/5 p-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-center gap-1.5 font-medium text-foreground text-xs">
                    <PauseCircleIcon aria-hidden className="size-3.5 text-warning" />
                    <T>Pause project</T>
                  </div>
                  <p className="text-2xs text-muted-foreground leading-relaxed">
                    <T>
                      Interrupts the Coordinator and <Var>{activeWorkerIds.length}</Var> active
                      worker(s), and pauses <Var>{enabledProjectSchedules.length}</Var> enabled
                      scheduled task(s).
                    </T>
                  </p>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!canOperate || pausing}
                  onClick={() => void handlePauseProject()}
                >
                  {pausing ? <T>Pausing…</T> : <T>Pause project</T>}
                </Button>
              </div>

              <div className="flex items-start justify-between gap-3 rounded-lg border border-border/65 bg-card/60 p-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-center gap-1.5 font-medium text-foreground text-xs">
                    <AlertTriangleIcon aria-hidden className="size-3.5 text-muted-foreground" />
                    <T>Restart Coordinator session</T>
                  </div>
                  <p className="text-2xs text-muted-foreground leading-relaxed">
                    <T>
                      Detaches and resets the Coordinator provider session to recover from stalled
                      turns or heavy compaction without losing your threads or chat history.
                    </T>
                  </p>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!canOperate || restarting}
                  onClick={() => void handleRestartCoordinator()}
                >
                  <RefreshCwIcon
                    aria-hidden
                    className={cn("size-3", restarting && "animate-spin")}
                  />
                  {restarting ? <T>Restarting…</T> : <T>Restart</T>}
                </Button>
              </div>
            </div>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
