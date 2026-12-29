import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { formatTokens, formatUsd, makeWindow } from "@t3tools/shared/usageFormat";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BarChart3Icon, ExternalLinkIcon } from "lucide-react";

import { useUsage } from "~/state/usage";
import { RefreshIcon } from "../ui/refresh-icon";

/**
 * Compact 30-day usage & cost rollup inside the Coordinator Routing tab so users can see
 * live Model Router token and cost distribution across Claude, OpenAI, and Gemini models.
 */
export function CoordinatorUsageSection(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const window = makeWindow(30);
  const selectedIds = new Set<EnvironmentId>([props.environmentId]);
  const usage = useUsage(window, selectedIds);
  const merged = usage.shown?.merged ?? usage.merged;

  const topModels = [...merged.models]
    .sort((left, right) => right.totalTokens - left.totalTokens)
    .slice(0, 5);
  const maxTokens = topModels[0]?.totalTokens ?? 0;

  return (
    <section data-coordinator-usage-section="" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <BarChart3Icon aria-hidden className="size-3.5 text-muted-foreground" />
          <h3 className="font-medium text-foreground text-xs">
            <T>Usage & spend (30d)</T>
          </h3>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={gt`Refresh`}
            disabled={usage.isPending}
            onClick={() => void usage.refresh(window)}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <RefreshIcon className="size-3" refreshing={usage.isPending} />
          </button>
          <button
            type="button"
            onClick={() => void navigate({ to: "/usage" })}
            className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <T>Usage</T>
            <ExternalLinkIcon aria-hidden className="size-2.5" />
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-border/60 bg-muted/20 p-2.5">
        <div className="grid grid-cols-3 gap-2 border-b border-border/50 pb-2 text-2xs">
          <div className="flex flex-col">
            <span className="text-muted-foreground">
              <T>Tokens</T>
            </span>
            <span className="font-medium font-mono text-foreground text-xs tabular-nums">
              {formatTokens(merged.totalTokens)}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="text-muted-foreground">
              <T>Est. cost</T>
            </span>
            <span className="font-medium font-mono text-foreground text-xs tabular-nums">
              {formatUsd(merged.costUsd)}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="text-muted-foreground">
              <T>Cache read</T>
            </span>
            <span className="font-medium font-mono text-foreground text-xs tabular-nums">
              {formatTokens(merged.cachedInputTokens)}
            </span>
          </div>
        </div>

        {topModels.length === 0 ? (
          <p className="pt-2 text-2xs text-muted-foreground">
            {usage.isPending ? <T>Loading usage…</T> : <T>No model usage recorded yet.</T>}
          </p>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {topModels.map((entry) => {
              const pct =
                maxTokens > 0 ? Math.max(4, Math.round((entry.totalTokens / maxTokens) * 100)) : 0;
              return (
                <div key={`${entry.provider}:${entry.model}`} className="flex flex-col gap-0.5">
                  <div className="flex items-baseline justify-between gap-2 text-2xs">
                    <span className="min-w-0 truncate font-medium text-foreground/90">
                      {entry.model}
                    </span>
                    <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                      {`${formatTokens(entry.totalTokens)} · ${formatUsd(entry.costUsd)}`}
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary/70"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
