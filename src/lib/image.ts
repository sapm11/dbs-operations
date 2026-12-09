/** Small image helpers: load, shrink and square-crop in the browser. */

export interface SquareLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Reads a picture from a URL, data URL or object URL. */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (/^https?:/i.test(src)) image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('That file is not a picture we can read.'));
    image.src = src;
  });
}

/**
 * Fits the picture over a square frame with a zoom factor and a drag offset.
 * The same maths runs for the preview and for the saved file.
 */
export function squareLayout(
  width: number,
  height: number,
  size: number,
  zoom: number,
  dx: number,
  dy: number,
): SquareLayout {
  const scale = Math.max(size / width, size / height) * zoom;
  const w = width * scale;
  const h = height * scale;
  const x = Math.min(0, Math.max(size - w, (size - w) / 2 + dx * zoom));
  const y = Math.min(0, Math.max(size - h, (size - h) / 2 + dy * zoom));
  return { x, y, w, h };
}

/** Draws the chosen square and returns a JPEG data URL for the profile. */
export function squareDataUrl(
  image: HTMLImageElement,
  size: number,
  zoom: number,
  dx: number,
  dy: number,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare that picture.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  const box = squareLayout(
    image.naturalWidth || image.width,
    image.naturalHeight || image.height,
    size,
    zoom,
    dx,
    dy,
  );
  ctx.drawImage(image, box.x, box.y, box.w, box.h);
  return canvas.toDataURL('image/jpeg', 0.86);
}

/** Shrinks a still picture so a sticker stays small. GIFs are left as they are. */
export async function shrinkImage(file: File, max = 512, quality = 0.88): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const scale = Math.min(1, max / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare that picture.');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    if (!blob) throw new Error('Could not prepare that picture.');
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
