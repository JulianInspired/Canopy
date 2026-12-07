/**
 * Phone photos are 3–8 MB and 4000px wide: slow to send on mobile data, often over the
 * request limit, and far bigger than a reference needs. Before they upload, photos are
 * redrawn at most 2560px on the long side as JPEG. Redrawing also drops the photo's
 * metadata, including where it was taken.
 *
 * Only for reference images (requests). Creatives keep their original files, since
 * proofing needs every pixel.
 */

const MAX_EDGE = 2560;
const QUALITY = 0.85;
/** A photo already this small and within MAX_EDGE is sent as it is. */
const SMALL_ENOUGH = 1.5 * 1024 * 1024;

const PHOTO_TYPES = ["image/jpeg", "image/webp", "image/heic", "image/heif"];

const isHeic = (file: File) => /^image\/hei[cf]$/i.test(file.type) || /\.hei[cf]$/i.test(file.name);

/**
 * True when `shrinkPhoto` may turn this file into something sendable: a photo, or a PNG
 * too big to send as it is (a large screenshot). Smaller PNGs and GIFs are left alone.
 */
export function mayShrink(file: File, maxBytes: number): boolean {
  return PHOTO_TYPES.includes(file.type) || isHeic(file) || (file.type === "image/png" && file.size > maxBytes);
}

function decode(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  // An <img> turns the photo upright from its camera orientation; drawing it keeps that.
  return img
    .decode()
    .then(() => img)
    .finally(() => URL.revokeObjectURL(url));
}

const jpgName = (name: string) => (name ? `${name.replace(/\.[^./]+$/, "")}.jpg` : "Photo.jpg");

/**
 * The file to upload in place of `file`: a smaller JPEG when that helps, otherwise `file`
 * itself. Throws only if a HEIC can't be read (most browsers other than Safari can't).
 */
export async function shrinkPhoto(file: File, maxBytes: number): Promise<File> {
  if (!mayShrink(file, maxBytes)) return file;
  const heic = isHeic(file);
  const img = await decode(file);
  const { naturalWidth: width, naturalHeight: height } = img;
  if (!width || !height) return file;
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const mustConvert = heic || file.size > maxBytes;
  if (!mustConvert && scale === 1 && file.size <= SMALL_ENOUGH) return file;

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) return file;
  context.fillStyle = "#fff"; // JPEG has no transparency; see-through PNG areas go white, not black
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
  canvas.width = canvas.height = 0; // let iOS reclaim the canvas memory straight away
  if (!blob) return file;
  if (!mustConvert && blob.size >= file.size) return file; // redrawing didn't help
  return new File([blob], jpgName(file.name), { type: "image/jpeg", lastModified: file.lastModified });
}
