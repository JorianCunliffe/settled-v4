import sharp from "sharp";
import type { Upload } from "./storage";
import { check } from "./engine";

// Only called after authenticating the participant and their active sale.
// Keep a small static review copy, never the submitted file, embedded previews,
// filename paths or EXIF location data. No URL or path is passed to the decoder.
export async function reviewImages(uploads: Upload[]): Promise<Upload[]> {
  const copies: Upload[] = [];
  let budget = 48_000_000;
  let bytes = 0;
  for (const { file, data } of uploads) {
    check(
      !file.inline && ["image/jpeg", "image/png"].includes(file.type),
      "For review, upload a JPG or PNG in Settled.",
    );
    const copy = await convert(Buffer.from(data, "base64"), file.type, budget);
    budget -= copy.pixels;
    bytes += copy.jpeg.length;
    check(
      bytes <= 2 * 1024 * 1024,
      "Choose fewer or smaller review photos.",
      413,
    );
    copies.push({
      file: {
        id: file.id,
        name:
          file.name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9._ -]/g, "_") +
          ".jpg",
        type: "image/jpeg",
        size: copy.jpeg.length,
      },
      data: copy.jpeg.toString("base64"),
    });
  }
  return copies;
}
async function convert(input: Buffer, type: string, budget: number) {
  try {
    if (budget < 1) throw Error();
    const image = sharp(input, {
      failOn: "warning",
      limitInputPixels: Math.min(24_000_000, budget),
      sequentialRead: true,
    });
    const meta = await image.metadata();
    if (
      "image/" + meta.format !== type ||
      (meta.pages ?? 1) !== 1 ||
      !meta.width ||
      !meta.height ||
      Math.min(meta.width, meta.height) < 200 ||
      Math.max(meta.width, meta.height) > 10000 ||
      meta.width * meta.height > budget
    )
      throw Error();
    const jpeg = await image
      .rotate()
      .resize(1920, 1920, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 82 })
      .toBuffer();
    return { pixels: meta.width * meta.height, jpeg };
  } catch {
    check(
      false,
      "Use a valid static photo of at least 200 pixels per side and up to 24 megapixels. The set can total 48 megapixels.",
    );
  }
}
