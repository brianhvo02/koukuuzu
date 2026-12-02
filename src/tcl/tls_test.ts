import {describe, expect, it} from 'vitest';
import {buildTls} from '../../test/fixtures/build.ts';
import {TclFormatError} from './reader.ts';
import {parseTls} from './tls.ts';

describe('parseTls', () => {
  it('reads dash patterns with their units, lead and segments', () => {
    const styles = parseTls(buildTls([{id: 19, name: '130', type: 1, units: 1, lead: 150, segments: [[300, 150, 300]]}]));
    expect(styles.get(19)).toEqual({name: '130', kind: 'dash', units: 1, lead: 150, round: false, segments: [{on: 300, off: 150, width: 300}], dot: undefined});
  });

  it('reads several segments and the round flag', () => {
    const styles = parseTls(buildTls([{id: 41, name: 'cybnda', type: 1, units: 1, round: true, segments: [[1100, 350, 200], [400, 350, 200]]}]));
    expect(styles.get(41)).toMatchObject({round: true, segments: [{on: 1100, off: 350, width: 200}, {on: 400, off: 350, width: 200}]});
  });

  it('reads a dotted style: dot diameter, gap and lead', () => {
    const styles = parseTls(buildTls([{id: 20, name: '165', type: 2, units: 1, lead: 70, dot: [100, 50]}]));
    expect(styles.get(20)).toMatchObject({name: '165', kind: 'dots', lead: 70, dot: {diameter: 100, gap: 50}, segments: []});
  });

  it('reads a symbol style: spacing, picture name, anchor and flags', () => {
    const styles = parseTls(buildTls([{id: 68, name: 'radbyt', type: 3, units: 2, lead: 10, symbol: {period: 199, picture: 'RADBYT', align: 0x01, flags: 0x08}}]));
    expect(styles.get(68)).toMatchObject({
      name: 'radbyt',
      kind: 'symbol',
      units: 2,
      lead: 10,
      symbol: {period: 199, picture: 'RADBYT', angle: 0, anchorX: 'left', anchorY: 'center', place: 'repeat', drawLine: false, cullAtEnd: true, lineWidth: 0},
    });
  });

  it('reads a symbol placed once at the end, turned round, with a plain line under it', () => {
    const styles = parseTls(buildTls([{id: 84, name: '_txld55', type: 3, units: 2, symbol: {period: 80, picture: 'ARR_10', angle: 180, align: 0x22, place: 1, flags: 0x01, lineWidth: 7}}]));
    expect(styles.get(84)?.symbol).toEqual({period: 80, picture: 'ARR_10', angle: 180, anchorX: 'right', anchorY: 'bottom', place: 'start', drawLine: true, cullAtEnd: false, lineWidth: 7});
    const end = parseTls(buildTls([{id: 76, name: 'txld55', type: 3, units: 2, symbol: {period: 80, picture: 'ARR_10', align: 0x11, place: 2}}]));
    expect(end.get(76)?.symbol).toMatchObject({anchorX: 'center', anchorY: 'center', place: 'end'});
  });

  it('rejects a file without ZO magic', () => {
    const bytes = buildTls([]);
    bytes[1] = 0x58;
    expect(() => parseTls(bytes)).toThrow(TclFormatError);
  });
});
