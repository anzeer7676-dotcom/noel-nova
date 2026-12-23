export interface PhotoOrnament {
  id: string;
  name: string;
  dataUrl: string;
  createdAt: number;
}

export const MAX_PHOTOS = 8;
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
const DATABASE_NAME = 'noel-nova-gallery';
const STORE_NAME = 'photos';

function requestAsPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class PhotoStore {
  private database: IDBDatabase | null = null;

  async init(): Promise<boolean> {
    if (this.database) return true;
    if (!('indexedDB' in window)) return false;
    try {
      this.database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DATABASE_NAME, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(STORE_NAME)) {
            request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('Unable to open photo database'));
      });
      return true;
    } catch {
      this.database = null;
      return false;
    }
  }

  async list(): Promise<PhotoOrnament[]> {
    if (!this.database) return [];
    try {
      const transaction = this.database.transaction(STORE_NAME, 'readonly');
      const values = await requestAsPromise(transaction.objectStore(STORE_NAME).getAll());
      return (values as PhotoOrnament[]).sort((first, second) => first.createdAt - second.createdAt);
    } catch {
      return [];
    }
  }

  async put(photo: PhotoOrnament): Promise<void> {
    if (!this.database) return;
    const transaction = this.database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(photo);
    await transactionDone(transaction);
  }

  async remove(id: string): Promise<void> {
    if (!this.database) return;
    const transaction = this.database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(id);
    await transactionDone(transaction);
  }

  async clear(): Promise<void> {
    if (!this.database) return;
    const transaction = this.database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).clear();
    await transactionDone(transaction);
  }
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('无法读取这张图片'));
    };
    image.src = objectUrl;
  });
}

export async function preparePhoto(file: File): Promise<PhotoOrnament> {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件');
  if (file.size > MAX_PHOTO_BYTES) throw new Error('单张照片请小于 12MB');

  const image = await loadImage(file);
  const size = 560;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('浏览器无法处理图片');

  context.clearRect(0, 0, size, size);
  const coverScale = Math.max(size / image.naturalWidth, size / image.naturalHeight);
  const drawWidth = image.naturalWidth * coverScale;
  const drawHeight = image.naturalHeight * coverScale;
  const drawX = (size - drawWidth) / 2;
  const drawY = (size - drawHeight) / 2;

  context.save();
  context.beginPath();
  context.arc(size / 2, size / 2, size * 0.435, 0, Math.PI * 2);
  context.clip();
  context.drawImage(image, drawX, drawY, drawWidth, drawHeight);
  const shade = context.createLinearGradient(0, size * 0.52, 0, size);
  shade.addColorStop(0, 'rgba(4, 3, 12, 0)');
  shade.addColorStop(1, 'rgba(4, 3, 12, 0.54)');
  context.fillStyle = shade;
  context.fillRect(0, 0, size, size);
  context.restore();

  context.save();
  context.shadowColor = 'rgba(255, 216, 117, 0.82)';
  context.shadowBlur = 25;
  context.lineWidth = 10;
  const ring = context.createLinearGradient(0, 0, size, size);
  ring.addColorStop(0, '#fff7cf');
  ring.addColorStop(0.45, '#ffc96b');
  ring.addColorStop(1, '#6ff1bd');
  context.strokeStyle = ring;
  context.beginPath();
  context.arc(size / 2, size / 2, size * 0.448, 0, Math.PI * 2);
  context.stroke();
  context.restore();

  context.save();
  context.fillStyle = 'rgba(255, 255, 255, 0.86)';
  context.font = '600 15px system-ui, sans-serif';
  context.textAlign = 'center';
  context.fillText('✦  NOËL NOVA  ✦', size / 2, size * 0.9);
  context.restore();

  return {
    id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name.slice(0, 60),
    dataUrl: canvas.toDataURL('image/png'),
    createdAt: Date.now(),
  };
}
