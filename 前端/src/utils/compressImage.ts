// 拍照/选图后在浏览器端压缩，控制上传体积，也避免把原始大图发给视觉模型
const MAX_SIDE = 1280;
const JPEG_QUALITY = 0.82;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
}

export async function compressImage(file: File): Promise<CompressedImage> {
  if (!file.type.startsWith('image/')) throw new Error('NOT_IMAGE');
  if (file.size > MAX_FILE_BYTES) throw new Error('TOO_LARGE');

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('UNSUPPORTED');
  }

  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('ENCODE');
    context.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY);
    });
    if (!blob) throw new Error('ENCODE');
    return { blob, width, height };
  } finally {
    bitmap.close();
  }
}
