// dBASE IV memo files (.dbt), which hold the text of a DBF memo field (type M): the field
// stores the number of the block where its text starts.
//
//   header: u32 LE next free block @0, u16 LE block size @20 (512 in Jeppesen's files)
//   a text: ff ff 08 00, u32 LE length counting those 8 bytes, then the bytes (Windows-1252),
//   running on into the following blocks when longer than one

const text = new TextDecoder('windows-1252');

export function openMemo(bytes: Uint8Array): {read(block: number): string} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = bytes.length >= 22 ? view.getUint16(20, true) || 512 : 512;
  return {
    read(block) {
      const at = block * size;
      if (block <= 0 || at + 8 > bytes.length || view.getUint32(at, true) !== 0x0008ffff) return '';
      const end = Math.min(bytes.length, at + view.getUint32(at + 4, true));
      return text.decode(bytes.subarray(at + 8, end)).replace(/\0+$/, '').trim();
    },
  };
}
