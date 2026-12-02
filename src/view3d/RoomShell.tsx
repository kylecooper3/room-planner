import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { CM_TO_M as M, type Opening, type Room, type Vec2 } from '../types';
import { getSurfaceMaterial, SurfaceMaterial, type Surface } from '../models/materials';
import { THEME } from '../theme';
import { buildWalls, ceilingLightPositions, isClosetRoom, isExteriorOpen, isPatioRoom, splitWall, wallFacesAway, type WallInfo } from './sceneMath';
import { housePassages, passageHole, type Passage } from './walk';
import { FLOOR_ROUGHNESS, floorTexture, PATIO_FLOOR_ROUGHNESS, patioFloorTexture } from './floorTexture';

const KERB = 10;
const FRAME_COLOR = '#f4f3f0';
const CROWN_COLOR = '#f5f4ef';
const DOOR_COLOR = '#ebe8e2';
const RAIL_COLOR = '#36393f';
/** Baseboard height and thickness (cm). */
const BASE_H = 8, BASE_T = 1.2;
/** Crown moulding profile dimensions (cm). */
const CROWN_H = 6, CROWN_BACK_D = 1.8, CROWN_LIP_H = 2.6, CROWN_LIP_D = 4.2;
/** Architectural patio railing dimensions (cm). */
const RAIL_H = 105, RAIL_BOTTOM_Y = 8.5, RAIL_POST_W = 4.8, RAIL_BALUSTER_W = 1.5;
/** Built-in closet shelf & hanging rod dimensions (cm). */
const SHELF_D = 32, SHELF_T = 2.5, SHELF_Y = 175, ROD_Y = 165, ROD_D = 20;

const unitBox = new THREE.BoxGeometry(1, 1, 1);
const rodGeo = new THREE.CylinderGeometry(0.014, 0.014, 1, 12);
const fixtureTrimGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.018, 24);
const fixtureDiffuserGeo = new THREE.CylinderGeometry(0.145, 0.145, 0.022, 24);
const ceilingLightTrimMat = new THREE.MeshStandardMaterial({ color: '#e6e5e0', roughness: 0.38, metalness: 0.2 });
const ceilingLightGlowMat = new THREE.MeshStandardMaterial({
  color: '#fff9ed',
  emissive: new THREE.Color('#ffdfa8'),
  emissiveIntensity: 1.35,
  roughness: 0.25,
  metalness: 0,
});

/** Box in metres. */
function Box({ size, pos, rotY = 0, color, surface = 'paint' }: { size: [number, number, number]; pos: [number, number, number]; rotY?: number; color: string; surface?: Surface }) {
  const glass = surface === 'glass';
  return (
    <mesh geometry={unitBox} scale={size} position={pos} rotation-y={rotY} castShadow={!glass} receiveShadow={!glass}>
      <SurfaceMaterial color={color} surface={surface} />
    </mesh>
  );
}

/** Wall piece: matte paint, with a dark "cut" cap on top when it reaches the ceiling (reads as a section from above). */
function WallBox({ size, pos, color, cap }: { size: [number, number, number]; pos: [number, number, number]; color: string; cap: boolean }) {
  const mats = useMemo(() => {
    const paint = getSurfaceMaterial(color, 'paint');
    // BoxGeometry groups: +x, -x, +y, -y, +z, -z
    return cap ? [paint, paint, getSurfaceMaterial(THEME.planWall, 'paint'), paint, paint, paint] : paint;
  }, [color, cap]);
  return <mesh geometry={unitBox} scale={size} position={pos} material={mats} castShadow receiveShadow />;
}

/**
 * A corner wedge: the triangle between a wall's end and the mitred corner (wall-local plan cm: [u along the wall, z across]),
 * full height, dark top like the wall caps. Two neighbouring wedges fill a convex corner at any angle.
 */
