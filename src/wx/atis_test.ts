import {describe, expect, it} from 'vitest';
import {atisTitle, parseAtis} from './atis.ts';

const KSFO = [{airport: 'KSFO', type: 'combined', code: 'G', datis: 'SFO ATIS INFO G 1641Z SPECIAL. 12019KT 1 1/2SM +RA BR OVC028 12/11 A2981. ILS RY 19L APP IN USE. ...ADVS YOU HAVE INFO G.', time: '1641', updatedAt: '2026-11-18T16:52:35Z'}];

describe('parseAtis', () => {
  it('reads a combined broadcast', () => {
    expect(parseAtis(KSFO)).toEqual([{type: 'combined', code: 'G', text: KSFO[0]!.datis}]);
  });
  it('puts arrivals before departures', () => {
    const both = [
      {type: 'dep', code: 'b', datis: 'DEP INFO B'},
      {type: 'arr', code: 'K', datis: 'ARR INFO K'},
    ];
    expect(parseAtis(both)).toEqual([
      {type: 'arr', code: 'K', text: 'ARR INFO K'},
      {type: 'dep', code: 'B', text: 'DEP INFO B'},
    ]);
  });
  it('has none for an airport without one, or for junk', () => {
    for (const junk of [{error: 'No results found'}, null, undefined, 'x', [], [null], [{}], [{datis: ' '}], [{type: 'combined', code: 'G'}]]) expect(parseAtis(junk)).toEqual([]);
  });
  it('leaves out a code that is not a letter', () => {
    expect(parseAtis([{datis: 'TEXT', code: '12'}])).toEqual([{type: 'combined', text: 'TEXT'}]);
  });
});

describe('atisTitle', () => {
  it('names the kind and the letter', () => {
    expect(atisTitle({type: 'combined', code: 'G', text: ''})).toBe('ATIS information G');
    expect(atisTitle({type: 'arr', code: 'K', text: ''})).toBe('Arrival ATIS information K');
    expect(atisTitle({type: 'dep', text: ''})).toBe('Departure ATIS');
  });
});
