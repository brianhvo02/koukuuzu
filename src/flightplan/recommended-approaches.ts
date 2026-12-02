// The approach charts a flight plan points to: the plan's own approach (its CIFP-style name, like I28L
// or R28RY, matched to a chart by type and runway), then the other approaches to the arrival runway.

import type {ChartRecord} from '../catalog/catalog.ts';
import {procServesRunway} from './approaches.ts';

/** A CIFP approach name taken apart: the type letter, the runway ("28R"), the variant letter (Y, Z) when it has one. */
export function approachNameParts(name: string): {type: string; runway: string; variant: string | undefined} | null {
  const m = /^([A-Z])(\d{2}[LRC]?)-?([A-Z])?$/.exec(name.trim().toUpperCase());
  return m ? {type: m[1]!, runway: m[2]!, variant: m[3]} : null;
}

const hasDme = (title: string) => /\bDME\b|VOR\/DME|NDB\/DME/.test(title);

/** What a chart title says for each CIFP type letter; letters not listed (GLS, SDF, ...) find no chart. */
const TYPE_MATCH: Record<string, (title: string) => boolean> = {
  I: (t) => /\bILS\b/.test(t),
  L: (t) => /\bLOC\b/.test(t),
  R: (t) => /RNAV|RNP|GPS/.test(t),
  H: (t) => /RNAV|RNP|GPS/.test(t),
  P: (t) => /RNAV|RNP|GPS/.test(t),
  V: (t) => /\bVOR\b/.test(t) && !hasDme(t),
  D: (t) => /\bVOR\b/.test(t) && hasDme(t),
  N: (t) => /\bNDB\b/.test(t) && !hasDme(t),
  Q: (t) => /\bNDB\b/.test(t) && hasDme(t),
  X: (t) => /\bLDA\b/.test(t),
};

/** A single-letter token in a title (the Y in "RNAV (GPS) Y RWY 28R"): the approach's variant. A title without one has none. */
const titleVariant = (title: string): string | undefined => title.split(/[^A-Z0-9]+/).find((t) => /^[XYZ]$/.test(t));

/** Whether a chart is the plan's approach: the type, the runway and, when both name one, the variant agree. */
function isPlanApproach(chart: ChartRecord, parts: NonNullable<ReturnType<typeof approachNameParts>>): boolean {
  const title = chart.procId.toUpperCase();
  if (!TYPE_MATCH[parts.type]?.(title) || !procServesRunway(title, parts.runway)) return false;
  const variant = titleVariant(title);
  return !variant || !parts.variant || variant === parts.variant;
}

/**
 * The approach charts to recommend for a plan, in order: the plan's own approach, then the others that
 * serve the arrival runway (the STAR's, else the plan's, else the approach's own). `charts` are the
 * destination's approach charts, in catalog order. Nothing guessed: an approach with no matching chart stars none.
 */
export function recommendedApproaches(charts: readonly ChartRecord[], plan: {approach?: {name: string}; star?: {name?: string; runway?: string}; arrivalRunway?: string}): ChartRecord[] {
  const parts = plan.approach ? approachNameParts(plan.approach.name) : null;
  const own = parts ? charts.filter((c) => isPlanApproach(c, parts)) : [];
  const runway = plan.star?.runway ?? plan.arrivalRunway ?? parts?.runway;
  const onRunway = runway ? charts.filter((c) => !own.includes(c) && procServesRunway(c.procId, runway)) : [];
  return [...own, ...onRunway];
}

/** The charts with the recommended ones first, in their order, and the rest as they were. */
export function recommendedFirst(charts: readonly ChartRecord[], recommended: readonly ChartRecord[]): ChartRecord[] {
  const keys = new Set(recommended.map((c) => c.fileName));
  return [...recommended.filter((r) => charts.includes(r)), ...charts.filter((c) => !keys.has(c.fileName))];
}