function WallWedge({ tri, height, color }: { tri: [number, number][]; height: number; color: string }) {
  const key = JSON.stringify(tri);
  const geo = useMemo(() => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(tri.map(([u, z]) => new THREE.Vector2(u * M, -z * M))), { depth: height * M, bevelEnabled: false });
    g.rotateX(-Math.PI / 2); // shape plane → floor, extruded up
    return g;
  }, [key, height]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => geo.dispose(), [geo]);
  // ExtrudeGeometry groups: 0 = the two triangle faces (top, bottom), 1 = the sides.
  const mats = useMemo(() => [getSurfaceMaterial(THEME.planWall, 'paint'), getSurfaceMaterial(color, 'paint')], [color]);
  return <mesh geometry={geo} material={mats} castShadow receiveShadow />;
}

/** Plan polygon → ShapeGeometry lying on the floor (use with rotation-x = -π/2); UVs are in metres. */
export function floorShape(points: Vec2[]): THREE.ShapeGeometry {
  return new THREE.ShapeGeometry(new THREE.Shape(points.map((p) => new THREE.Vector2(p.x * M, -p.y * M))));
}

function Door({ o, w, t }: { o: Opening; w: WallInfo; t: number }) {
  const u0 = Math.max(0, o.offset - o.width / 2), u1 = Math.min(w.length, o.offset + o.width / 2);
  const width = u1 - u0, h = o.height, s = w.side, zc = -s * t / 2, f = 5;
  if (width <= 2 * f) return null;
  const style = o.doorStyle ?? 'single';
  const inner = width - 2 * f;
  const jambs = (
    <>
      <Box size={[f * M, h * M, (t + 2) * M]} pos={[(u0 + f / 2) * M, (o.sill + h / 2) * M, zc * M]} color={FRAME_COLOR} />
      <Box size={[f * M, h * M, (t + 2) * M]} pos={[(u1 - f / 2) * M, (o.sill + h / 2) * M, zc * M]} color={FRAME_COLOR} />
      <Box size={[width * M, f * M, (t + 2) * M]} pos={[(u0 + width / 2) * M, (o.sill + h - f / 2) * M, zc * M]} color={FRAME_COLOR} />
    </>
  );

  if (style === 'sliding') {
    const panelW = inner * 0.54;
    const panelH = Math.max(10, h - f - 2.5);
    const panelY = o.sill + panelH / 2;
    const isPatioSlider = o.width >= 140;
    const panels = [
      { u: u0 + f + panelW / 2, z: zc + s * 1.8, handleSide: 1 },
      { u: u1 - f - panelW / 2, z: zc - s * 1.8, handleSide: -1 },
    ];
    return (
      <>
        {jambs}
        {/* Top sliding track rail */}
        <Box size={[inner * M, 2.4 * M, 6 * M]} pos={[(u0 + width / 2) * M, (o.sill + h - f - 1.2) * M, zc * M]} color="#8d8f93" surface="metal" />
        {panels.map((p, idx) => {
          if (isPatioSlider) {
            const sf = 6;
            const glassW = Math.max(4, panelW - 2 * sf);
            const glassH = Math.max(4, panelH - 2 * sf);
            return (
              <group key={idx}>
                <Box size={[panelW * M, sf * M, 3 * M]} pos={[p.u * M, (o.sill + sf / 2) * M, p.z * M]} color={FRAME_COLOR} />
                <Box size={[panelW * M, sf * M, 3 * M]} pos={[p.u * M, (o.sill + panelH - sf / 2) * M, p.z * M]} color={FRAME_COLOR} />
                <Box size={[sf * M, glassH * M, 3 * M]} pos={[(p.u - panelW / 2 + sf / 2) * M, panelY * M, p.z * M]} color={FRAME_COLOR} />
                <Box size={[sf * M, glassH * M, 3 * M]} pos={[(p.u + panelW / 2 - sf / 2) * M, panelY * M, p.z * M]} color={FRAME_COLOR} />
                <Box size={[glassW * M, glassH * M, 1 * M]} pos={[p.u * M, panelY * M, p.z * M]} color="#cfe0e8" surface="glass" />
                <Box
                  size={[2 * M, 18 * M, 4.5 * M]}
                  pos={[(p.u + p.handleSide * (panelW / 2 - sf / 2)) * M, (o.sill + 100) * M, p.z * M]}
                  color="#7b7e84"
                  surface="metal"
                />
              </group>
            );
          }
          return (
            <group key={idx}>
              <Box size={[panelW * M, panelH * M, 3 * M]} pos={[p.u * M, panelY * M, p.z * M]} color={DOOR_COLOR} />
              <Box
                size={[2 * M, 14 * M, 4 * M]}
                pos={[(p.u + p.handleSide * (panelW / 2 - 5)) * M, (o.sill + 100) * M, p.z * M]}
                color="#8d8f93"
                surface="metal"
              />
            </group>
          );
        })}
      </>
    );
  }

  if (style === 'bifold') {
    const inward = (o.swing?.side ?? 'in') === 'in';
    const zs = inward ? s : -s;
    const pw = Math.max(4, inner / 4 - 0.3);
    const leafH = Math.max(10, h - f - 2);
    const leafY = o.sill + leafH / 2;
    const ang = (50 * Math.PI) / 180;
    const dx = pw * Math.cos(ang), dz = pw * Math.sin(ang);
    const uL = u0 + f, uR = u1 - f;
    const leaves = [
      // Left V-folded pair
      { cx: uL + dx / 2, cz: zc + zs * dz / 2, rotY: -Math.atan2(zs * dz, dx) },
      { cx: uL + 1.5 * dx, cz: zc + zs * dz / 2, rotY: -Math.atan2(-zs * dz, dx) },
      // Right V-folded pair
      { cx: uR - dx / 2, cz: zc + zs * dz / 2, rotY: -Math.atan2(zs * dz, -dx) },
      { cx: uR - 1.5 * dx, cz: zc + zs * dz / 2, rotY: -Math.atan2(-zs * dz, -dx) },
    ];
    return (
      <>
        {jambs}
        {/* Top bi-fold track */}
        <Box size={[inner * M, 2 * M, 3.5 * M]} pos={[(u0 + width / 2) * M, (o.sill + h - f - 1) * M, zc * M]} color="#9a9da3" surface="metal" />
        {leaves.map((l, idx) => (
          <Box
            key={idx}
            size={[pw * M, leafH * M, 3 * M]}
            pos={[l.cx * M, leafY * M, l.cz * M]}
            rotY={l.rotY}
            color={DOOR_COLOR}
          />
        ))}
        {/* Small pull knobs on each folded pair */}
        <Box size={[2.6 * M, 2.6 * M, 3.5 * M]} pos={[(uL + dx * 1.15) * M, (o.sill + 100) * M, (zc + zs * (dz * 0.85 + 2.2)) * M]} color="#8d8f93" surface="metal" />
        <Box size={[2.6 * M, 2.6 * M, 3.5 * M]} pos={[(uR - dx * 1.15) * M, (o.sill + 100) * M, (zc + zs * (dz * 0.85 + 2.2)) * M]} color="#8d8f93" surface="metal" />
      </>
    );
  }

  const hinge = o.swing?.hinge ?? 'start', inward = (o.swing?.side ?? 'in') === 'in';
  const dirU = hinge === 'start' ? 1 : -1, zs = inward ? s : -s, ajar = 35 * Math.PI / 180;
  const hu = hinge === 'start' ? u0 + f : u1 - f, hz = inward ? 0 : -s * t;
  const leaf = inner, vx = dirU * Math.cos(ajar), vz = zs * Math.sin(ajar);
  return (
    <>
      {jambs}
      <Box
        size={[leaf * M, (h - f - 1) * M, 4 * M]}
        pos={[(hu + vx * leaf / 2) * M, (o.sill + (h - f - 1) / 2) * M, (hz + vz * leaf / 2) * M]}
        rotY={-Math.atan2(vz, vx)}
        color={DOOR_COLOR}
      />
      {/* lever handle, on both faces of the leaf */}
      <Box
        size={[12 * M, 2 * M, 10 * M]}
        pos={[(hu + vx * (leaf - 8)) * M, (o.sill + 100) * M, (hz + vz * (leaf - 8)) * M]}
        rotY={-Math.atan2(vz, vx)}
        color="#8d8f93"
        surface="metal"
      />
    </>
  );
}

