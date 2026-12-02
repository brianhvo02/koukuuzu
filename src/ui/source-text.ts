// The strip's note on where a plan came from.

/** Each briefing source's own name, for the strip and the Brief view. */
export const SOURCE_LABELS: Record<'simbrief' | 'kouro', string> = {simbrief: 'SimBrief', kouro: 'Kouro'};

/** A briefing's source as the strip and the Brief view name it. */
export function briefingSource(source: {kind: 'simbrief' | 'kouro'; generatedAt?: number}): {label: string; at?: number} {
  return {label: SOURCE_LABELS[source.kind], at: source.generatedAt};
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "SimBrief · 18 Nov 0724Z": the label, then the day and UTC time when known. */
export function sourceText(source: {label: string; at?: number}): string {
  if (source.at === undefined) return source.label;
  const d = new Date(source.at);
  const hhmm = `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return `${source.label} · ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${hhmm}Z`;
}
