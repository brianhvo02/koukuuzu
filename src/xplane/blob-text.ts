/** Decodes a blob as a stream of text chunks, reporting the running byte count. */
export async function* blobText(blob: Blob, onBytes?: (read: number) => void): AsyncIterable<string> {
  const decoder = new TextDecoder();
  const reader = blob.stream().getReader();
  let read = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      read += value.byteLength;
      onBytes?.(read);
      const s = decoder.decode(value, {stream: true});
      if (s) yield s;
    }
    const rest = decoder.decode();
    if (rest) yield rest;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
