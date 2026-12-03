// Resizes and compresses the photo on the phone before upload (max 1024 px, WebP or JPEG).
export async function compressImage(file: File, max = 1024): Promise<Blob> {
  let source: ImageBitmap | HTMLImageElement;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  } catch {
    source = await new Promise<HTMLImageElement>((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => reject(new Error('imagen'));
      img.src = url;
    });
  }
  const w = 'naturalWidth' in source ? source.naturalWidth : source.width;
  const h = 'naturalHeight' in source ? source.naturalHeight : source.height;
  const scale = Math.min(1, max / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const toBlob = (type: string, q: number) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, q));
  let blob = await toBlob('image/webp', 0.82);
  if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg', 0.85); // Safari antiguo
  if (!blob) throw new Error('compression failed');
  return blob;
}

/** Rasterise a logo into the icon sizes stored alongside the main logo in R2. */
export async function brandAssets(file: File): Promise<Record<string, Blob>> {
  const logo = await compressImage(file, 1024);
  const make = async (size: number, pad: number) => {
    const src = await createImageBitmap(logo).catch(async () => {
      const url = URL.createObjectURL(logo);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = url;
      });
      URL.revokeObjectURL(url);
      return img;
    });
    const w = 'naturalWidth' in src && src.naturalWidth ? src.naturalWidth : (src as ImageBitmap).width;
    const h = 'naturalHeight' in src && 'naturalHeight' in src && (src as HTMLImageElement).naturalHeight ? (src as HTMLImageElement).naturalHeight : (src as ImageBitmap).height;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#F4F4F2';
    ctx.fillRect(0, 0, size, size);
    const box = size - 2 * pad;
    const scale = Math.min(box / w, box / h);
    const nw = Math.max(1, Math.round(w * scale));
    const nh = Math.max(1, Math.round(h * scale));
    ctx.drawImage(src as CanvasImageSource, (size - nw) / 2, (size - nh) / 2, nw, nh);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) throw new Error('icon');
    return blob;
  };
  return {
    logo,
    'icon-192.png': await make(192, 24),
    'icon-512.png': await make(512, 64),
    'icon-maskable-512.png': await make(512, 40),
    'apple-touch-icon.png': await make(180, 20),
    'favicon-32.png': await make(32, 2),
  };
}
