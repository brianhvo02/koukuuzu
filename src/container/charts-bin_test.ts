import {describe, expect, it} from 'vitest';
import {buildChartsBin} from '../../test/fixtures/build.ts';
import {ContainerError, readChartBytes, readChartsIndex} from './charts-bin.ts';

const tclA = new TextEncoder().encode('XO chart A with some repeated text text text text');
const tclB = new Uint8Array([0x58, 0x4f, 1, 2, 3, 4]);

function fixture() {
  return buildChartsBin([
    {name: '9C68C338000380A.TCL', bytes: tclA, compress: true},
    {name: 'abc', bytes: tclB},
  ]);
}

/** A Blob that records every slice range read from it. */
class RecordingBlob extends Blob {
  readonly ranges: [number, number][] = [];
  override slice(start = 0, end = this.size, contentType?: string): Blob {
    this.ranges.push([start, end]);
    return super.slice(start, end, contentType);
  }
}

describe('readChartsIndex', () => {
  it('reads every index entry', async () => {
    const index = await readChartsIndex(new Blob([fixture()]));
    expect([...index.keys()].sort()).toEqual(['9C68C338000380A', 'ABC']);
    expect(index.get('ABC')).toMatchObject({name: 'ABC', compressedSize: tclB.length, size: tclB.length});
    expect(index.get('9C68C338000380A')!.size).toBe(tclA.length);
  });

  it('rejects an index that runs past the end of the file', async () => {
    const bytes = fixture();
    const truncated = bytes.slice(0, bytes.length - 10);
    await expect(readChartsIndex(new Blob([truncated]))).rejects.toBeInstanceOf(ContainerError);
  });

  it('rejects a file too small to hold the header', async () => {
    await expect(readChartsIndex(new Blob([new Uint8Array(4)]))).rejects.toBeInstanceOf(ContainerError);
  });
});

describe('readChartBytes', () => {
  it('inflates zlib charts and returns raw ones unchanged', async () => {
    const file = new Blob([fixture()]);
    const index = await readChartsIndex(file);
    expect(await readChartBytes(file, index.get('9C68C338000380A')!)).toEqual(tclA);
    expect(await readChartBytes(file, index.get('ABC')!)).toEqual(tclB);
  });

  it('reads only the header, index and chart ranges', async () => {
    const bytes = fixture();
    const recordsStart = new DataView(bytes.buffer).getUint32(12, true);
    const file = new RecordingBlob([bytes]);
    const index = await readChartsIndex(file);
    const entry = index.get('ABC')!;
    await readChartBytes(file, entry);

    const allowed: [number, number][] = [
      [0, 16],
      [recordsStart, recordsStart + 40 * 2],
      [entry.offset, entry.offset + entry.compressedSize],
    ];
    expect(file.ranges.length).toBeGreaterThan(0);
    for (const [start, end] of file.ranges) {
      expect(allowed.some(([a, b]) => start >= a && end <= b)).toBe(true);
    }
  });

  it('rejects a chart whose bytes run past the end of the file', async () => {
    const file = new Blob([fixture()]);
    const entry = {name: 'X', offset: file.size - 2, compressedSize: 50, size: 50};
    await expect(readChartBytes(file, entry)).rejects.toBeInstanceOf(ContainerError);
  });
});
