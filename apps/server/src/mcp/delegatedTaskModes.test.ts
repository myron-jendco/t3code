import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { interactionModeRank, resolveInteractionMode } from "./delegatedTaskModes.ts";

describe("delegatedTaskModes coordinator handling", () => {
  it("ranks coordinator alongside default above plan", () => {
    expect(interactionModeRank("plan")).toBeLessThan(interactionModeRank("coordinator"));
    expect(interactionModeRank("coordinator")).toBe(interactionModeRank("default"));
  });

  it.effect(
    "resolves omitted or inherited child modes from a coordinator parent to default workers",
    () =>
      Effect.gen(function* () {
        expect(yield* resolveInteractionMode("coordinator", undefined)).toBe("default");
        expect(yield* resolveInteractionMode("coordinator", "inherit")).toBe("default");
      }),
  );

  it.effect("permits a coordinator parent to spawn explicit plan or default workers", () =>
    Effect.gen(function* () {
      expect(yield* resolveInteractionMode("coordinator", "plan")).toBe("plan");
      expect(yield* resolveInteractionMode("coordinator", "default")).toBe("default");
    }),
  );

  it.effect("blocks a plan parent from escalating to default or coordinator", () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(resolveInteractionMode("plan", "default"))).toMatchObject({
        code: "interaction_mode_escalation_denied",
      });
      expect(yield* Effect.flip(resolveInteractionMode("plan", "coordinator"))).toMatchObject({
        code: "interaction_mode_escalation_denied",
      });
    }),
  );
});
