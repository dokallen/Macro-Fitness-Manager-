/**
 * What an uploaded plan file really is, from its first bytes (Phase 3.10).
 * Phones often hand over files with no extension or a generic type, so the
 * name and the browser's label can't be trusted.
 */
export type FileKind =
  | { kind: "pdf" }
  | { kind: "image"; mediaType: "image/jpeg" | "image/png" | "image/gif" | "image/webp" }
  | { kind: "docx" }
  | { kind: "text" }
  | { kind: "unsupported"; message: string };

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...Array.from(b.subarray(from, to)));

export function sniffFileKind(head: Uint8Array, name = ""): FileKind {
  const lower = name.toLowerCase();
  if (ascii(head, 0, 5) === "%PDF-") return { kind: "pdf" };
  if (startsWith(head, [0xff, 0xd8, 0xff])) return { kind: "image", mediaType: "image/jpeg" };
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47])) return { kind: "image", mediaType: "image/png" };
  if (ascii(head, 0, 4) === "GIF8") return { kind: "image", mediaType: "image/gif" };
  if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WEBP") return { kind: "image", mediaType: "image/webp" };
  if (ascii(head, 4, 8) === "ftyp" && /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1|avif)/.test(ascii(head, 8, 12))) {
    return { kind: "unsupported", message: "That photo format (HEIC/HEIF) can't be read here. Take a screenshot of it, or share it as a JPG, and upload that." };
  }
  // Zip container: Word (.docx). Other zips (Excel, Pages) aren't plans we can read.
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04])) {
    if (/\.(xlsx|pptx|odt|ods|pages|numbers|key|epub|zip)$/.test(lower)) {
      return { kind: "unsupported", message: "Save it as a PDF (or copy the text into the box) and try again." };
    }
    return { kind: "docx" };
  }
  // Old Word (.doc) and other Office binaries.
  if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0])) {
    return { kind: "unsupported", message: "That's an older Word file. Save it as PDF or .docx, or copy the text into the box." };
  }
  // UTF-16 text (Windows "Unicode" .txt) starts with a byte-order mark.
  if (startsWith(head, [0xff, 0xfe]) || startsWith(head, [0xfe, 0xff])) return { kind: "text" };
  // Plain text: no NUL bytes in the first chunk.
  if (head.length > 0 && !head.includes(0)) return { kind: "text" };
  return { kind: "unsupported", message: "Upload a photo, screenshot, PDF, Word (.docx) or text file, or paste the plan into the box." };
}
