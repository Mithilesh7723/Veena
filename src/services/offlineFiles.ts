import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export const nativeFiles = Capacitor.getPlatform() === 'android';
export const files = registerPlugin<{
  file(options: { key: string; op: 'stat' | 'read' | 'write' | 'delete'; data?: string; offset?: number;
    size?: number; hash?: string; last?: boolean }): Promise<{ exists?: boolean; data?: string; size?: number }>;
  karaokeCapability(): Promise<{ supported: boolean }>;
  installModel(): Promise<void>;
  addListener(name: 'modelProgress', handler: (event: { progress: number }) => void): Promise<PluginListenerHandle>;
}>('OfflineFiles');

export async function readPrivateFile(key: string) {
  const { size } = await files.file({ key, op: 'stat' });
  if (!size) return null;
  const bytes = new Uint8Array(size);
  for (let offset = 0; offset < size;) {
    const { data } = await files.file({ key, op: 'read', offset });
    if (!data) throw new Error('Incomplete local file');
    const raw = atob(data);
    if (offset + raw.length > size) throw new Error('Local file changed');
    for (let i = 0; i < raw.length; i++) bytes[offset++] = raw.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function savePrivateFile(key: string, buffer: ArrayBuffer) {
  const size = buffer.byteLength;
  if (!size) throw new Error('Empty download');
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  // Bound bridge messages. Only the final, verified file replaces an existing copy.
  const chunk = 384 * 1024;
  for (let offset = 0; offset < size; offset += chunk) {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(new Blob([buffer.slice(offset, offset + chunk)]));
    });
    await files.file({ key, op: 'write', data, offset, size, hash, last: offset + chunk >= size });
  }
}
