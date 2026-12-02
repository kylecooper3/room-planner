import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { CM_TO_M as M, isFlat, type Issue, type ItemDef, type Layout, type PlacedItem, type Polygon, type Room, type Vec2 } from '../types';
import { useStore } from '../store/store';
import { useActiveRoom, useGetDef, useIssues, useLayout } from '../store/selectors';
import { ItemModelView } from '../models/ItemModelView';
import { withItemColors } from '../models/generate';
import { clearancePolygon, clipToConvex, doorSwingPolygon } from '../core/geometry';
import { RoomShell, floorShape } from './RoomShell';
import { Environment, type HouseBox } from './Environment';
import { OrbitRig, WalkRig, type Bounds, type LockState } from './cameras';
import { itemRotationY, planToWorld, walkStart } from './sceneMath';
import { houseColliders, housePassages, sharedWallCuts } from './walk';
import { registerView3d } from './exportPng';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { THEME } from '../theme';
import './v3-view3d.css';
import { ArrowDownToLine, Footprints, Lightbulb, Map as MapIcon, Scissors, Sun, Sunset } from 'lucide-react';

export interface View3DProps {
  /** Layout of the active room to show; defaults to the active layout. */
  layoutId?: string;
  /** Compare view: no selection changes. */
  readOnly?: boolean;
}

export type LightingPreset = 'daylight' | 'evening' | 'studio';

export interface LightingConfig {
  label: string;
  shortLabel: string;
  title: string;
  bg: string;
  ground: string;
  envIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  dirColor: string;
  dirIntensity: number;
}

export const LIGHTING_PRESETS: Record<LightingPreset, LightingConfig> = {
  daylight: {
    label: 'Daylight',
    shortLabel: 'Day',
    title: 'Natural daylight',
    bg: THEME.sceneBg,
    ground: THEME.sceneGround,
    envIntensity: 0.55,
    hemiSky: '#ffffff',
    hemiGround: '#cfc8bd',
    hemiIntensity: 0.55,
    dirColor: '#fff3e2',
    dirIntensity: 2.2,
  },
  evening: {
    label: 'Warm Evening',
    shortLabel: 'Evening',
    title: 'Warm evening ambience',
    bg: '#282b34',
    ground: '#32353f',
    envIntensity: 0.3,
    hemiSky: '#b8c7e0',
    hemiGround: '#6e5642',
    hemiIntensity: 0.4,
    dirColor: '#ffbe7b',
    dirIntensity: 1.65,
  },
  studio: {
    label: 'Studio',
    shortLabel: 'Studio',
    title: 'Bright neutral studio',
    bg: '#f4f5f7',
    ground: '#eaecef',
    envIntensity: 0.75,
    hemiSky: '#ffffff',
    hemiGround: '#dcdfe6',
    hemiIntensity: 0.75,
    dirColor: '#f8fbff',
    dirIntensity: 1.85,
  },
};

const LIGHTING_ORDER: readonly LightingPreset[] = ['daylight', 'evening', 'studio'];
const CLICK_SLOP = 4; // px: a pointer that moved more than this was a drag, not a click
const NO_ROOMS: Room[] = [];

/**
 * Live 3D render of the whole house (every room). Compare panes (a `layoutId` or `readOnly`) show only the active
 * room with the given layout. Fills its parent. Wrapper element has data-testid="view3d".
 */
