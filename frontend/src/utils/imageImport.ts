import { readFileAsDataUrl } from '../api/client';

export type ImportResult = { dataUrl: string; name: string } | { error: string } | null;

function nameFromUrl(url: string): string {
  try {
    const clean = url.split('?')[0].split('#')[0];
    const seg = clean.split('/').filter(Boolean).pop() || 'web_image';
    return seg.replace(/\.[^.]+$/, '') || 'web_image';
  } catch {
    return 'web_image';
  }
}

async function fetchUrlAsDataUrl(url: string): Promise<ImportResult> {
  if (url.startsWith('data:image/')) {
    return { dataUrl: url, name: 'pasted_image' };
  }
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) {
      return { error: 'Liên kết được kéo vào không phải là file ảnh hợp lệ.' };
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Không đọc được dữ liệu ảnh.'));
      reader.readAsDataURL(blob);
    });
    return { dataUrl, name: nameFromUrl(url) };
  } catch {
    return {
      error:
        'Trang nguồn chặn kéo ảnh trực tiếp (CORS). Hãy chuột phải vào ảnh → Copy Image rồi bấm Ctrl+V!',
    };
  }
}

export async function extractImageFromDataTransfer(dt: DataTransfer): Promise<ImportResult> {
  // 1. Local files dragged from File Explorer
  if (dt.files && dt.files.length > 0) {
    const imgFile = Array.from(dt.files).find((f) => f.type.startsWith('image/'));
    if (imgFile) {
      const dataUrl = await readFileAsDataUrl(imgFile);
      return { dataUrl, name: imgFile.name.replace(/\.[^.]+$/, '') || 'image' };
    }
  }

  // 2. DataTransfer items (e.g. screenshot tools or browser drag)
  if (dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) {
          const dataUrl = await readFileAsDataUrl(f);
          return { dataUrl, name: f.name.replace(/\.[^.]+$/, '') || 'image' };
        }
      }
    }
  }

  // 3. HTML snippet dragged from another browser tab (<img src="...">)
  const html = dt.getData('text/html');
  if (html) {
    const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (m?.[1]) {
      const decoded = m[1].replace(/&amp;/g, '&');
      const res = await fetchUrlAsDataUrl(decoded);
      if (res) return res;
    }
  }

  // 4. Direct image URL / data URI
  const uri = dt.getData('text/uri-list') || dt.getData('text/plain');
  if (uri) {
    const firstLine = uri
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));
    if (firstLine) {
      const res = await fetchUrlAsDataUrl(firstLine);
      if (res) return res;
    }
  }

  return null;
}

export async function extractImageFromClipboard(
  e: ClipboardEvent,
): Promise<{ dataUrl: string; name: string } | null> {
  const items = e.clipboardData?.items;
  if (!items) return null;
  for (const item of Array.from(items)) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        const dataUrl = await readFileAsDataUrl(file);
        return { dataUrl, name: `clipboard_${Date.now().toString().slice(-4)}` };
      }
    }
  }
  return null;
}