function Window({ o, w, t }: { o: Opening; w: WallInfo; t: number }) {
  const u0 = Math.max(0, o.offset - o.width / 2), u1 = Math.min(w.length, o.offset + o.width / 2);
  const width = u1 - u0, h = o.height, zc = -w.side * t / 2, f = 5, d = (t + 2) * M;
  if (width <= 2 * f || h <= 2 * f) return null;
  const cu = (u0 + u1) / 2, cy = o.sill + h / 2;
  const sillU0 = Math.max(0, u0 - 3), sillU1 = Math.min(w.length, u1 + 3);
  const sillW = sillU1 - sillU0, sillCu = (sillU0 + sillU1) / 2;
  const sillH = 2.6, sillD = t + 6, sillZ = zc + w.side * 2;
  return (
    <>
      <Box size={[width * M, f * M, d]} pos={[cu * M, (o.sill + f / 2) * M, zc * M]} color={FRAME_COLOR} />
      <Box size={[width * M, f * M, d]} pos={[cu * M, (o.sill + h - f / 2) * M, zc * M]} color={FRAME_COLOR} />
      <Box size={[f * M, (h - 2 * f) * M, d]} pos={[(u0 + f / 2) * M, cy * M, zc * M]} color={FRAME_COLOR} />
      <Box size={[f * M, (h - 2 * f) * M, d]} pos={[(u1 - f / 2) * M, cy * M, zc * M]} color={FRAME_COLOR} />
      {/* Interior protruding sill ledge */}
      <Box size={[sillW * M, sillH * M, sillD * M]} pos={[sillCu * M, o.sill * M, sillZ * M]} color={FRAME_COLOR} />
      {/* Vertical center mullion on wide windows */}
      {width >= 100 && <Box size={[3 * M, (h - 2 * f) * M, 3.5 * M]} pos={[cu * M, cy * M, zc * M]} color={FRAME_COLOR} />}
      <Box size={[(width - 2 * f) * M, (h - 2 * f) * M, 1 * M]} pos={[cu * M, cy * M, zc * M]} color="#cfe0e8" surface="glass" />
    </>
  );
}