export function View3D({ layoutId, readOnly = false }: View3DProps) {
  const room = useActiveRoom();
  const compare = readOnly || layoutId !== undefined;
  const allRooms = useStore((s) => (compare ? NO_ROOMS : s.project.rooms));
  const rooms = useMemo(() => (compare ? (room ? [room] : []) : allRooms).filter((r) => r.points.length >= 3), [compare, room, allRooms]);
  const walkMode = useStore((s) => s.ui.walkMode) && !compare && rooms.length > 0;
  const cutaway = useStore((s) => s.ui.cutaway);
  const [lock, setLock] = useState<LockState>('free');
  const [top, setTop] = useState(false);
  const [lighting, setLighting] = useState<LightingPreset>('daylight');
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!walkMode) setLock('free'); }, [walkMode]);
  if (rooms.length === 0) {
    return (
      <div data-testid="view3d" className="v3-root">
        <div className="v3-empty">No room yet — draw or set up a room to see it in 3D.</div>
      </div>
    );
  }
  const setWalk = (on: boolean) => useStore.getState().setUI({ walkMode: on });
  const nextLighting = LIGHTING_ORDER[(LIGHTING_ORDER.indexOf(lighting) + 1) % LIGHTING_ORDER.length];
  const LightIcon = lighting === 'daylight' ? Sun : lighting === 'evening' ? Sunset : Lightbulb;
  return (
    <div data-testid="view3d" className="v3-root" ref={rootRef}>
      <Canvas
        shadows="percentage"
        dpr={[1, 1.5]}
        frameloop={walkMode ? 'always' : 'demand'}
        camera={{ fov: 50, near: 0.05, far: 200 }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerMissed={(e) => { if (!readOnly && !walkMode && e.button === 0) useStore.getState().select(null); }}
      >
        <Scene rooms={rooms} activeRoom={room ?? rooms[0]} layoutId={layoutId} readOnly={readOnly} walkMode={walkMode} top={top} lighting={lighting}
          onLock={setLock} overlay={rootRef} setCursor={(c) => { if (rootRef.current) rootRef.current.style.cursor = c; }} />
      </Canvas>
      {!compare && (
        <div className="v3-cams app-float" role="group" aria-label="Camera">
          {/* blur: a focused button would be "clicked" by Space (jump) */}
          <button type="button" className="btn ghost" data-testid="cam-overview" aria-pressed={!walkMode} title="Orbit, pan and zoom over the whole home"
            onClick={(e) => { e.currentTarget.blur(); setWalk(false); }}><MapIcon size={15} aria-hidden /> Overview</button>
          <button type="button" className="btn ghost" data-testid="cam-walk" aria-pressed={walkMode} title="Walk around inside, first person"
            onClick={(e) => { e.currentTarget.blur(); setWalk(true); }}><Footprints size={15} aria-hidden /> Walk</button>
          {!walkMode && (
            <>
              <span className="app-float-sep" aria-hidden />
              <button type="button" className="btn ghost" data-testid="cam-top" aria-pressed={top} title="Look straight down (click again to go back)"
                onClick={(e) => { e.currentTarget.blur(); setTop((t) => !t); }}><ArrowDownToLine size={15} aria-hidden /> Top view</button>
              <button type="button" className="btn ghost" data-testid="cam-cutaway" aria-pressed={cutaway} title="Cut away near walls to see inside"
                onClick={(e) => { e.currentTarget.blur(); useStore.getState().setUI({ cutaway: !cutaway }); }}><Scissors size={15} aria-hidden /> Cutaway</button>
            </>
          )}
          <span className="app-float-sep" aria-hidden />
          <button
            type="button"
            className="btn ghost"
            data-testid="cam-lighting"
            title={`Lighting: ${LIGHTING_PRESETS[lighting].label} — switch to ${LIGHTING_PRESETS[nextLighting].label}`}
            onClick={(e) => { e.currentTarget.blur(); setLighting(nextLighting); }}
          >
            <LightIcon size={15} aria-hidden /> {LIGHTING_PRESETS[lighting].shortLabel}
          </button>
        </div>
      )}
      {!walkMode && !compare && (
        <div className="v3-tip">Drag to orbit · Right-drag or Shift+drag to pan · Wheel to zoom · Double-click the floor to walk there</div>
      )}
      {walkMode && <div className="v3-crosshair" data-testid="walk-crosshair" aria-hidden />}
      {walkMode && (
        <div className="v3-hint" data-testid="walk-hint">
          {lock === 'released'
            ? 'Click to keep walking · press Esc again or O for Overview'
            : 'Click to look around · WASD move · Shift sprint · Space jump · Esc release mouse'}
        </div>
      )}
    </div>
  );
}

