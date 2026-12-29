import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  CoordinatorRemoteRoutingPreference,
  CoordinatorRemoteWorkerPolicy,
} from "@t3tools/contracts/settings";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { ExternalLinkIcon, LaptopIcon, ServerIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { peerLinkEnvironment, useLinkedEnvironments } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

const ROUTING_PREFERENCES: ReadonlyArray<CoordinatorRemoteRoutingPreference> = [
  "local_only",
  "prefer_local",
  "heavy_to_remote",
  "prefer_remote",
];

const OFFLOAD_TAG_PRESETS = [
  "heavy_builds",
  "long_tests",
  "background_sweeps",
  "docker_ci",
] as const;

/**
 * Exposes T3's linked peer environments inside Coordinator mode so users can route heavy or
 * laptop-closed background worker threads to remote machines without vendor lock-in.
 */
export function CoordinatorRemotePoolSection(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const canWriteSettings = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const serverSettings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const updateServerSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });

  const linkedMap = useLinkedEnvironments(props.environmentId);
  const linksQuery = useEnvironmentQuery(
    peerLinkEnvironment.list({ environmentId: props.environmentId, input: {} }),
    m,
  );
  const peerLinks = linksQuery.data?.links ?? [];

  const projectOverride =
    props.projectId !== null
      ? serverSettings?.projectSettingsOverrides[props.projectId]
      : undefined;
  const policy: CoordinatorRemoteWorkerPolicy =
    projectOverride?.coordinatorRemoteWorkerPolicy ?? {};
  const routingPreference: CoordinatorRemoteRoutingPreference =
    policy.routingPreference ?? "prefer_local";
  const offloadTags = policy.offloadTags ?? [];

  const savePolicy = async (next: CoordinatorRemoteWorkerPolicy) => {
    if (props.projectId === null || !canWriteSettings) return;
    const result = await updateServerSettings({
      environmentId: props.environmentId,
      input: {
        patch: {
          projectSettingsOverrides: {
            [props.projectId]: {
              ...projectOverride,
              coordinatorRemoteWorkerPolicy: next,
            },
          },
        },
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not save remote worker pool settings`,
      });
    }
  };

  const toggleOffloadTag = (tag: string) => {
    const exists = offloadTags.includes(tag);
    const nextTags = exists ? offloadTags.filter((item) => item !== tag) : [...offloadTags, tag];
    void savePolicy({
      ...policy,
      offloadTags: nextTags,
    });
  };

  const peerRows =
    peerLinks.length > 0
      ? peerLinks.map((link) => ({
          environmentId: link.environmentId,
          label: link.label,
          status: link.status,
          access: link.access,
        }))
      : Array.from(linkedMap.entries()).map(([environmentId, label]) => ({
          environmentId,
          label,
          status: "reachable" as const,
          access: "full-access" as const,
        }));

  const editable = props.projectId !== null && canWriteSettings;

  return (
    <section
      data-coordinator-remote-pool=""
      className="flex flex-col gap-2.5 rounded-lg border border-border/60 bg-muted/15 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <ServerIcon aria-hidden className="size-3.5 text-primary" />
          <h3 className="font-medium text-foreground text-xs">
            <T>Multi-machine remote worker pool</T>
          </h3>
          <Badge variant="outline" size="sm">
            {peerRows.length + 1}
          </Badge>
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => void navigate({ to: "/settings" })}
        >
          <ExternalLinkIcon aria-hidden className="size-3" />
          <T>Pair machine</T>
        </Button>
      </div>

      <p className="text-2xs text-muted-foreground leading-snug">
        <T>
          Route heavy builds or laptop-closed background tasks to linked peer machines via
          target.environmentId.
        </T>
      </p>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-background/70 px-2.5 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <LaptopIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium text-foreground text-xs">
              <T>This machine (local)</T>
            </span>
          </div>
          <Badge variant="outline" size="sm">
            <T>Online</T>
          </Badge>
        </div>

        {peerRows.length === 0 ? (
          <p className="rounded-md border border-dashed border-border/60 px-2.5 py-2 text-2xs text-muted-foreground">
            <T>
              No linked remote machines yet. Enable Settings -&gt; Labs -&gt; Linked environments to
              pair a VPS, desktop, or cloud host.
            </T>
          </p>
        ) : (
          peerRows.map((peer) => (
            <div
              key={peer.environmentId}
              className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-background/70 px-2.5 py-1.5"
            >
              <div className="flex min-w-0 items-center gap-2">
                <ServerIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground text-xs">{peer.label}</div>
                  <div className="truncate font-mono text-3xs text-muted-foreground">
                    {peer.environmentId}
                  </div>
                </div>
              </div>
              <Badge
                variant={peer.status === "reachable" ? "outline" : "destructive"}
                size="sm"
                className="shrink-0"
              >
                <span className="capitalize">{peer.status}</span>
              </Badge>
            </div>
          ))
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-2xs text-muted-foreground">
          <span>
            <T>Execution routing</T>
          </span>
          <select
            disabled={!editable}
            value={routingPreference}
            onChange={(event) =>
              void savePolicy({
                ...policy,
                routingPreference: event.currentTarget.value as CoordinatorRemoteRoutingPreference,
              })
            }
            className="h-7 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground focus:border-ring focus:outline-hidden disabled:opacity-60"
          >
            {ROUTING_PREFERENCES.map((mode) => (
              <option key={mode} value={mode}>
                {mode === "local_only"
                  ? gt`Local only`
                  : mode === "prefer_local"
                    ? gt`Prefer local`
                    : mode === "heavy_to_remote"
                      ? gt`Offload heavy & background to remote`
                      : gt`Prefer remote machines`}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-2xs text-muted-foreground">
          <span>
            <T>Preferred remote host</T>
          </span>
          <select
            disabled={!editable || peerRows.length === 0}
            value={policy.preferredEnvironmentId ?? ""}
            onChange={(event) => {
              const raw = event.currentTarget.value;
              void savePolicy({
                ...policy,
                preferredEnvironmentId: raw === "" ? null : (raw as EnvironmentId),
              });
            }}
            className="h-7 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground focus:border-ring focus:outline-hidden disabled:opacity-60"
          >
            <option value="">{gt`Auto-select reachable peer`}</option>
            {peerRows.map((peer) => (
              <option key={peer.environmentId} value={peer.environmentId}>
                {peer.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-2xs text-muted-foreground">
          <T>Auto-offload categories</T>
        </span>
        <div className="flex flex-wrap gap-1">
          {OFFLOAD_TAG_PRESETS.map((tag) => {
            const active = offloadTags.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                disabled={!editable}
                onClick={() => toggleOffloadTag(tag)}
                className={cn(
                  "rounded-md border px-2 py-0.5 font-mono text-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-60",
                  active
                    ? "border-primary/60 bg-primary/15 text-foreground"
                    : "border-border/60 bg-background/70 text-muted-foreground hover:text-foreground",
                )}
              >
                <Var>{tag}</Var>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