function Fixture({ o, w }: { o: Opening; w: WallInfo }) {
  const depth = o.kind === 'radiator' ? 8 : 1.5;
  const color = o.kind === 'radiator' ? '#efeeeb' : '#f7f7f5';
  return <Box size={[o.width * M, o.height * M, depth * M]} pos={[o.offset * M, (o.sill + o.height / 2) * M, w.side * depth / 2 * M]} color={color} />;
}

/** Architectural 105 cm balcony/patio railing along an exterior 'open' wall segment. */
function PatioRailing({ o, w, t }: { o: Opening; w: WallInfo; t: number }) {
  const u0 = Math.max(0, o.offset - o.width / 2);
  const u1 = Math.min(w.length, o.offset + o.width / 2);
  const span = u1 - u0;

  const zc = -w.side * (t / 2) * M;
  const topRailH = 4.5;
  const topRailD = 6.0;
  const botRailH = 3.2;
  const botRailD = 4.0;
  const postTop = RAIL_H - topRailH;

  // End posts + evenly spaced intermediate posts (<= 145 cm apart)
  const posts = useMemo(() => {
    if (span < 12) return [];
    const start = u0 + RAIL_POST_W / 2;
    const end = u1 - RAIL_POST_W / 2;
    if (end <= start + 1) return [(u0 + u1) / 2];
    const segs = Math.max(1, Math.ceil((end - start) / 145));
    const list: number[] = [];
    for (let i = 0; i <= segs; i++) list.push(start + ((end - start) * i) / segs);
    return list;
  }, [span, u0, u1]);

  // Vertical balusters spaced ~11 cm apart, skipping positions colliding with posts
  const balusters = useMemo(() => {
    if (span < 12) return [];
    const list: number[] = [];
    const step = 11;
    const first = u0 + RAIL_POST_W + 6;
    const last = u1 - RAIL_POST_W - 6;
    for (let u = first; u <= last; u += step) {
      if (posts.some((pu) => Math.abs(u - pu) < RAIL_POST_W * 0.85)) continue;
      list.push(u);
    }
    return list;
  }, [span, u0, u1, posts]);

  const balusterRef = useRef<THREE.InstancedMesh>(null);
  const balusterH = (postTop - (RAIL_BOTTOM_Y + botRailH / 2)) * M;
  const balusterY = ((RAIL_BOTTOM_Y + botRailH / 2 + postTop) / 2) * M;
  const railMat = useMemo(() => getSurfaceMaterial(RAIL_COLOR, 'metal'), []);

  useLayoutEffect(() => {
    if (span < 12) return;
    const mesh = balusterRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < balusters.length; i++) {
      dummy.position.set(balusters[i] * M, balusterY, zc);
      dummy.scale.set(RAIL_BALUSTER_W * M, balusterH, RAIL_BALUSTER_W * M);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [span, balusters, balusterH, balusterY, zc]);

  if (span < 12) return null;

  return (
    <group name="patio-railing">
      {/* Top handrail */}
      <Box
        size={[span * M, topRailH * M, topRailD * M]}
        pos={[((u0 + u1) / 2) * M, (RAIL_H - topRailH / 2) * M, zc]}
        color={RAIL_COLOR}
        surface="metal"
      />
      {/* Bottom rail */}
      <Box
        size={[span * M, botRailH * M, botRailD * M]}
        pos={[((u0 + u1) / 2) * M, RAIL_BOTTOM_Y * M, zc]}
        color={RAIL_COLOR}
        surface="metal"
      />
      {/* Corner / intermediate posts */}
      {posts.map((pu, idx) => (
        <Box
          key={idx}
          size={[RAIL_POST_W * M, postTop * M, RAIL_POST_W * M]}
          pos={[pu * M, (postTop / 2) * M, zc]}
          color={RAIL_COLOR}
          surface="metal"
        />
      ))}
      {/* Vertical balusters (single instanced draw call) */}
      {balusters.length > 0 && (
        <instancedMesh
          ref={balusterRef}
          args={[unitBox, railMat, balusters.length]}
          castShadow
          receiveShadow
        />
      )}
    </group>
  );
}

/** Recessed / flush ceiling light fixture with warm glowing diffuser. */
function CeilingFixture({ pos, ceilingY, emitLight }: { pos: Vec2; ceilingY: number; emitLight: boolean }) {
  return (
    <group position={[pos.x * M, ceilingY, pos.y * M]} name="ceiling-fixture">
      <mesh geometry={fixtureTrimGeo} material={ceilingLightTrimMat} position-y={-0.009} raycast={() => null} />
      <mesh geometry={fixtureDiffuserGeo} material={ceilingLightGlowMat} position-y={-0.015} raycast={() => null} />
      {emitLight && (
        <pointLight
          position={[0, -0.14, 0]}
          color="#ffebd0"
          intensity={0.55}
          distance={6.5}
          decay={2}
        />
      )}
    </group>
  );
}

interface WallRefs { full: THREE.Group | null; kerb: THREE.Group | null }

interface RoomShellProps {
  room: Room; cutaway: boolean;
  /** Render a matte ceiling plane at ceilingHeight (used in first-person Walk mode). */
  showCeiling?: boolean;
  /** Door passages of the whole house: cut out of this room's walls wherever they cross them. */
  passages?: Passage[];
  /** Walls a neighbour builds along their whole length (buildWalls' `neighbourWalls`). */
  neighbourWalls?: ReadonlySet<number>;
  /** Walls cutaway never hides (shared with a neighbour: always the far wall of one of the two rooms). */
  alwaysShown?: ReadonlySet<number>;
  /** All rooms in the house, used to detect whether a patio 'open' wall faces outdoors vs another room. */
  allRooms?: readonly Room[];
  onFloorClick?: (e: ThreeEvent<MouseEvent>) => void;
  onFloorDoubleClick?: (e: ThreeEvent<MouseEvent>) => void;
}

export function RoomShell({ room, cutaway, showCeiling = false, passages, neighbourWalls, alwaysShown, allRooms, onFloorClick, onFloorDoubleClick }: RoomShellProps) {
  const patio = useMemo(() => isPatioRoom(room.name), [room.name]);
  const closet = useMemo(() => isClosetRoom(room.name), [room.name]);
  const walls = useMemo(() => buildWalls(room, passages, neighbourWalls), [room.points, room.openings, room.wallThickness, room.ceilingHeight, passages, neighbourWalls]);
  const floorGeo = useMemo(() => floorShape(room.points), [room.points]);
  useEffect(() => () => floorGeo.dispose(), [floorGeo]);
  const tex = useMemo(() => (patio ? patioFloorTexture() : floorTexture(room.floor)), [patio, room.floor]);
  const ceilingLights = useMemo(() => (showCeiling && !patio ? ceilingLightPositions(room.points) : []), [showCeiling, patio, room.points]);
  const otherRooms = useMemo(() => (allRooms ?? []).filter((r) => r.id !== room.id), [allRooms, room.id]);
  const otherPassages = useMemo(() => (closet ? housePassages(otherRooms) : []), [closet, otherRooms]);
  const refs = useRef<WallRefs[]>([]);
  const t = room.wallThickness, H = room.ceilingHeight, color = room.wallColor;
  const closetShelves = useMemo<(readonly [number, number] | null)[]>(() => {
    if (!closet || H < SHELF_Y + 15) return walls.map(() => null);
    const eligible = walls.map((w) => {
      if (w.length < 50 || w.openings.length > 0) return false;
      const u = { x: Math.cos(w.angle), y: Math.sin(w.angle) };
      const out = { x: -w.normalIn.x, y: -w.normalIn.y };
      return !otherPassages.some((p) => passageHole(w.a, u, out, w.length, t, p) !== null);
    });
    const n = walls.length;
    return walls.map((w, i) => {
      if (!eligible[i]) return null;
      const prev = (i - 1 + n) % n, next = (i + 1) % n;
      const prevWins = eligible[prev] && (walls[prev].length > w.length + 0.1 || (Math.abs(walls[prev].length - w.length) <= 0.1 && prev < i));
      const nextWins = eligible[next] && (walls[next].length > w.length + 0.1 || (Math.abs(walls[next].length - w.length) <= 0.1 && next < i));
      const u0 = prevWins ? SHELF_D + 0.5 : 1.5;
      const u1 = w.length - (nextWins ? SHELF_D + 0.5 : 1.5);
      return u1 - u0 >= 35 ? ([u0, u1] as const) : null;
    });
  }, [closet, H, walls, otherPassages, t]);

  useFrame(({ camera }) => {
    const cx = camera.position.x / M, cy = camera.position.z / M;
    for (let i = 0; i < walls.length; i++) {
      const r = refs.current[i];
      if (!r?.full || !r.kerb) continue;
      const hide = cutaway && !alwaysShown?.has(i) && wallFacesAway(walls[i], cx, cy);
      r.full.visible = !hide;
      r.kerb.visible = hide;
    }
  });

  return (
    <group>
      <mesh geometry={floorGeo} rotation-x={-Math.PI / 2} receiveShadow onClick={onFloorClick} onDoubleClick={onFloorDoubleClick}>
        <meshStandardMaterial
          map={tex}
          color={tex ? '#ffffff' : '#c8b6a0'}
          roughness={patio ? PATIO_FLOOR_ROUGHNESS : FLOOR_ROUGHNESS[room.floor]}
          envMapIntensity={patio ? 0.45 : 0.6}
        />
      </mesh>
      {showCeiling && (
        <group name="ceiling-assembly">
          <mesh geometry={floorGeo} rotation-x={-Math.PI / 2} position-y={H * M} receiveShadow raycast={() => null} name="ceiling">
            <meshStandardMaterial
              color={patio ? '#ece9e1' : '#f7f6f2'}
              roughness={patio ? 0.92 : 0.95}
              envMapIntensity={0.4}
              side={THREE.BackSide}
            />
          </mesh>
          {!patio && ceilingLights.map((pos, idx) => (
            <CeilingFixture key={idx} pos={pos} ceilingY={H * M} emitLight={idx === 0} />
          ))}
        </group>
      )}
      {walls.map((w, i) => {
        const zc = -w.side * t / 2 * M;
        const piece = (u0: number, u1: number, y0: number, y1: number, key: string) => (
          <WallBox key={key} size={[(u1 - u0) * M, (y1 - y0) * M, t * M]} pos={[(u0 + u1) / 2 * M, (y0 + y1) / 2 * M, zc]} color={color} cap={y1 >= H - 0.01} />
        );
        const zb = w.side * BASE_T / 2 * M;
        // Crown moulding runs along solid upper wall stretches in indoor rooms (Walk mode only)
        const crownSpans: [number, number][] = [];
        if (showCeiling && !patio && H > CROWN_H + 10) {
          if (neighbourWalls?.has(i)) {
            const openHoles = w.openings
              .filter((o) => o.kind === 'open')
              .map((o) => ({ start: o.offset - o.width / 2, end: o.offset + o.width / 2, bottom: 0, top: H }));
            for (const p of splitWall(w.length, H, openHoles)) {
              if (p.y1 >= H - 0.5 && p.u1 - p.u0 > 2) crownSpans.push([p.u0, p.u1]);
            }
          } else {
            for (const p of w.pieces) {
              if (p.y1 >= H - 0.5 && p.u1 - p.u0 > 2) crownSpans.push([p.u0, p.u1]);
            }
          }
        }
        return (
          <group key={i} position={[w.a.x * M, 0, w.a.y * M]} rotation-y={-w.angle}>
            <group ref={(g) => { (refs.current[i] ??= { full: null, kerb: null }).full = g; }}>
              {w.ext0 > 0 && <WallWedge tri={[[0, 0], [0, -w.side * t], [-w.ext0, -w.side * t]]} height={H} color={color} />}
              {w.pieces.map((p, j) => piece(p.u0, p.u1, p.y0, p.y1, String(j)))}
              {w.pieces.map((p, j) => p.y0 === 0 && p.y1 > BASE_H && p.u1 - p.u0 > 2 && (
                <Box key={`b${j}`} size={[(p.u1 - p.u0) * M, BASE_H * M, BASE_T * M]} pos={[(p.u0 + p.u1) / 2 * M, BASE_H / 2 * M, zb]} color={FRAME_COLOR} />
              ))}
              {crownSpans.map(([u0, u1], j) => (
                <group key={`cm${j}`}>
                  {/* Lower wall backer strip */}
                  <Box
                    size={[(u1 - u0) * M, CROWN_H * M, CROWN_BACK_D * M]}
                    pos={[((u0 + u1) / 2) * M, (H - CROWN_H / 2) * M, (w.side * CROWN_BACK_D / 2) * M]}
                    color={CROWN_COLOR}
                  />
                  {/* Upper stepped ceiling cove lip */}
                  <Box
                    size={[(u1 - u0) * M, CROWN_LIP_H * M, CROWN_LIP_D * M]}
                    pos={[((u0 + u1) / 2) * M, (H - CROWN_LIP_H / 2) * M, (w.side * CROWN_LIP_D / 2) * M]}
                    color={CROWN_COLOR}
                  />
                </group>
              ))}
              {w.ext1 > 0 && <WallWedge tri={[[w.length, 0], [w.length, -w.side * t], [w.length + w.ext1, -w.side * t]]} height={H} color={color} />}
              {w.openings.map((o) =>
                o.kind === 'open'
                  ? (patio && isExteriorOpen(room, w, o, otherRooms) ? <PatioRailing key={o.id} o={o} w={w} t={t} /> : null)
                  : o.kind === 'door' ? <Door key={o.id} o={o} w={w} t={t} />
                  : o.kind === 'window' ? <Window key={o.id} o={o} w={w} t={t} />
                  : <Fixture key={o.id} o={o} w={w} />)}
              {closetShelves[i] && (() => {
                const [u0, u1] = closetShelves[i]!;
                const span = u1 - u0;
                const midU = (u0 + u1) / 2;
                return (
                  <group name="closet-interior">
                    <Box
                      size={[span * M, SHELF_T * M, SHELF_D * M]}
                      pos={[midU * M, SHELF_Y * M, (w.side * SHELF_D / 2) * M]}
                      color="#f6f5f2"
                    />
                    <mesh
                      geometry={rodGeo}
                      material={getSurfaceMaterial('#b4b8be', 'metal')}
                      position={[midU * M, ROD_Y * M, (w.side * ROD_D) * M]}
                      rotation-z={Math.PI / 2}
                      scale={[1, span * M, 1]}
                      castShadow
                      receiveShadow
                    />
                  </group>
                );
              })()}
            </group>
            {/* Cut-away stand-in: a low kerb along the wall's floor-level pieces, so door and open gaps stay open. */}
            <group ref={(g) => { (refs.current[i] ??= { full: null, kerb: null }).kerb = g; }} visible={false}>
              {[[-w.ext0, 0], ...w.pieces.filter((p) => p.y0 === 0).map((p) => [p.u0, p.u1]), [w.length, w.length + w.ext1]]
                .filter(([u0, u1]) => u1 - u0 > 0.01)
                .map(([u0, u1], j) => (
                  <mesh key={j} position={[(u0 + u1) / 2 * M, Math.min(KERB, H) / 2 * M, zc]} receiveShadow>
                    <boxGeometry args={[(u1 - u0) * M, Math.min(KERB, H) * M, t * M]} />
                    <primitive object={getSurfaceMaterial(THEME.planWall, 'paint')} attach="material" dispose={null} />
                  </mesh>
                ))}
            </group>
          </group>
        );
      })}
      {(room.walls ?? []).map((fw) => {
        const dx = fw.b.x - fw.a.x, dy = fw.b.y - fw.a.y, len = Math.hypot(dx, dy);
        if (len < 1) return null;
        const wt = fw.thickness ?? t;
        const mx = (fw.a.x + fw.b.x) / 2, my = (fw.a.y + fw.b.y) / 2;
        return (
          <group key={fw.id} position={[mx * M, 0, my * M]} rotation-y={-Math.atan2(dy, dx)}>
            <WallBox size={[len * M, H * M, wt * M]} pos={[0, (H / 2) * M, 0]} color={color} cap />
            {H > BASE_H && len > 2 && <>
              <Box size={[len * M, BASE_H * M, BASE_T * M]} pos={[0, (BASE_H / 2) * M, ((wt + BASE_T) / 2) * M]} color={FRAME_COLOR} />
              <Box size={[len * M, BASE_H * M, BASE_T * M]} pos={[0, (BASE_H / 2) * M, (-(wt + BASE_T) / 2) * M]} color={FRAME_COLOR} />
            </>}
          </group>
        );
      })}
    </group>
  );
}
