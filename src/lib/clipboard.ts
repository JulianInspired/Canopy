// Clipboard helpers for moving work *out* of Canopy (Slack, Figma, Docs, Linear…).

export async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

/** Copy rich text (HTML) with a plain-text/Markdown fallback for apps that ignore HTML. */
export async function copyRich(plain: string, html: string): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([plain], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
      return;
    } catch {
      // Fall through to plain text.
    }
  }
  await navigator.clipboard.writeText(plain);
}

/**
 * Copy the actual image bitmap so it pastes as an image (not a link).
 * The ClipboardItem is created synchronously with a Promise<Blob> so Safari
 * still treats the write as part of the user's click.
 */
export async function copyImageFromUrl(
  url: string,
  size?: { width?: number | null; height?: number | null },
): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("This browser can't copy images to the clipboard");
  }
  const png = toPngBlob(url, size);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

async function toPngBlob(url: string, size?: { width?: number | null; height?: number | null }): Promise<Blob> {
  const response = await fetch(url, { mode: "cors" });
  if (!response.ok) throw new Error("Couldn't download the image");
  const blob = await response.blob();
  if (blob.type === "image/png") return blob;

  // Browsers only accept PNG on the clipboard — rasterize everything else.
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await loadImage(objectUrl);
    const width = img.naturalWidth || size?.width || 1600;
    const height = img.naturalHeight || size?.height || Math.round(width * 0.75);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't encode image"))), "image/png"),
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't read the image"));
    img.src = src;
  });
}
