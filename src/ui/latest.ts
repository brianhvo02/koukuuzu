/**
 * Guards async replies that can arrive out of order: each call begins a request and returns a
 * check that stays true only until the next request begins. A reply whose check is false is stale.
 */
export function latestOnly(): () => () => boolean {
  let current = 0;
  return () => {
    const id = ++current;
    return () => id === current;
  };
}
