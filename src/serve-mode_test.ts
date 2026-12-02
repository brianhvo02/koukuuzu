import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {kakunoukoInfo, kakunoukoInfoNow, resetServedByKuukou, servedByKuukou, unavailableApps} from './serve-mode.ts';

function stub(fetchImpl: () => Promise<unknown>): ReturnType<typeof vi.fn> {
  const fn = vi.fn(fetchImpl);
  vi.stubGlobal('fetch', fn);
  return fn;
}
const json = (body: string, init: ResponseInit = {}): Promise<Response> => Promise.resolve(new Response(body, init));

describe('servedByKuukou', () => {
  beforeEach(resetServedByKuukou);
  afterEach(() => vi.unstubAllGlobals());

  it('is true for an OK JSON answer naming the kuukou server', async () => {
    const fn = stub(() => json('{"server":"kuukou","version":"1"}'));
    expect(await servedByKuukou()).toBe(true);
    expect(fn).toHaveBeenCalledWith('../kuukou/api/server');
  });

  it('is false for a 404', async () => {
    stub(() => json('{"server":"kuukou"}', {status: 404}));
    expect(await servedByKuukou()).toBe(false);
  });

  it('is false for a network error', async () => {
    stub(() => Promise.reject(new TypeError('failed')));
    expect(await servedByKuukou()).toBe(false);
  });

  it('is false for HTML', async () => {
    stub(() => json('<!doctype html><title>x</title>', {headers: {'content-type': 'text/html'}}));
    expect(await servedByKuukou()).toBe(false);
  });

  it('is false for another server name or a non-object answer', async () => {
    stub(() => json('{"server":"x"}'));
    expect(await servedByKuukou()).toBe(false);
    resetServedByKuukou();
    stub(() => json('null'));
    expect(await servedByKuukou()).toBe(false);
  });

  it('asks once and remembers the answer', async () => {
    const fn = stub(() => json('{"server":"kuukou"}'));
    await servedByKuukou();
    await servedByKuukou();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('kakunoukoInfo and unavailableApps', () => {
  beforeEach(resetServedByKuukou);
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the apps Kakunōko reports, from the same one request', async () => {
    const fn = stub(() => json('{"server":"kuukou","apps":{"kansei":{"available":false},"kouro":{"available":true}}}'));
    expect(await kakunoukoInfo()).toEqual({apps: {kansei: {available: false}, kouro: {available: true}}});
    expect(await servedByKuukou()).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('is undefined when the page is not served by Kakunōko', async () => {
    stub(() => json('{"server":"x"}'));
    expect(await kakunoukoInfo()).toBeUndefined();
    resetServedByKuukou();
    stub(() => Promise.reject(new TypeError('failed')));
    expect(await kakunoukoInfo()).toBeUndefined();
  });

  it('lists the apps marked unavailable, in the family order', () => {
    expect(unavailableApps(undefined)).toBe('');
    expect(unavailableApps({apps: {kansei: {available: false}, kouro: {available: true}, kouhou: {available: true}}})).toBe('kansei');
    expect(unavailableApps({apps: {kansei: {available: false}, koukuuzu: {available: false}}})).toBe('koukuuzu kansei kouhou');
  });

  it('leaves Kōhō out when served by Kakunōko unless it says it serves Kōhō; on the public site Kōhō stays', () => {
    expect(unavailableApps(undefined)).toBe('');
    expect(unavailableApps({})).toBe('kouhou');
    expect(unavailableApps({apps: {kouro: {available: true}}})).toBe('kouhou');
    expect(unavailableApps({apps: {kouhou: {available: true}}})).toBe('');
    expect(unavailableApps({apps: {kansei: {available: false}, kouhou: {available: true}}})).toBe('kansei');
  });
});

describe('kakunoukoInfoNow', () => {
  beforeEach(resetServedByKuukou);
  afterEach(() => vi.unstubAllGlobals());

  it('is undefined until the answer comes, then the info, or null when not served by Kakunōko', async () => {
    stub(() => json('{"server":"kuukou","apps":{"kansei":{"available":false}}}'));
    expect(kakunoukoInfoNow()).toBeUndefined();
    await kakunoukoInfo();
    expect(kakunoukoInfoNow()).toEqual({apps: {kansei: {available: false}}});
    resetServedByKuukou();
    stub(() => json('{"server":"x"}'));
    await kakunoukoInfo();
    expect(kakunoukoInfoNow()).toBeNull();
  });
});
