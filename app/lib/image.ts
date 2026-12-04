/**
 * Shrinks a photo in the browser before upload (max 2400px wide, WebP or JPEG),
 * so a 12 MB phone photo becomes a few hundred KB and the catalog loads fast.
 * GIFs are kept as-is so animations survive.
 */
export async function prepareImage(file: File, maxWidth = 2400): Promise<Blob> {
  if (file.type === "image/gif") return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxWidth / bitmap.width);
  if (scale === 1 && file.size < 1_500_000 && /image\/(webp|jpeg|avif)/.test(file.type)) {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type: string, quality: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const webp = await encode("image/webp", 0.86);
  if (webp && webp.type === "image/webp") return webp;
  return (await encode("image/jpeg", 0.88)) ?? file;
}
