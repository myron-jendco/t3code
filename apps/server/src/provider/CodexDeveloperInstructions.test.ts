import * as NodeAssert from "node:assert/strict";
import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  it("keeps every entry within Codex's per-entry cap with browser and device tools", () => {
    const context = buildCodexAdditionalContext(
      { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
      { browser: true, device: true },
    );

    for (const [key, entry] of Object.entries(context)) {
      // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
      const bytes = Buffer.byteLength(entry.value, "utf8");
      const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
      NodeAssert.ok(
        bytes <= limit,
        `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
      );
    }
  });

  it("includes model-router coordinator sections within Codex's per-entry cap", () => {
    const context = buildCodexAdditionalContext(
      { model: "gpt-6.2-sol", reasoningEffort: "medium" },
      { browser: true, device: true, coordinatorMode: true },
    );

    NodeAssert.ok(context.t3_code_coordinator_01?.value.includes("Project coordinator"));
    NodeAssert.ok(context.t3_code_coordinator_02?.value.includes("claude-opus-5-6"));
    NodeAssert.ok(
      context.t3_code_orchestration_01?.value.includes(
        "Use `delegate_task` for subagents, including when the child uses your provider and model.",
      ),
    );
    for (const [key, entry] of Object.entries(context)) {
      const bytes = Buffer.byteLength(entry.value, "utf8");
      const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
      NodeAssert.ok(
        bytes <= limit,
        `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes`,
      );
    }
  });
});
