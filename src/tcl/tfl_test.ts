import {describe, expect, it} from 'vitest';
import {buildTfl} from '../../test/fixtures/build.ts';
import {TclFormatError} from './reader.ts';
import {parseTfl} from './tfl.ts';

describe('parseTfl', () => {
  it('maps font ids to face names', () => {
    const fonts = parseTfl(buildTfl([[16, 'Font11'], [19, 'Font15'], [52, 'Font77']]));
    expect([...fonts]).toEqual([[16, 'Font11'], [19, 'Font15'], [52, 'Font77']]);
  });

  it('rejects a file without YO magic', () => {
    const bytes = buildTfl([[16, 'Font11']]);
    bytes[0] = 0x58;
    expect(() => parseTfl(bytes)).toThrow(TclFormatError);
  });

  it('rejects a name offset past the end', () => {
    const bytes = buildTfl([[16, 'Font11']]);
    bytes[6] = 0xff;
    expect(() => parseTfl(bytes)).toThrow(TclFormatError);
  });
});
