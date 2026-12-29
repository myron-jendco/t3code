import { useAtomValue } from "@effect/atom-react";
import { MODEL_ROUTER_V2_ROWS } from "@t3tools/client-runtime/state/coordinator-overview";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import type {
  CoordinatorRoutingPolicy,
  CoordinatorRoutingRowOverride,
} from "@t3tools/contracts/settings";
import { T, useGT, useMessages } from "gt-react";
import { RotateCcwIcon, SlidersHorizontalIcon } from "lucide-react";

import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

const EFFORT_OPTIONS = ["low", "medium", "high"] as const;
const RUNTIME_MODE_OPTIONS: ReadonlyArray<RuntimeMode> = [
  "full-access",
  "auto-accept-edits",
  "approval-required",
];

function normalizePolicy(policy: CoordinatorRoutingPolicy): CoordinatorRoutingPolicy {
  const cleanedRows: Record<string, CoordinatorRoutingRowOverride> = {};
  for (const [key, entry] of Object.entries(policy.rowOverrides ?? {})) {
    const model = entry.model?.trim();
    const effort = entry.effort;
    if ((model && model.length > 0) || effort !== undefined) {
      cleanedRows[key] = {
        ...(model && model.length > 0 ? { model } : {}),
        ...(effort !== undefined ? { effort } : {}),
      };
    }
  }
  return {
    ...(Object.keys(cleanedRows).length > 0 ? { rowOverrides: cleanedRows } : {}),
    ...(policy.maxParallelWorkers !== undefined
      ? { maxParallelWorkers: policy.maxParallelWorkers }
      : {}),
    ...(policy.defaultWorkerRuntimeMode !== undefined
      ? { defaultWorkerRuntimeMode: policy.defaultWorkerRuntimeMode }
      : {}),
    ...(policy.monthlySpendBudgetUsd !== undefined
      ? { monthlySpendBudgetUsd: policy.monthlySpendBudgetUsd }
      : {}),
  };
}

/**
 * Editable per-project Model Router v2 policy persisted via server projectSettingsOverrides and
 * injected into Coordinator and depth-1 workstream prompts as <coordinator_project_policy>.
 */
export function CoordinatorRoutingPolicyEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const canWriteSettings = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const serverSettings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const updateServerSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });

  const projectOverride =
    props.projectId !== null
      ? serverSettings?.projectSettingsOverrides[props.projectId]
      : undefined;
  const policy: CoordinatorRoutingPolicy = projectOverride?.coordinatorRoutingPolicy ?? {};

  const availableModels: Array<{ readonly slug: string; readonly label: string }> = [];
  const seenSlugs = new Set<string>();
  for (const provider of props.providers ?? []) {
    if (!provider.enabled || provider.status === "disabled") continue;
    for (const model of provider.models) {
      if (seenSlugs.has(model.slug)) continue;
      seenSlugs.add(model.slug);
      availableModels.push({
        slug: model.slug,
        label:
          model.name && model.name !== model.slug ? `${model.name} (${model.slug})` : model.slug,
      });
    }
  }

  const hasCustomizations =
    Object.keys(policy.rowOverrides ?? {}).length > 0 ||
    policy.maxParallelWorkers !== undefined ||
    policy.defaultWorkerRuntimeMode !== undefined ||
    policy.monthlySpendBudgetUsd !== undefined;

  const savePolicy = async (nextRaw: CoordinatorRoutingPolicy) => {
    if (props.projectId === null || !canWriteSettings) return;
    const next = normalizePolicy(nextRaw);
    const result = await updateServerSettings({
      environmentId: props.environmentId,
      input: {
        patch: {
          projectSettingsOverrides: {
            [props.projectId]: {
              ...projectOverride,
              coordinatorRoutingPolicy: next,
            },
          },
        },
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not save routing policy`,
      });
    }
  };

  const updateRowOverride = (
    rowNumber: number,
    patch: Partial<{ readonly model: string; readonly effort: "low" | "medium" | "high" | "" }>,
  ) => {
    const key = String(rowNumber);
    const existing = policy.rowOverrides?.[key] ?? {};
    const nextModel = patch.model !== undefined ? patch.model : (existing.model ?? "");
    const nextEffort = patch.effort !== undefined ? patch.effort : (existing.effort ?? "");
    const nextOverrides: Record<string, CoordinatorRoutingRowOverride> = {
      ...policy.rowOverrides,
    };
    if (nextModel.trim().length === 0 && nextEffort === "") {
      delete nextOverrides[key];
    } else {
      nextOverrides[key] = {
        ...(nextModel.trim().length > 0 ? { model: nextModel.trim() } : {}),
        ...(nextEffort !== "" ? { effort: nextEffort } : {}),
      };
    }
    void savePolicy({
      ...policy,
      rowOverrides: nextOverrides,
    });
  };

  const canEdit = props.projectId !== null && canWriteSettings;
  // Keep atom subscribed to permission changes cleanly.
  const hasPermission = useAtomValue(
    serverEnvironment.updateSettings.permissionAtom(props.environmentId),
  );
  const editable = canEdit && hasPermission;

  return (
    <section data-coordinator-routing-policy="" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <SlidersHorizontalIcon aria-hidden className="size-3.5 text-muted-foreground" />
          <h3 className="font-medium text-foreground text-xs">
            <T>Project routing overrides</T>
          </h3>
        </div>
        {hasCustomizations && editable ? (
          <Button type="button" size="xs" variant="ghost" onClick={() => void savePolicy({})}>
            <RotateCcwIcon aria-hidden className="size-3" />
            <T>Reset defaults</T>
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-2 rounded-lg border border-border/60 bg-muted/15 p-2.5 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-2xs text-muted-foreground">
          <span>
            <T>Max parallel workers</T>
          </span>
          <input
            type="number"
            min={1}
            max={16}
            disabled={!editable}
            placeholder={gt`Default`}
            value={policy.maxParallelWorkers ?? ""}
            onChange={(event) => {
              const raw = event.currentTarget.value.trim();
              const parsed = raw === "" ? undefined : Math.min(16, Math.max(1, Number(raw)));
              const next: CoordinatorRoutingPolicy = {
                ...policy,
              };
              if (parsed !== undefined && Number.isInteger(parsed)) {
                void savePolicy({ ...next, maxParallelWorkers: parsed });
              } else if (raw === "") {
                const { maxParallelWorkers: _drop, ...rest } = next;
                void savePolicy(rest);
              }
            }}
            className="h-7 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground focus:border-ring focus:outline-hidden disabled:opacity-60"
          />
        </label>

        <label className="flex flex-col gap-1 text-2xs text-muted-foreground">
          <span>
            <T>Worker permissions</T>
          </span>
          <select
            disabled={!editable}
            value={policy.defaultWorkerRuntimeMode ?? ""}
            onChange={(event) => {
              const raw = event.currentTarget.value;
              if (raw === "") {
                const { defaultWorkerRuntimeMode: _drop, ...rest } = policy;
                void savePolicy(rest);
              } else {
                void savePolicy({
                  ...policy,
                  defaultWorkerRuntimeMode: raw as RuntimeMode,
                });
              }
            }}
            className="h-7 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground focus:border-ring focus:outline-hidden disabled:opacity-60"
          >
            <option value="">{gt`Inherit coordinator`}</option>
            {RUNTIME_MODE_OPTIONS.map((mode) => (
              <option key={mode} value={mode}>
                {mode === "full-access"
                  ? gt`Full access`
                  : mode === "auto-accept-edits"
                    ? gt`Auto-accept edits`
                    : gt`Approval required`}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-2xs text-muted-foreground">
          <span>
            <T>Monthly budget (USD)</T>
          </span>
          <input
            type="number"
            min={0}
            step={5}
            disabled={!editable}
            placeholder={gt`No cap`}
            value={policy.monthlySpendBudgetUsd ?? ""}
            onChange={(event) => {
              const raw = event.currentTarget.value.trim();
              if (raw === "") {
                const { monthlySpendBudgetUsd: _drop, ...rest } = policy;
                void savePolicy(rest);
                return;
              }
              const parsed = Number(raw);
              if (Number.isFinite(parsed) && parsed >= 0) {
                void savePolicy({ ...policy, monthlySpendBudgetUsd: parsed });
              }
            }}
            className="h-7 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground focus:border-ring focus:outline-hidden disabled:opacity-60"
          />
        </label>
      </div>

      <div className="divide-y divide-border/50 rounded-lg border border-border/60 bg-muted/15">
        {MODEL_ROUTER_V2_ROWS.map((item) => {
          const override = policy.rowOverrides?.[String(item.row)];
          const isOverridden = override !== undefined;
          return (
            <div key={item.row} className="flex flex-col gap-1.5 px-3 py-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium text-foreground text-xs">
                  {`${item.row}. ${item.displayName}`}
                </span>
                <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                  {isOverridden ? gt`Custom` : item.startEffort}
                </span>
              </div>
              <p className="text-2xs text-muted-foreground leading-snug">{m(item.work)}</p>
              {editable ? (
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  <select
                    aria-label={gt`Model override for row ${{ row: item.row }}`}
                    value={override?.model ?? ""}
                    onChange={(event) =>
                      updateRowOverride(item.row, { model: event.currentTarget.value })
                    }
                    className="h-6.5 min-w-0 flex-1 rounded-md border border-border/60 bg-background px-1.5 text-2xs text-foreground focus:border-ring focus:outline-hidden"
                  >
                    <option value="">{gt`Default (${{ model: item.displayName }})`}</option>
                    {override?.model && !seenSlugs.has(override.model) ? (
                      <option value={override.model}>{override.model}</option>
                    ) : null}
                    {availableModels.map((candidate) => (
                      <option key={candidate.slug} value={candidate.slug}>
                        {candidate.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={gt`Effort override for row ${{ row: item.row }}`}
                    value={override?.effort ?? ""}
                    onChange={(event) =>
                      updateRowOverride(item.row, {
                        effort: event.currentTarget.value as "low" | "medium" | "high" | "",
                      })
                    }
                    className="h-6.5 w-24 shrink-0 rounded-md border border-border/60 bg-background px-1.5 text-2xs text-foreground focus:border-ring focus:outline-hidden"
                  >
                    <option value="">{gt`Effort: auto`}</option>
                    {EFFORT_OPTIONS.map((level) => (
                      <option key={level} value={level}>
                        {level}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
