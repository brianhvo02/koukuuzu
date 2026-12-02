// Which navigation-database cycle to use. A Jeppesen folder can hold several (C2E4/Data1,
// C2E4/Data2, J3N4), each with a J3N.xml giving its dates.

export interface NavCycle {
  /** ISO dates. */
  effective: string;
  expires: string;
  /** Year and cycle number, e.g. "2611". */
  cycle: string;
}

export function parseCycleXml(xml: string): NavCycle | undefined {
  const tag = (name: string) => new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(xml)?.[1];
  const effective = tag('Effective');
  const expires = tag('Expiration');
  if (!effective || !expires || !/^\d{8}$/.test(effective) || !/^\d{8}$/.test(expires)) return undefined;
  const iso = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const year = tag('DataCycleYear') ?? effective.slice(0, 4);
  const number = (tag('DataCycle') ?? '').padStart(2, '0');
  return {effective: iso(effective), expires: iso(expires), cycle: `${year.slice(2)}${number}`};
}

/** The cycle in effect on `today`; else the newest that has started; else the newest. */
export function chooseCycle<T extends NavCycle>(cycles: readonly T[], today: string): T | undefined {
  const newest = [...cycles].sort((a, b) => (a.effective < b.effective ? 1 : -1));
  return newest.find((c) => c.effective <= today && today <= c.expires) ?? newest.find((c) => c.effective <= today) ?? newest[0];
}
