import { describe, expect, it } from "vitest";
import {
  filePathsFromUriList,
  fileUrlToPath,
  readClipboardFiles,
} from "@thock/chat/components/application/ai-chat/clipboard-files";

function fakeClipboardData(options: {
  items?: { kind: string; type: string; file?: File }[];
  text?: string;
  uriList?: string;
}) {
  const items = (options.items ?? []).map((item) => ({
    kind: item.kind,
    type: item.type,
    getAsFile: () => item.file ?? null,
  }));
  return {
    items,
    getData: (type: string) =>
      type === "text/plain"
        ? (options.text ?? "")
        : type === "text/uri-list"
          ? (options.uriList ?? "")
          : "",
  } as unknown as DataTransfer;
}

describe("filePathsFromUriList", () => {
  it("decodes POSIX file URLs, skipping comments and blank lines", () => {
    expect(
      filePathsFromUriList(
        [
          "# copied files",
          "",
          "file:///Users/me/notes%20with%20space.md",
          "https://example.com/link",
          "file://localhost/Users/me/pic.png",
        ].join("\r\n"),
      ),
    ).toEqual(["/Users/me/notes with space.md", "/Users/me/pic.png"]);
  });

  it("drops the URL root slash before a Windows drive letter", () => {
    expect(filePathsFromUriList("file:///C:/Users/me/a.txt")).toEqual([
      "C:/Users/me/a.txt",
    ]);
  });

  it("a network share host is not local, so it is left to the native clipboard read", () => {
    expect(filePathsFromUriList("file://server/share/a.txt")).toEqual([]);
  });
});

describe("fileUrlToPath", () => {
  it("non-file schemes and bad escapes both return null", () => {
    expect(fileUrlToPath("https://example.com/a")).toBeNull();
    expect(fileUrlToPath("file:///tmp/bad%2")).toBeNull();
    expect(fileUrlToPath("file://")).toBeNull();
  });
});

describe("readClipboardFiles", () => {
  it("splits into images / other files and reads uri-list", () => {
    const png = new File(["x"], "shot.png", { type: "image/png" });
    const md = new File(["x"], "notes.md", { type: "" });
    const payload = readClipboardFiles(
      fakeClipboardData({
        items: [
          { kind: "file", type: "image/png", file: png },
          { kind: "file", type: "", file: md },
          { kind: "string", type: "text/plain" },
        ],
        text: "notes",
        uriList: "file:///tmp/notes.md",
      }),
    );
    expect(payload.imageFiles).toEqual([png]);
    expect(payload.otherFiles).toEqual([md]);
    expect(payload.uriPaths).toEqual(["/tmp/notes.md"]);
  });

  it("an empty clipboard has no files", () => {
    expect(readClipboardFiles(null)).toEqual({
      imageFiles: [],
      otherFiles: [],
      uriPaths: [],
    });
  });
});
