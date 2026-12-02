import {describe, expect, it} from 'vitest';
import {NOTE_MAX, parseNotes, withNote} from './notes.ts';

describe('parseNotes', () => {
  it('reads notes by airport', () => {
    expect(parseNotes('{"KTST":"Gate 4\\nCleared to KNOC"}')).toEqual({KTST: 'Gate 4\nCleared to KNOC'});
  });
  it('drops anything malformed', () => {
    for (const raw of [null, '', 'x', '[]', '"a"', 'null']) expect(parseNotes(raw)).toEqual({});
    expect(parseNotes('{"KTST":"ok","KNOC":5,"KVFR":""}')).toEqual({KTST: 'ok'});
  });
  it('cuts an overlong note', () => {
    expect(parseNotes(JSON.stringify({KTST: 'x'.repeat(NOTE_MAX + 10)}))['KTST']).toHaveLength(NOTE_MAX);
  });
});

describe('withNote', () => {
  it("sets one airport's note and leaves the others", () => {
    expect(withNote({KNOC: 'a'}, 'KTST', 'b')).toEqual({KNOC: 'a', KTST: 'b'});
    expect(withNote({KTST: 'a'}, 'KTST', 'b')).toEqual({KTST: 'b'});
  });
  it('takes an emptied note out', () => {
    expect(withNote({KNOC: 'a', KTST: 'b'}, 'KTST', '')).toEqual({KNOC: 'a'});
  });
  it('cuts an overlong note', () => {
    expect(withNote({}, 'KTST', 'x'.repeat(NOTE_MAX + 1))['KTST']).toHaveLength(NOTE_MAX);
  });
});