function boundsOf(rooms: Room[]): { bounds: Bounds; houseBox: HouseBox } {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let padMinX = Infinity, padMaxX = -Infinity, padMinY = Infinity, padMaxY = -Infinity;
  for (const r of rooms) {
    const t = r.wallThickness;
    for (const p of r.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (p.x - t < padMinX) padMinX = p.x - t;
      if (p.x + t > padMaxX) padMaxX = p.x + t;
      if (p.y - t < padMinY) padMinY = p.y - t;
      if (p.y + t > padMaxY) padMaxY = p.y + t;
    }
  }
  return {
    bounds: { cx: ((minX + maxX) / 2) * M, cz: ((minY + maxY) / 2) * M, span: Math.hypot(maxX - minX, maxY - minY) * M },
    houseBox: { minX: padMinX * M, maxX: padMaxX * M, minZ: padMinY * M, maxZ: padMaxY * M },
  };
}

type Entry = { item: PlacedItem; def: ItemDef };
const entriesOf = (layout: Layout | null | undefined, getDef: (id: string) => ItemDef | undefined): Entry[] => (layout?.items ?? [])
  .map((item) => ({ item, def: getDef(item.defId) }))
  .filter((x): x is Entry => !!x.def);

interface SceneProps {
  rooms: Room[]; activeRoom: Room; layoutId?: string; readOnly: boolean; walkMode: boolean; top: boolean; lighting: LightingPreset;
  setCursor: (c: string) => void; onLock: (s: LockState) => void;
  /** DOM parent for issue labels. */
  overlay: RefObject<HTMLDivElement | null>;
}

