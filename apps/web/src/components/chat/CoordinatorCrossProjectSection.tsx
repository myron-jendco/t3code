import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { CoordinatorCrossProjectAccess } from "@t3tools/contracts/settings";
import { T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon, MailIcon, RefreshCwIcon, SendIcon } from "lucide-react";
import { useState } from "react";

import { useProjects } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { useProjectFileQuery } from "../files/projectFilesQueryState";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

interface InboxMessageItem {
  readonly id: string;
  readonly fromProjectId: string;
  readonly fromProjectTitle: string;
  readonly subject: string;
  readonly body: string;
  readonly createdAt: string;
}

function parseInboxJson(raw: string | undefined): Array<InboxMessageItem> {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is InboxMessageItem =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as Record<string, unknown>).id === "string" &&
        typeof (item as Record<string, unknown>).subject === "string" &&
        typeof (item as Record<string, unknown>).body === "string",
    );
  } catch {
    return [];
  }
}

/**
 * Consent-gated cross-project read allowlist and project-to-project Coordinator inbox
 * (.t3/inbox/messages.json + t3_project_message_send).
 */
export function CoordinatorCrossProjectSection(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly cwd: string | null;
  readonly onSendCoordinatorPrompt?: ((prompt: string) => Promise<void> | void) | undefined;
}) {
  const gt = useGT();
  const cwd = props.cwd;
  const projectId = props.projectId;
  const canWriteSettings = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const serverSettings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const updateServerSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });

  const allProjects = useProjects();
  const siblingProjects = allProjects.filter(
    (candidate) =>
      candidate.environmentId === props.environmentId &&
      (projectId === null || candidate.id !== projectId),
  );

  const projectOverride =
    projectId !== null ? serverSettings?.projectSettingsOverrides[projectId] : undefined;
  const access: CoordinatorCrossProjectAccess =
    projectOverride?.coordinatorCrossProjectAccess ?? {};
  const allowInboxMessages = access.allowInboxMessages === true;
  const allowedIds = access.allowReadFromProjectIds ?? [];

  const inboxQuery = useProjectFileQuery(props.environmentId, cwd ?? "", ".t3/inbox/messages.json");
  const messages = parseInboxJson(inboxQuery.isFile ? inboxQuery.data?.contents : undefined);

  const [targetProjectId, setTargetProjectId] = useState<string>("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);

  const saveAccess = async (next: CoordinatorCrossProjectAccess) => {
    if (projectId === null || !canWriteSettings) return;
    const result = await updateServerSettings({
      environmentId: props.environmentId,
      input: {
        patch: {
          projectSettingsOverrides: {
            [projectId]: {
              ...projectOverride,
              coordinatorCrossProjectAccess: next,
            },
          },
        },
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not save cross-project settings`,
      });
    }
  };

  const toggleAllowedProject = (siblingId: ProjectId) => {
    const exists = allowedIds.includes(siblingId);
    const nextIds = exists
      ? allowedIds.filter((id) => id !== siblingId)
      : [...allowedIds, siblingId];
    void saveAccess({
      ...access,
      allowReadFromProjectIds: nextIds,
    });
  };

  const handleSendCrossProjectNote = async () => {
    if (!props.onSendCoordinatorPrompt || sending) return;
    const target = siblingProjects.find((item) => item.id === targetProjectId);
    if (!target || !subject.trim() || !body.trim()) return;
    setSending(true);
    let ok = false;
    try {
      await props.onSendCoordinatorPrompt(
        `Send a cross-project inbox message to project "${target.title}" (projectId: \`${target.id}\`) using \`t3_project_message_send\` with subject "${subject.trim()}" and body:\n\n${body.trim()}`,
      );
      ok = true;
    } catch {
      // Surfaced by session mutation pipeline.
    }
    if (ok) {
      setSubject("");
      setBody("");
      toastManager.add({
        type: "success",
        title: gt`Queued cross-project message`,
      });
    }
    setSending(false);
  };

  const editable = projectId !== null && canWriteSettings;

  return (
    <section
      data-coordinator-cross-project=""
      className="flex flex-col gap-3 rounded-lg border border-border/60 bg-muted/15 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <MailIcon aria-hidden className="size-3.5 text-primary" />
          <h3 className="font-medium text-foreground text-xs">
            <T>Cross-project access & inbox</T>
          </h3>
          <Badge variant="outline" size="sm">
            {messages.length}
          </Badge>
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => inboxQuery.refresh()}
          title={gt`Refresh inbox`}
        >
          <RefreshCwIcon aria-hidden className="size-3" />
        </Button>
      </div>

      <label className="flex items-start gap-2 rounded-md border border-border/50 bg-background/70 px-2.5 py-2 text-xs">
        <input
          type="checkbox"
          disabled={!editable}
          checked={allowInboxMessages}
          onChange={(event) =>
            void saveAccess({
              ...access,
              allowInboxMessages: event.currentTarget.checked,
            })
          }
          className="mt-0.5 rounded border-border"
        />
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-foreground">
            <T>Allow incoming cross-project messages</T>
          </span>
          <span className="text-2xs text-muted-foreground">
            <T>
              Lets sibling projects deliver contract updates and handoff notes into this project via
              t3_project_message_send.
            </T>
          </span>
        </div>
      </label>

      {siblingProjects.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-2xs font-medium text-muted-foreground">
            <T>Explicitly trusted sibling projects</T>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {siblingProjects.slice(0, 12).map((sibling) => {
              const checked = allowedIds.includes(sibling.id);
              return (
                <label
                  key={sibling.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background/70 px-2 py-1 text-2xs text-foreground"
                >
                  <input
                    type="checkbox"
                    disabled={!editable}
                    checked={checked}
                    onChange={() => toggleAllowedProject(sibling.id)}
                  />
                  <span className="max-w-36 truncate">{sibling.title}</span>
                </label>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <span className="text-2xs font-medium text-muted-foreground">
          <T>Incoming inbox messages</T>
        </span>
        {messages.length === 0 ? (
          <p className="rounded-md border border-dashed border-border/60 px-2.5 py-2 text-2xs text-muted-foreground">
            <T>No incoming cross-project messages yet.</T>
          </p>
        ) : (
          messages.slice(0, 10).map((msg) => (
            <div
              key={msg.id}
              className="flex flex-col gap-1 rounded-md border border-border/60 bg-background p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-foreground text-xs">{msg.subject}</span>
                <Badge variant="outline" size="sm" className="shrink-0">
                  {msg.fromProjectTitle}
                </Badge>
              </div>
              <p className="line-clamp-3 whitespace-pre-wrap text-2xs text-muted-foreground">
                {msg.body}
              </p>
              {props.onSendCoordinatorPrompt ? (
                <div className="mt-0.5 flex justify-end">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      void props.onSendCoordinatorPrompt?.(
                        `Act on this incoming cross-project message from "${msg.fromProjectTitle}" (${msg.subject}):\n\n${msg.body}`,
                      )
                    }
                  >
                    <ArrowUpRightIcon aria-hidden className="size-3" />
                    <T>Hand to Coordinator</T>
                  </Button>
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>

      {props.onSendCoordinatorPrompt && siblingProjects.length > 0 ? (
        <div className="flex flex-col gap-1.5 rounded-md border border-border/60 bg-background/80 p-2.5">
          <span className="text-2xs font-medium text-foreground">
            <T>Send note to another project</T>
          </span>
          <select
            aria-label={gt`Target project`}
            value={targetProjectId}
            onChange={(event) => setTargetProjectId(event.currentTarget.value)}
            className="h-7 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground focus:border-ring focus:outline-hidden"
          >
            <option value="">{gt`Choose target project...`}</option>
            {siblingProjects.map((sibling) => (
              <option key={sibling.id} value={sibling.id}>
                {sibling.title}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={subject}
            onChange={(event) => setSubject(event.currentTarget.value)}
            placeholder={gt`Subject (e.g., API contract updated)`}
            className="h-7 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground focus:border-ring focus:outline-hidden"
          />
          <textarea
            rows={2}
            value={body}
            onChange={(event) => setBody(event.currentTarget.value)}
            placeholder={gt`Summary of changes or requested follow-up...`}
            className="w-full rounded-md border border-border/60 bg-background p-2 text-xs text-foreground focus:border-ring focus:outline-hidden"
          />
          <div className="flex justify-end">
            <Button
              type="button"
              size="xs"
              disabled={sending || !targetProjectId || !subject.trim() || !body.trim()}
              onClick={() => void handleSendCrossProjectNote()}
            >
              <SendIcon aria-hidden className="size-3" />
              {sending ? <T>Sending...</T> : <T>Send note</T>}
            </Button>
          </div>
          {targetProjectId ? (
            <span className="text-3xs text-muted-foreground">
              <T>
                Requires incoming messages enabled on{" "}
                <Var>
                  {siblingProjects.find((p) => p.id === targetProjectId)?.title ?? targetProjectId}
                </Var>
                .
              </T>
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
