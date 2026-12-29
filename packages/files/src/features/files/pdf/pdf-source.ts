import type { FilePart } from "@thock/ipc";

/** What pdf.js asks for at a time; a smaller file is read whole. */
export const CHUNK_BYTES = 512 * 1024;

/** The file is no longer the one that was opened. */
export class PdfFileChanged extends Error {}

function bytesOf(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface PdfSource {
  size: number;
  /** The first bytes; all of them when the file is small. */
  head: Uint8Array;
  /** Exactly the bytes from `begin` to `end`. */
  read: (begin: number, end: number) => Promise<Uint8Array>;
}

/** Opens a file to be read in pieces, all of the same version of it. */
export async function openPdfSource(
  readPart: (start: number, length: number) => Promise<FilePart>,
): Promise<PdfSource> {
  const first = await readPart(0, CHUNK_BYTES);
  return {
    size: first.size,
    head: bytesOf(first.data),
    read: async (begin, end) => {
      const whole = new Uint8Array(end - begin);
      let done = 0;
      while (done < whole.length) {
        const part = await readPart(begin + done, whole.length - done);
        const bytes = bytesOf(part.data);
        if (part.stamp !== first.stamp || bytes.length === 0) throw new PdfFileChanged();
        whole.set(bytes, done);
        done += bytes.length;
      }
      return whole;
    },
  };
}