function Scene({ rooms, activeRoom, layoutId, readOnly, walkMode, top, lighting, setCursor, onLock, overlay }: SceneProps) {
  const light = LIGHTING_PRESETS[lighting];
  const layout = useLayout(layoutId);
  const getDef = useGetDef();
  const issues = useIssues(layoutId);
  const selection = useStore((s) => s.ui.selection);
  const cutaway = useStore((s) => s.ui.cutaway);
  const showClearances = useStore((s) => s.ui.showClearances);
  const [hovered, setHovered] = useState<string | null>(null);

  const { bounds, houseBox } = useMemo(() => boundsOf(rooms), [rooms]);

  // Door passages only change with the shell geometry (not with furniture moves), so memoise on that.
  const shellKey = JSON.stringify(rooms.map((r) => [r.points, r.openings, r.wallThickness]));
  const passages = useMemo(() => housePassages(rooms), [shellKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Per room: its door passages plus cut-outs where a neighbour owns the shared wall: every shared wall is built once (as in
  // 2D), by its owner, which keeps it visible under cutaway (sharedWallCuts' `shared`) — no overlapping copies, no gaps.
  const shared = useMemo(() => sharedWallCuts(rooms), [shellKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const roomPassages = useMemo(() => shared.map(({ cuts }) => (cuts.length ? [...passages, ...cuts] : passages)), [shared, passages]);
  const colliders = useMemo(() => (walkMode ? houseColliders(rooms, passages, getDef) : []), [walkMode, rooms, passages, getDef]);

  const messages = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const is of issues) for (const id of is.itemIds) m.set(id, [...(m.get(id) ?? []), is.message]);
    return m;
  }, [issues]);

  const activeItems = useMemo(() => entriesOf(layout, getDef), [layout, getDef]);
  const litLampIds = useMemo(() => {
    const ids = new Set<string>();
    if (lighting !== 'evening') return ids;
    for (const r of rooms) {
      const entries = r.id === activeRoom.id
        ? activeItems
        : entriesOf(r.layouts.find((l) => l.id === r.activeLayoutId), getDef);
      for (const { item, def } of entries) {
        if (def.model.kind === 'parametric' && def.model.category === 'lamp') {
          ids.add(item.id);
          if (ids.size >= 4) return ids;
        }
      }
    }
    return ids;
  }, [lighting, rooms, activeRoom.id, activeItems, getDef]);
  const start = useMemo(() => walkStart(activeRoom, activeItems.filter(({ def }) => !isFlat(def)).map(({ item, def }) => ({ item, size: def.size }))),
    [activeRoom, activeItems]);
  const drop = useRef<{ pos: Vec2; yaw: number } | null>(null); // set by double-clicking the floor
  useEffect(() => { if (!walkMode) drop.current = null; }, [walkMode]);
  const begin = drop.current ?? start;

  const selectedId = selection?.type === 'item' ? selection.id : null;
  const canSelect = !readOnly && !walkMode;

  useEffect(() => () => setCursor(''), [setCursor]);

  // Plan level: a click on a room highlights it (Open in the inspector goes in). Room level: clicks never switch rooms.
  const onFloorClick = (e: ThreeEvent<MouseEvent>, roomId: string) => {
    if (!canSelect || e.delta > CLICK_SLOP) return;
    e.stopPropagation();
    const s = useStore.getState();
    if (s.ui.roomOpen) s.select(null); else s.focusRoom(roomId);
  };
  const onFloorDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    if (!canSelect) return;
    e.stopPropagation();
    const d = e.camera.getWorldDirection(new THREE.Vector3());
    drop.current = { pos: { x: e.point.x / M, y: e.point.z / M }, yaw: Math.hypot(d.x, d.z) > 1e-3 ? Math.atan2(-d.x, -d.z) : 0 };
    useStore.getState().setUI({ walkMode: true });
  };

  return (
    <>
      <color attach="background" args={[light.bg]} />
      <Registrar readOnly={readOnly} />
      <Lights bounds={bounds} preset={light} />
      <Environment bounds={bounds} houseBox={houseBox} lighting={lighting} groundColor={light.ground} />
      {rooms.map((room, ri) => {
        const active = room.id === activeRoom.id;
        return (
          <group key={room.id} name={`room:${room.id}`}>
            <RoomShell room={room} cutaway={cutaway && !walkMode} showCeiling={walkMode} passages={roomPassages[ri]} neighbourWalls={shared[ri]?.full} alwaysShown={shared[ri]?.shared} allRooms={rooms} onFloorClick={(e) => onFloorClick(e, room.id)} onFloorDoubleClick={onFloorDoubleClick} />
            <RoomItems
              room={room}
              items={active ? activeItems : undefined}
              getDef={getDef}
              messages={active ? messages : undefined}
              selectedId={active ? selectedId : null}
              hovered={hovered}
              litLampIds={litLampIds}
              overlay={overlay}
              onClick={(id, e) => {
                e.stopPropagation();
                if (!canSelect || e.delta > CLICK_SLOP) return;
                const s = useStore.getState();
                if (!s.ui.roomOpen) s.focusRoom(room.id);
                else if (active) s.select({ type: 'item', id });
              }}
              onHover={(id, on) => {
                setHovered((h) => (on ? id : h === id ? null : h));
                if (canSelect) setCursor(on ? 'pointer' : '');
              }}
            />
          </group>
        );
      })}
      {/* The toggle hides only the neutral zones: red issue zones always show (as in 2D). */}
      <Overlays room={activeRoom} items={activeItems} issues={issues} showNeutral={showClearances} />
      <OrbitRig bounds={bounds} enabled={!walkMode} top={top} />
      {walkMode && <WalkRig start={begin.pos} yaw={begin.yaw} colliders={colliders} onLock={onLock} />}
    </>
  );
}

interface RoomItemsProps {
  room: Room;
  /** Pre-resolved items (the active room); others use their active layout. */
  items?: Entry[];
  getDef: (id: string) => ItemDef | undefined;
  /** Issue messages: only the active room shows issues. */
  messages?: Map<string, string[]>;
  selectedId: string | null;
  hovered: string | null;
  litLampIds: ReadonlySet<string>;
  overlay: RefObject<HTMLDivElement | null>;
  onClick: (id: string, e: ThreeEvent<MouseEvent>) => void;
  onHover: (id: string, on: boolean) => void;
}

function RoomItems({ room, items, getDef, messages, selectedId, hovered, litLampIds, overlay, onClick, onHover }: RoomItemsProps) {
  const layout = room.layouts.find((l) => l.id === room.activeLayoutId);
  const own = useMemo(() => (items ? null : entriesOf(layout, getDef)), [items, layout, getDef]);
  return (
    <>
      {(items ?? own ?? []).map(({ item, def }) => (
        <ItemNode
          key={item.id}
          item={item}
          def={def}
          highlight={messages?.has(item.id) ? 'error' : item.id === selectedId ? 'selected' : 'none'}
          emitLight={litLampIds.has(item.id)}
          overlay={overlay}
          label={hovered === item.id || item.id === selectedId ? messages?.get(item.id) : undefined}
          onClick={(e) => onClick(item.id, e)}
          onHover={(on) => onHover(item.id, on)}
        />
      ))}
    </>
  );
}

declare global {
  /** Read-only test hook (e2e): the editable 3D view's camera. */
  interface Window { __view3d?: { camera(): { position: number[]; direction: number[]; target: number[] | null }; rooms(): string[] } }
}

function Registrar({ readOnly }: { readOnly: boolean }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const off = registerView3d({ readOnly, get: () => { const s = get(); return { gl: s.gl, scene: s.scene, camera: s.camera }; } });
    if (readOnly) return off;
    const hook = {
      camera: () => {
        const { camera, controls } = get();
        const target = (controls as unknown as { target?: THREE.Vector3 } | null)?.target;
        return { position: camera.position.toArray(), direction: camera.getWorldDirection(new THREE.Vector3()).toArray(), target: target ? target.toArray() : null };
      },
      rooms: () => get().scene.children.filter((o) => o.name.startsWith('room:')).map((o) => o.name.slice(5)),
    };
    window.__view3d = hook;
    return () => { off(); if (window.__view3d === hook) delete window.__view3d; };
  }, [get, readOnly]);
  return null;
}

