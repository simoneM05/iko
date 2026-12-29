// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { CHUNK_BYTES, openPdfSource, PdfFileChanged } from "@thock/files/features/files/pdf/pdf-source";

/** A file on disk that gives at most `most` bytes at a time. */
function disk(size: number, most = Infinity) {
  const file = { bytes: Uint8Array.from({ length: size }, (_, i) => i % 251), stamp: "1" };
  const read = vi.fn(async (start: number, length: number) => ({
    size: file.bytes.length,
    stamp: file.stamp,
    data: Buffer.from(file.bytes.subarray(start, start + Math.min(length, most))).toString("base64"),
  }));
  return { file, read };
}

describe("openPdfSource", () => {
  it("reads a small file whole, in one go", async () => {
    const { file, read } = disk(1000);
    const source = await openPdfSource(read);
    expect(source.size).toBe(1000);
    expect(source.head).toEqual(file.bytes);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("gives exactly the bytes asked for, also when they come in shorter parts", async () => {
    const { file, read } = disk(CHUNK_BYTES * 2, 1000);
    const source = await openPdfSource(read);
    expect(await source.read(5000, 7500)).toEqual(file.bytes.slice(5000, 7500));
  });

  it("does not mix two versions of the file", async () => {
    const { file, read } = disk(CHUNK_BYTES * 2);
    const source = await openPdfSource(read);
    file.stamp = "2";
    await expect(source.read(0, 10)).rejects.toBeInstanceOf(PdfFileChanged);
  });

  it("stops when the file became shorter instead of asking forever", async () => {
    const { file, read } = disk(CHUNK_BYTES * 2);
    const source = await openPdfSource(read);
    file.bytes = file.bytes.slice(0, 100);
    await expect(source.read(50, 200)).rejects.toBeInstanceOf(PdfFileChanged);
  });
});
