import {expect, it} from 'vitest';
import {blobText} from './blob-text.ts';

it('blobText decodes chunks and reports bytes read', async () => {
  const seen: number[] = [];
  let text = '';
  for await (const c of blobText(new Blob(['ab', 'ü', 'c']), (n) => seen.push(n))) text += c;
  expect(text).toBe('abüc');
  expect(seen.at(-1)).toBe(5);
});