/** Image-based lighting from three's procedural RoomEnvironment (built locally: no HDRI download, works offline). */
function useRoomEnvironment(intensity: number) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    scene.environment = env;
    invalidate();
    return () => { if (scene.environment === env) scene.environment = null; env.dispose(); };
  }, [gl, scene, invalidate]);
  useEffect(() => {
    scene.environmentIntensity = intensity;
    invalidate();
  }, [scene, intensity, invalidate]);
}

function Lights({ bounds, preset }: { bounds: Bounds; preset: LightingConfig }) {
  const { cx, cz, span } = bounds;
  const target = useMemo(() => new THREE.Object3D(), []);
  const r = span / 2 + 1;
  useRoomEnvironment(preset.envIntensity);
  return (
    <>
      <hemisphereLight args={[preset.hemiSky, preset.hemiGround, preset.hemiIntensity]} />
      <primitive object={target} position={[cx, 0, cz]} />
      <directionalLight
        target={target}
        color={preset.dirColor}
        position={[cx + r * 0.8, r * 2 + 2, cz + r * 0.5]}
        intensity={preset.dirIntensity}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-radius={4}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-camera-left={-r}
        shadow-camera-right={r}
        shadow-camera-top={r}
        shadow-camera-bottom={-r}
        shadow-camera-near={0.5}
        shadow-camera-far={r * 5 + 4}
      />
    </>
  );
}

interface ItemNodeProps {
  item: PlacedItem;
  def: ItemDef;
  highlight: 'none' | 'selected' | 'error';
  emitLight: boolean;
  label?: string[];
  onClick: (e: ThreeEvent<MouseEvent>) => void;
  onHover: (on: boolean) => void;
  overlay: RefObject<HTMLDivElement | null>;
}

