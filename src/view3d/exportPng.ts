import type { Camera, Scene, WebGLRenderer } from 'three';

interface Entry { readOnly: boolean; get: () => { gl: WebGLRenderer; scene: Scene; camera: Camera } }
const registry: Entry[] = [];
const waiters = new Set<() => void>();

/** Called by each mounted View3D canvas; returns the unregister function. */
export function registerView3d(entry: Entry): () => void {
  registry.push(entry);
  if (!entry.readOnly) { waiters.forEach((w) => w()); waiters.clear(); }
  return () => { const i = registry.indexOf(entry); if (i >= 0) registry.splice(i, 1); };
}

/** Resolves once an editable 3D view is mounted (or rejects after `timeoutMs`). */
export function waitForView3d(timeoutMs = 5000): Promise<void> {
  if (registry.some((e) => !e.readOnly)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => { clearTimeout(t); waiters.delete(done); resolve(); };
    const t = setTimeout(() => { waiters.delete(done); reject(new Error('No 3D view is open. Switch to the 3D view to export an image.')); }, timeoutMs);
    waiters.add(done);
  });
}

/** Captures the (first mounted) 3D view as a PNG. Rejects if no 3D view is mounted. */
export const exportView3dPng = async (): Promise<Blob> => {
  const entry = registry.find((e) => !e.readOnly);
  if (!entry) throw new Error('No 3D view is open. Switch to the 3D view to export an image.');
  const { gl, scene, camera } = entry.get();
  gl.render(scene, camera); // fresh frame so the drawing buffer is valid for toBlob
  return new Promise((resolve, reject) =>
    gl.domElement.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not capture the 3D view.'))), 'image/png'));
};
