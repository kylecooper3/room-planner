import 'fake-indexeddb/auto';
import { describe, expect, test, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { Project } from '../types';

vi.mock('../core/geometry', async () => {
  const actual = await vi.importActual<typeof import('../core/geometry')>('../core/geometry');
  return { ...actual, rectRoomPoints: () => [], polygonCentroid: () => ({ x: 0, y: 0 }) };
});
vi.mock('../models/presets', () => ({ PRESETS: [] }));

import { deleteBlob, getBlob, putBlob } from './blobs';
import { exportProject, importProject, isProject } from './projectFile';
import { createFloorPlan, initPersistence } from './floorPlans';
import { emptyProject, useStore } from './store';

const bytes = (b: Blob) => b.arrayBuffer().then((a) => Array.from(new Uint8Array(a)));

test('blob put/get/delete round trip', async () => {
  const id = await putBlob(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
  const got = await getBlob(id);
  expect(got?.type).toBe('image/png');
  expect(await bytes(got!)).toEqual([1, 2, 3]);
  await deleteBlob(id);
  expect(await getBlob(id)).toBeUndefined();
});

describe('project file', () => {
  test('export → import round trip keeps project and blobs', async () => {
    const imageId = await putBlob(new Blob([new Uint8Array([9, 8])], { type: 'image/jpeg' }));
    const photoId = await putBlob(new Blob([new Uint8Array([7])], { type: 'image/webp' }));
    const project: Project = {
      ...emptyProject(),
      underlay: { imageId, widthPx: 10, heightPx: 10, cmPerPx: 1, x: 0, y: 0, opacity: 0.5, visible: true },
      library: [
        { id: 'u1', name: 'Chair', size: { w: 1, d: 1, h: 1 }, model: { kind: 'mesh', meshId: 'm' }, clearances: [], source: 'user', photoId },
        { id: 'u2', name: 'Gone', size: { w: 1, d: 1, h: 1 }, model: { kind: 'mesh', meshId: 'm' }, clearances: [], source: 'user', photoId: 'missing' },
      ],
    };
    const file = await exportProject(project);
    await deleteBlob(imageId);
    await deleteBlob(photoId);
    const imported = await importProject(file);
    const newImgId = imported.underlay!.imageId;
    const newPhotoId = imported.library[0].photoId!;
    expect(newImgId).not.toBe(imageId);
    expect(newPhotoId).not.toBe(photoId);
    expect({ ...imported, underlay: { ...imported.underlay!, imageId }, library: [{ ...imported.library[0], photoId }, imported.library[1]] }).toEqual(project);
    const img = await getBlob(newImgId);
    expect(img?.type).toBe('image/jpeg');
    expect(await bytes(img!)).toEqual([9, 8]);
    expect((await getBlob(newPhotoId))?.type).toBe('image/webp');
    expect(await getBlob('missing')).toBeUndefined();
  });

  test('import remaps colliding blob ids without overwriting existing blobs and skips unreferenced blobs', async () => {
    const existingId = await putBlob(new Blob([new Uint8Array([1, 1, 1])], { type: 'image/png' }));
    const project: Project = {
      ...emptyProject(),
      underlay: { imageId: existingId, widthPx: 10, heightPx: 10, cmPerPx: 1, x: 0, y: 0, opacity: 0.5, visible: true },
    };
    const crafted = new Blob([zipSync({
      'project.json': strToU8(JSON.stringify({ format: 'room-planner', version: 1, project, blobTypes: { [existingId]: 'image/png', stray: 'image/png' } })),
      [`blobs/${existingId}`]: new Uint8Array([9, 9, 9]),
      'blobs/stray': new Uint8Array([4, 2]),
    })]);
    const imported = await importProject(crafted);
    expect(imported.underlay!.imageId).not.toBe(existingId);
    expect(await bytes((await getBlob(existingId))!)).toEqual([1, 1, 1]);
    expect(await bytes((await getBlob(imported.underlay!.imageId))!)).toEqual([9, 9, 9]);
    expect(await getBlob('stray')).toBeUndefined();
  });

  test('invalid files are rejected', async () => {
    await expect(importProject(new Blob(['hello']))).rejects.toThrow(/not a Room Planner file/);
    const zip = (json: unknown) => new Blob([zipSync({ 'project.json': strToU8(JSON.stringify(json)) })]);
    await expect(importProject(zip({ format: 'other', version: 1 }))).rejects.toThrow(/not a Room Planner file/);
    await expect(importProject(zip({ format: 'room-planner', version: 2 }))).rejects.toThrow(/version/);
    await expect(importProject(zip({ format: 'room-planner', version: 1, project: { rooms: 1 } }))).rejects.toThrow(/damaged/);
  });

  test('isProject validates opening doorStyle while remaining backward-compatible', () => {
    const withDoor = (extra: Record<string, unknown>) => ({
      ...emptyProject(),
      rooms: [{
        id: 'r1', name: 'Closet',
        points: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 150 }, { x: 0, y: 150 }],
        ceilingHeight: 240, wallThickness: 10, wallColor: '#ffffff', floor: 'wood',
        openings: [{ id: 'o1', kind: 'door', wall: 0, offset: 100, width: 90, height: 203, sill: 0, ...extra }],
        layouts: [{ id: 'l1', name: 'Layout 1', items: [] }],
        activeLayoutId: 'l1',
      }],
    });
    expect(isProject(withDoor({}))).toBe(true);
    expect(isProject(withDoor({ doorStyle: 'single' }))).toBe(true);
    expect(isProject(withDoor({ doorStyle: 'bifold' }))).toBe(true);
    expect(isProject(withDoor({ doorStyle: 'sliding' }))).toBe(true);
    expect(isProject(withDoor({ doorStyle: 'french' }))).toBe(false);
    expect(isProject(withDoor({ doorStyle: 123 }))).toBe(false);
  });
});

test('persistence: autosave then reload restores the open floor plan', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await initPersistence();
  expect(useStore.getState().hydrated).toBe(true);
  await createFloorPlan();
  useStore.getState().addRoom({ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }], name: 'Saved' });
  const saved = useStore.getState().project;
  await vi.advanceTimersByTimeAsync(500);
  vi.useRealTimers();
  await new Promise((r) => setTimeout(r, 50)); // let the IndexedDB write settle

  useStore.setState({ project: emptyProject(), hydrated: false });
  await initPersistence();
  expect(useStore.getState().hydrated).toBe(true);
  expect(useStore.getState().project).toEqual(saved);
});