function ItemNode({ item, def, highlight, emitLight, label, onClick, onHover, overlay }: ItemNodeProps) {
  const ref = useRef<THREE.Group>(null);
  const flat = isFlat(def);
  const look = useMemo(() => withItemColors(def, item.colors), [def, item.colors]);
  useEffect(() => {
    ref.current?.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = !flat; o.receiveShadow = true; } });
  }, [flat, look.model, def.size]);
  return (
    <group
      ref={ref}
      position={planToWorld(item.x, item.y, flat ? 0.002 : 0)}
      rotation-y={itemRotationY(item.rotation)}
      onClick={onClick}
      onPointerOver={(e) => { e.stopPropagation(); onHover(true); }}
      onPointerOut={() => onHover(false)}
    >
      <ItemModelView model={look.model} size={def.size} highlight={highlight} />
      {emitLight && (
        <pointLight color="#ffdca8" intensity={1.2} distance={4.5} decay={2} position={[0, def.size.h * M * 0.85, 0]} />
      )}
      {label && label.length > 0 && (
        <Label3D overlay={overlay} position={[0, def.size.h * M + 0.25, 0]} lines={label} />
      )}
    </group>
  );
}

/**
 * Issue label: a plain DOM element in `overlay`, moved every frame to the projected anchor. (drei's <Html> creates a
 * React root per label, which crashes — removeChild NotFoundError — when the canvas unmounts with a label showing.)
 */
function Label3D({ overlay, position, lines }: { overlay: RefObject<HTMLDivElement | null>; position: [number, number, number]; lines: string[] }) {
  const anchor = useRef<THREE.Group>(null);
  const el = useMemo(() => document.createElement('div'), []);
  const v = useMemo(() => new THREE.Vector3(), []);
  useLayoutEffect(() => {
    el.className = 'v3-label v3-label-float';
    overlay.current?.appendChild(el);
    return () => el.remove();
  }, [el, overlay]);
  useLayoutEffect(() => {
    el.replaceChildren(...lines.map((l) => Object.assign(document.createElement('div'), { textContent: l })));
  }, [el, lines]);
  useFrame(({ camera, size }) => {
    if (!anchor.current) return;
    anchor.current.getWorldPosition(v).project(camera);
    el.style.display = v.z > 1 ? 'none' : '';
    el.style.transform = `translate(${(v.x + 1) / 2 * size.width}px, ${(1 - v.y) / 2 * size.height}px) translate(-50%, -50%)`;
  });
  return <group ref={anchor} position={position} />;
}

function FlatPoly({ poly, color, opacity, lift }: { poly: Polygon; color: string; opacity: number; lift: number }) {
  const geo = useMemo(() => floorShape(poly), [poly]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo} rotation-x={-Math.PI / 2} position-y={lift} raycast={() => null} renderOrder={1}>
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}

function Overlays({ room, items, issues, showNeutral }: { room: Room; items: Entry[]; issues: Issue[]; showNeutral: boolean }) {
  const neutral = useMemo(() => {
    const polys: Polygon[] = [];
    if (!showNeutral) return polys;
    for (const { item, def } of items) for (const z of def.clearances) polys.push(clearancePolygon(item, def.size, z));
    for (const o of room.openings) {
      if (o.kind !== 'door' || o.swing?.side !== 'in') continue;
      const p = doorSwingPolygon(room.points, o);
      if (p) polys.push(p);
    }
    // Zones are convex: clipping to the room keeps a clearance past a wall from spilling onto the ground outside.
    return polys.map((p) => clipToConvex(room.points, p)).filter((p) => p.length);
  }, [items, room.points, room.openings, showNeutral]);
  const zones = useMemo(() => issues.flatMap((is) => {
    const z = is.zone && clipToConvex(room.points, is.zone);
    return z && z.length ? [{ id: is.id, z }] : [];
  }), [issues, room.points]);
  return (
    <>
      {neutral.map((p, i) => <FlatPoly key={`n${i}`} poly={p} color={THEME.accent} opacity={0.1} lift={0.004} />)}
      {zones.map(({ id, z }) => <FlatPoly key={id} poly={z} color={THEME.danger} opacity={0.3} lift={0.006} />)}
    </>
  );
}
