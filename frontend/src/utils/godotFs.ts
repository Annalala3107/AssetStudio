import { loadWorkspaceKey, saveWorkspaceKey } from './workspaceStore';

const HANDLE_KEY = 'godot_dir_handle';

export type PermissionStateLike = 'granted' | 'denied' | 'prompt';

export interface GodotDirHandle extends FileSystemDirectoryHandle {
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionStateLike>;
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionStateLike>;
}

interface PickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
  }) => Promise<GodotDirHandle>;
}

export function isFsAccessSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as PickerWindow).showDirectoryPicker === 'function';
}

export async function pickGodotDirectory(): Promise<GodotDirHandle> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) {
    throw new Error('Trình duyệt này chưa hỗ trợ ghi thẳng ổ đĩa. Hãy dùng Chrome hoặc Edge!');
  }
  const handle = await picker({ id: 'rift-godot-assets', mode: 'readwrite' });
  await saveWorkspaceKey(HANDLE_KEY, handle);
  return handle;
}

export async function loadSavedGodotDirectory(): Promise<{
  handle: GodotDirHandle;
  granted: boolean;
} | null> {
  if (!isFsAccessSupported()) return null;
  const handle = await loadWorkspaceKey<GodotDirHandle | null>(HANDLE_KEY);
  if (!handle) return null;
  try {
    const state = handle.queryPermission ? await handle.queryPermission({ mode: 'readwrite' }) : 'prompt';
    return { handle, granted: state === 'granted' };
  } catch {
    return { handle, granted: false };
  }
}

export async function ensureWritePermission(handle: GodotDirHandle): Promise<boolean> {
  try {
    if (handle.queryPermission) {
      const current = await handle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return true;
    }
    if (handle.requestPermission) {
      const requested = await handle.requestPermission({ mode: 'readwrite' });
      return requested === 'granted';
    }
    return false;
  } catch {
    return false;
  }
}

export async function clearSavedGodotDirectory(): Promise<void> {
  await saveWorkspaceKey(HANDLE_KEY, null);
}

export function base64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const idx = b64.indexOf(',');
  const raw = b64.startsWith('data:') && idx >= 0 ? b64.slice(idx + 1) : b64;
  const bin = atob(raw);
  const buf = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function writeFilesToGodotDir(
  root: GodotDirHandle,
  subFolders: string[],
  files: { name: string; data: Uint8Array<ArrayBuffer> | string }[],
): Promise<string> {
  const ok = await ensureWritePermission(root);
  if (!ok) {
    throw new Error('Bạn chưa cấp quyền ghi cho thư mục Godot. Hãy bấm lại và chọn "Cho phép".');
  }
  let dir: FileSystemDirectoryHandle = root;
  const cleanFolders = subFolders
    .flatMap((seg) => seg.split(/[\\/]+/))
    .map((s) => s.trim())
    .filter(Boolean);
  for (const seg of cleanFolders) {
    dir = await dir.getDirectoryHandle(seg, { create: true });
  }
  for (const f of files) {
    const fileHandle = await dir.getFileHandle(f.name, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(f.data);
    await writable.close();
  }
  return cleanFolders.length > 0 ? `${root.name}/${cleanFolders.join('/')}` : root.name;
}
