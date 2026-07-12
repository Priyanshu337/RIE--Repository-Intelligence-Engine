/**
 * Chunked parser input (dogfooding 2026-07-11, Issue 1). node tree-sitter
 * 0.21's native read buffer holds 32,768 UTF-16 units and truncates each
 * read at 32,767 — parsing a whole string beyond that throws "Invalid
 * argument" or silently truncates the tree. Feeding the source as bounded
 * chunks keeps every read inside the buffer for any file size; offsets are
 * UTF-16 units, exactly String.prototype.slice units. Deliberately
 * duplicated per language adapter (like the RIE1301 block): contracts stays
 * dependency-free and core is not an adapter dependency (ModuleBoundaries.md).
 */
export const PARSE_CHUNK_SIZE = 16 * 1024;

export function chunkedParseInput(text: string): (offset: number) => string {
  return (offset: number): string => {
    let end = Math.min(offset + PARSE_CHUNK_SIZE, text.length);
    // never split a surrogate pair across a chunk edge
    if (end < text.length && end - offset > 1) {
      const last = text.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    }
    return text.slice(offset, end);
  };
}
