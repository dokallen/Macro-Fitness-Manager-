import { describe, expect, it } from "vitest";

import { sniffFileKind } from "@/lib/workouts/file-kind";

const b = (...xs: (number | string)[]) =>
  new Uint8Array(xs.flatMap((x) => (typeof x === "string" ? Array.from(x).map((c) => c.charCodeAt(0)) : [x])));

describe("plan file type by content", () => {
  it("recognises PDFs and photos whatever the name", () => {
    expect(sniffFileKind(b("%PDF-1.7"), "6 day workout routine")).toEqual({ kind: "pdf" });
    expect(sniffFileKind(b(0xff, 0xd8, 0xff, 0xe0))).toEqual({ kind: "image", mediaType: "image/jpeg" });
    expect(sniffFileKind(b(0x89, "PNG"))).toEqual({ kind: "image", mediaType: "image/png" });
    expect(sniffFileKind(b("RIFF", 0, 0, 0, 0, "WEBP"))).toEqual({ kind: "image", mediaType: "image/webp" });
  });
  it("Word .docx and plain text are read as text", () => {
    expect(sniffFileKind(b("PK", 3, 4), "6 day workout routine")).toEqual({ kind: "docx" });
    expect(sniffFileKind(b("Day 1: Bench 3x8"), "plan")).toEqual({ kind: "text" });
    expect(sniffFileKind(b(0xff, 0xfe, "D", 0, "a", 0), "plan.txt")).toEqual({ kind: "text" });
    expect(sniffFileKind(b("%PDF is a format"), "notes")).toEqual({ kind: "text" });
    expect(sniffFileKind(b("GIF89a"))).toEqual({ kind: "image", mediaType: "image/gif" });
  });
  it("explains what to do with files it can't read", () => {
    expect(sniffFileKind(b(0, 0, 0, 0x18, "ftypheic"))).toMatchObject({ kind: "unsupported" });
    expect(sniffFileKind(b(0xd0, 0xcf, 0x11, 0xe0), "old.doc")).toMatchObject({ kind: "unsupported" });
    expect(sniffFileKind(b("PK", 3, 4), "sheet.xlsx")).toMatchObject({ kind: "unsupported" });
    expect(sniffFileKind(b("PK", 3, 4), "deck.pptx")).toMatchObject({ kind: "unsupported" });
    expect(sniffFileKind(b(0, 1, 2, 3))).toMatchObject({ kind: "unsupported" });
  });
});
