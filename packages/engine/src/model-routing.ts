/**
 * Per-stage model routing for workflows.
 * Allows different phases to use different models.
 *
 * It also says which harness a model spec routes to. A spec is `harness/model`, a bare model,
 * which runs on Claude Code, or a harness alone, which runs that harness's own default model.
 * Nothing here does I/O, so the protocol's rule modules read it too.
 */

import type { HarnessId } from "@sous-run/harnesses";

export const HARNESSES = ["claude", "codex"] as const satisfies readonly HarnessId[];

export const isHarness = (value: unknown): value is HarnessId => typeof value === "string" && (HARNESSES as readonly string[]).includes(value);

/** The spec with its harness, such as claude/haiku, for the step's record. */
export function withHarness(harness: HarnessId, id: string): string {
  return isHarness(id.split("/")[0]!.toLowerCase()) ? id : `${harness}/${id}`;
}

/** The harness a model spec routes to. */
export function routeHarness(spec: string | undefined): HarnessId | undefined {
  if (spec === undefined) return undefined;
  const first = spec.split("/")[0]!.toLowerCase();
  return isHarness(first) ? first : "claude";
}

/**
 * The model a harness takes: the spec without its harness. A harness alone gives none. An agent
 * file whose model names its harness, such as `model: claude/haiku`, gives the spec
 * claude/claude/haiku, which the journal and the run record keep, so the harness is dropped twice.
 */
export function stepModel(spec: string | undefined): string | undefined {
  if (!spec) return undefined;
  const [first, ...rest] = spec.split("/");
  if (!isHarness(first!.toLowerCase())) return spec;
  const model = rest[0]?.toLowerCase() === first!.toLowerCase() ? rest.slice(1) : rest;
  return model.length ? model.join("/") : undefined;
}

export interface ModelRoute {
  /** Phase title for an exact, case-sensitive match. */
  phasePattern: string;
  /** Model to use for this phase. */
  model: string;
}

export interface ModelRoutingConfig {
  /** Default model for all phases. */
  defaultModel?: string;
  /** Per-phase model overrides. */
  routes: ModelRoute[];
}

/**
 * Resolve which model to use for a given phase.
 */
export function resolveModelForPhase(phase: string | undefined, config: ModelRoutingConfig): string | undefined {
  if (!phase || !config.routes.length) {
    return config.defaultModel;
  }

  for (const route of config.routes) {
    if (phase === route.phasePattern) {
      // Exact, case-sensitive match — phase titles are author-controlled literals,
      // so fuzzy substring/regex matching only caused mis-routes (e.g. "analyze"
      // matching "analyze-deep" or vice-versa).
      return route.model;
    }
  }

  return config.defaultModel;
}

/**
 * Parse model routing from workflow meta: per-phase models from meta.phases[].model
 * and a top-level default from meta.model (used when no phase route matches).
 */
export function parseModelRoutingFromMeta(
  phases?: Array<{ title: string; model?: string }>,
  defaultModel?: string,
): ModelRoutingConfig {
  const routes: ModelRoute[] = [];

  if (phases) {
    for (const phase of phases) {
      if (phase.model) {
        routes.push({
          phasePattern: phase.title,
          model: phase.model,
        });
      }
    }
  }

  return { defaultModel, routes };
}
