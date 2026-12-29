import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { reportedScheduledRunStatus, type ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { CalendarClockIcon, PlayIcon, Settings2Icon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";

import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";

const STATUS_DOT_CLASS: Record<ReturnType<typeof reportedScheduledRunStatus>, string> = {
  never: "bg-muted-foreground/40",
  running: "bg-info",
  queued: "bg-warning",
  succeeded: "bg-success",
  failed: "bg-destructive",
};

/**
 * Project-scoped Scheduled Tasks tab inside the Coordinator overview pane, wiring directly to
 * T3 Code's built-in ScheduledTaskService (cron, interval, fixed-time, and webhook tasks).
 */
export function CoordinatorSchedulesTab(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const canOperate = useAtomValue(
    serverEnvironment.runScheduledTaskNow.permissionAtom(props.environmentId),
  );
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
    m,
  );
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "coordinator schedule toggle",
  });
  const runTaskNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "coordinator schedule run now",
  });
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const projectTasks = (tasksQuery.data?.tasks ?? []).filter(
    (task) => props.projectId !== null && task.projectId === props.projectId,
  );

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  const toggleEnabled = async (task: ScheduledTask, enabled: boolean) => {
    if (
      busyTaskId !== null ||
      !readEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusyTaskId(task.id);
    const result = await setTaskEnabled({
      environmentId: props.environmentId,
      input: { id: task.id, enabled },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(
        enabled ? gt`Could not resume automation` : gt`Could not pause automation`,
        squashAtomCommandFailure(result),
      );
    }
  };

  const handleRunNow = async (task: ScheduledTask) => {
    if (
      busyTaskId !== null ||
      !readEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusyTaskId(task.id);
    const result = await runTaskNow({
      environmentId: props.environmentId,
      input: { id: task.id },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt`Could not run automation`, squashAtomCommandFailure(result));
    } else if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: gt`Started scheduled task`,
        description: task.title,
      });
    }
  };

  const openSchedulesSettings = () => {
    void navigate({ to: "/settings/scheduled-tasks" });
  };

  if (tasksQuery.isPending && projectTasks.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <Spinner size="sm" />
        <p className="text-muted-foreground text-xs">
          <T>Loading scheduled tasks…</T>
        </p>
      </div>
    );
  }

  if (projectTasks.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center">
        <CalendarClockIcon aria-hidden className="size-5 text-muted-foreground/60" />
        <p className="font-medium text-foreground text-xs">
          <T>No scheduled tasks for this project</T>
        </p>
        <p className="max-w-56 text-muted-foreground text-2xs leading-relaxed">
          <T>
            Ask the Coordinator to schedule recurring work or configure cron and webhook automations
            in Settings.
          </T>
        </p>
        <Button type="button" size="xs" variant="outline" onClick={openSchedulesSettings}>
          <Settings2Icon aria-hidden className="size-3" />
          <T>Scheduled tasks</T>
        </Button>
      </div>
    );
  }

  return (
    <ScrollArea scrollFade className="min-h-0 flex-1">
      <div className="flex flex-col gap-2.5 p-3">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="font-medium text-2xs text-muted-foreground">
            <T>Project schedules</T>
          </span>
          <button
            type="button"
            onClick={openSchedulesSettings}
            className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Settings2Icon aria-hidden className="size-3" />
            <T>Manage</T>
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          {projectTasks.map((task) => {
            const status = reportedScheduledRunStatus(task);
            const isBusy = busyTaskId === task.id;
            return (
              <div
                key={task.id}
                data-coordinator-schedule-row={task.id}
                className="flex flex-col gap-1.5 rounded-lg border border-border/65 bg-card/70 px-3 py-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden
                      className={cn("size-2 shrink-0 rounded-full", STATUS_DOT_CLASS[status])}
                    />
                    <span
                      className="truncate font-medium text-foreground text-xs"
                      dir={textDirection(task.title)}
                    >
                      {task.title}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {canOperate ? (
                      <>
                        <Button
                          type="button"
                          size="icon-micro"
                          variant="ghost-muted"
                          aria-label={gt`Run now`}
                          disabled={isBusy}
                          onClick={() => void handleRunNow(task)}
                        >
                          <PlayIcon aria-hidden className="size-3" />
                        </Button>
                        <Switch
                          checked={task.enabled}
                          disabled={isBusy}
                          aria-label={task.title}
                          onCheckedChange={(checked) => void toggleEnabled(task, checked)}
                        />
                      </>
                    ) : null}
                  </div>
                </div>
                <p className="text-2xs text-muted-foreground leading-snug">
                  {scheduleLabel(task.schedule, timestampFormat, undefined, task.nextRunAt, m)}
                  {task.enabled && task.nextRunAt !== null ? (
                    <>
                      {" · "}
                      <T>
                        next <ScheduledRelativeLabel value={task.nextRunAt} />
                      </T>
                    </>
                  ) : !task.enabled ? (
                    <>
                      {" · "}
                      <T context="automation state">paused</T>
                    </>
                  ) : null}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </ScrollArea>
  );
}
