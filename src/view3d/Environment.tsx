import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import type { Bounds } from './cameras';
import type { LightingPreset } from './View3D';

/** Axis-aligned world-space bounding box of the house footprint (metres). */
export interface HouseBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface TreePlacement {
  x: number;
  z: number;
  scale: number;
  rotY: number;
  kind: 'deciduous' | 'conifer';
  shade: number; // 0..1 color variation
}

export interface ShrubPlacement {
  x: number;
  z: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  rotY: number;
  shade: number;
}

const rng = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** Minimum clearance (m) outside `houseBox` for all outdoor trees and shrubs. */
export const FOLIAGE_MARGIN_M = 3.0;

/**
 * Deterministically scatters stylized trees and shrubs around `houseBox`, strictly outside
 * `[minX - margin, maxX + margin] × [minZ - margin, maxZ + margin]` so foliage is visible from
 * every window and porch without clipping any room or blocking the default 3/4 overview camera.
 */
export function generateFoliageLayout(box: HouseBox, margin = FOLIAGE_MARGIN_M): {
  trees: TreePlacement[];
  shrubs: ShrubPlacement[];
} {
  const cx = (box.minX + box.maxX) / 2;
  const cz = (box.minZ + box.maxZ) / 2;
  const hx = (box.maxX - box.minX) / 2;
  const hz = (box.maxZ - box.minZ) / 2;
  const r = rng(1337);

  const isClear = (x: number, z: number, extra: number) =>
    x < box.minX - (margin + extra) ||
    x > box.maxX + (margin + extra) ||
    z < box.minZ - (margin + extra) ||
    z > box.maxZ + (margin + extra);

  const trees: TreePlacement[] = [];
  const shrubs: ShrubPlacement[] = [];

  // Two organic rings of trees: inner yard ring + distant treeline
  const rings: { count: number; distMin: number; distMax: number; scaleMin: number; scaleMax: number }[] = [
    { count: 16, distMin: 1.5, distMax: 6.5, scaleMin: 0.78, scaleMax: 1.12 },
    { count: 28, distMin: 8.5, distMax: 21.0, scaleMin: 1.0, scaleMax: 1.55 },
  ];

  for (const ring of rings) {
    for (let i = 0; i < ring.count; i++) {
      const baseAngle = (i / ring.count) * Math.PI * 2;
      const angle = baseAngle + (r() - 0.5) * (Math.PI * 1.1 / ring.count);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      // Distance from centre to the expanded box perimeter along this ray
      const rx = Math.abs(cos) > 1e-4 ? (hx + margin) / Math.abs(cos) : Infinity;
      const rz = Math.abs(sin) > 1e-4 ? (hz + margin) / Math.abs(sin) : Infinity;
      const edgeDist = Math.min(rx, rz);

      // Keep the front-right overview camera approach (+x, +z) slightly more open in the inner ring
      const inCamCorridor = cos > 0.25 && sin > 0.35;
      const dist = edgeDist + ring.distMin + r() * (ring.distMax - ring.distMin) + (inCamCorridor && ring.distMin < 4 ? 4.5 : 0);
      const x = cx + cos * dist;
      const z = cz + sin * dist;
      if (!isClear(x, z, 0.4)) continue;

      // Avoid overlapping previously placed trees
      if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.6)) continue;

      trees.push({
        x,
        z,
        scale: ring.scaleMin + r() * (ring.scaleMax - ring.scaleMin),
        rotY: r() * Math.PI * 2,
        kind: r() < 0.62 ? 'deciduous' : 'conifer',
        shade: r(),
      });
    }
  }

  // Low-poly garden shrubs near the yard perimeter and tree clusters
  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * Math.PI * 2 + (r() - 0.5) * 0.25;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const rx = Math.abs(cos) > 1e-4 ? (hx + margin) / Math.abs(cos) : Infinity;
    const rz = Math.abs(sin) > 1e-4 ? (hz + margin) / Math.abs(sin) : Infinity;
    const edgeDist = Math.min(rx, rz);
    const dist = edgeDist + 0.3 + r() * 7.5;
    const x = cx + cos * dist;
    const z = cz + sin * dist;
    if (!isClear(x, z, 0)) continue;
    const s = 0.65 + r() * 0.65;
    shrubs.push({
      x,
      z,
      scaleX: s * (0.9 + r() * 0.35),
      scaleY: s * (0.55 + r() * 0.3),
      scaleZ: s * (0.9 + r() * 0.35),
      rotY: r() * Math.PI * 2,
      shade: r(),
    });
  }

  return { trees, shrubs };
}

let grassTexCache: THREE.Texture | null | undefined;
/** Soft procedural lawn/grass texture (generated once, shared across views). */
function grassTexture(): THREE.Texture | null {
  if (grassTexCache !== undefined) return grassTexCache;
  if (typeof document === 'undefined') {
    grassTexCache = null;
    return null;
  }
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  let tex: THREE.Texture | null = null;
  if (ctx) {
    const r = rng(73);
    ctx.fillStyle = '#7f9668';
    ctx.fillRect(0, 0, S, S);
    // Soft organic meadow mottling
    for (let i = 0; i < 140; i++) {
      const dark = r() < 0.5;
      ctx.fillStyle = dark ? `rgba(62,84,48,${0.06 + r() * 0.08})` : `rgba(176,192,130,${0.05 + r() * 0.08})`;
      ctx.beginPath();
      ctx.ellipse(r() * S, r() * S, 14 + r() * 34, 10 + r() * 26, r() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Fine grass blade speckles
    for (let i = 0; i < 6000; i++) {
      const light = r() < 0.45;
      ctx.fillStyle = light ? `rgba(195,212,152,${0.08 + r() * 0.1})` : `rgba(48,68,36,${0.07 + r() * 0.1})`;
      ctx.fillRect(r() * S, r() * S, 1.5, 3 + r() * 3);
    }
    tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
  }
  grassTexCache = tex;
  return tex;
}

interface SkyPalette {
  zenith: string;
  mid: string;
  horizon: string;
  nadir: string;
  sunColor: string;
  sunDir: [number, number, number];
  sunStrength: number;
}

const SKY_PALETTES: Record<LightingPreset, SkyPalette> = {
  daylight: {
    zenith: '#5b98d2',
    mid: '#a2cbe9',
    horizon: '#e9f2f8',
    nadir: '#cdd8c8',
    sunColor: '#fff6e0',
    sunDir: [0.52, 0.58, 0.34],
    sunStrength: 0.42,
  },
  evening: {
    zenith: '#1b2540',
    mid: '#4a496d',
    horizon: '#e69467',
    nadir: '#363442',
    sunColor: '#ffd29a',
    sunDir: [0.68, 0.16, 0.42],
    sunStrength: 0.65,
  },
  studio: {
    zenith: '#e3e7ee',
    mid: '#eef0f4',
    horizon: '#f5f6f8',
    nadir: '#eaecef',
    sunColor: '#ffffff',
    sunDir: [0.4, 0.8, 0.3],
    sunStrength: 0.0,
  },
};

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uNadir;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uSunStrength;
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col;
  if (h >= 0.0) {
    float t1 = smoothstep(0.0, 0.28, h);
    float t2 = smoothstep(0.22, 0.88, h);
    col = mix(uHorizon, uMid, t1);
    col = mix(col, uZenith, t2);
  } else {
    col = mix(uHorizon, uNadir, smoothstep(0.0, -0.25, h));
  }
  if (uSunStrength > 0.001) {
    float s = max(dot(d, normalize(uSunDir)), 0.0);
    float halo = pow(s, 9.0) * 0.35 + pow(s, 72.0) * 0.65;
    col += uSunColor * halo * uSunStrength * smoothstep(-0.08, 0.06, h);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

function SkyDome({ cx, cz, radius, lighting }: { cx: number; cz: number; radius: number; lighting: LightingPreset }) {
  const invalidate = useThree((s) => s.invalidate);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          uZenith: { value: new THREE.Color() },
          uMid: { value: new THREE.Color() },
          uHorizon: { value: new THREE.Color() },
          uNadir: { value: new THREE.Color() },
          uSunColor: { value: new THREE.Color() },
          uSunDir: { value: new THREE.Vector3() },
          uSunStrength: { value: 0 },
        },
      }),
    [],
  );

  useEffect(() => {
    const p = SKY_PALETTES[lighting];
    mat.uniforms.uZenith.value.set(p.zenith);
    mat.uniforms.uMid.value.set(p.mid);
    mat.uniforms.uHorizon.value.set(p.horizon);
    mat.uniforms.uNadir.value.set(p.nadir);
    mat.uniforms.uSunColor.value.set(p.sunColor);
    mat.uniforms.uSunDir.value.set(...p.sunDir).normalize();
    mat.uniforms.uSunStrength.value = p.sunStrength;
    invalidate();
  }, [mat, lighting, invalidate]);

  useEffect(() => () => mat.dispose(), [mat]);

  return (
    <mesh position={[cx, 0, cz]} material={mat} raycast={() => null} name="sky-dome">
      <sphereGeometry args={[radius, 32, 20]} />
    </mesh>
  );
}

/** Procedural low-poly distant rolling hills ring with aerial perspective vertex colours. */
function RollingHills({ cx, cz, innerR, outerR, lighting }: { cx: number; cz: number; innerR: number; outerR: number; lighting: LightingPreset }) {
  const geo = useMemo(() => {
    const radialSegs = 64;
    const rings = 4;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const nearCol = new THREE.Color(lighting === 'evening' ? '#4d5748' : '#7b9468');
    const midCol = new THREE.Color(lighting === 'evening' ? '#3d4554' : '#779578');
    const farCol = new THREE.Color(lighting === 'evening' ? '#58516b' : '#b2cbd6');
    const c = new THREE.Color();

    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      const rad = innerR + (outerR - innerR) * t;
      for (let s = 0; s <= radialSegs; s++) {
        const a = (s / radialSegs) * Math.PI * 2;
        const x = Math.cos(a) * rad;
        const z = Math.sin(a) * rad;
        // Smooth organic ridge silhouette, pinned to ground at inner edge
        const wave =
          Math.sin(a * 3 + 0.6) * 0.45 +
          Math.cos(a * 5 - 1.1) * 0.3 +
          Math.sin(a * 8 + 2.0) * 0.15 +
          0.6;
        const crest = Math.sin(t * Math.PI * 0.88);
        const y = t === 0 ? -0.04 : -0.02 + Math.max(0, wave) * crest * (outerR * 0.085);
        positions.push(x, y, z);

        if (t < 0.5) c.copy(nearCol).lerp(midCol, t * 2);
        else c.copy(midCol).lerp(farCol, (t - 0.5) * 2);
        colors.push(c.r, c.g, c.b);
      }
    }

    const stride = radialSegs + 1;
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < radialSegs; s++) {
        const a = r * stride + s;
        const b = a + 1;
        const cIdx = (r + 1) * stride + s;
        const d = cIdx + 1;
        indices.push(a, cIdx, b, b, cIdx, d);
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }, [innerR, outerR, lighting]);

  useEffect(() => () => geo.dispose(), [geo]);

  return (
    <mesh position={[cx, 0, cz]} geometry={geo} raycast={() => null} name="rolling-hills">
      <meshStandardMaterial vertexColors roughness={0.98} metalness={0} envMapIntensity={0.25} />
    </mesh>
  );
}

/** Instanced low-poly stylized trees & shrubs strictly outside the house footprint. */
function Foliage({ houseBox, lighting }: { houseBox: HouseBox; lighting: LightingPreset }) {
  const { trees, shrubs } = useMemo(
    () => generateFoliageLayout(houseBox),
    [houseBox.minX, houseBox.maxX, houseBox.minZ, houseBox.maxZ],
  );

  const deciduous = useMemo(() => trees.filter((t) => t.kind === 'deciduous'), [trees]);
  const conifers = useMemo(() => trees.filter((t) => t.kind === 'conifer'), [trees]);

  const trunkGeo = useMemo(() => new THREE.CylinderGeometry(0.11, 0.18, 1.5, 7), []);
  const crownGeo = useMemo(() => new THREE.IcosahedronGeometry(1.0, 1), []);
  const coneGeo = useMemo(() => new THREE.ConeGeometry(1.0, 2.2, 7), []);
  const shrubGeo = useMemo(() => new THREE.DodecahedronGeometry(0.62, 0), []);

  useEffect(() => () => {
    trunkGeo.dispose();
    crownGeo.dispose();
    coneGeo.dispose();
    shrubGeo.dispose();
  }, [trunkGeo, crownGeo, coneGeo, shrubGeo]);

  const trunkMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: lighting === 'evening' ? '#4d3b30' : '#6c5443', roughness: 0.95, envMapIntensity: 0.3 }),
    [lighting],
  );
  const leafMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.88, metalness: 0, envMapIntensity: 0.3, flatShading: true }),
    [],
  );

  useEffect(() => () => { trunkMat.dispose(); leafMat.dispose(); }, [trunkMat, leafMat]);

  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const decRef = useRef<THREE.InstancedMesh>(null);
  const conRef = useRef<THREE.InstancedMesh>(null);
  const shrubRef = useRef<THREE.InstancedMesh>(null);

  const evening = lighting === 'evening';

  useLayoutEffect(() => {
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    // Trunks (1 per tree)
    if (trunkRef.current) {
      for (let i = 0; i < trees.length; i++) {
        const t = trees[i];
        const hScale = t.kind === 'conifer' ? t.scale * 0.9 : t.scale * 1.15;
        dummy.position.set(t.x, 0.75 * hScale - 0.02, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(t.scale, hScale, t.scale);
        dummy.updateMatrix();
        trunkRef.current.setMatrixAt(i, dummy.matrix);
      }
      trunkRef.current.instanceMatrix.needsUpdate = true;
    }

    // Deciduous trees: 2 layered foliage clusters per tree
    if (decRef.current) {
      const cA = new THREE.Color(evening ? '#3a5239' : '#5f8452');
      const cB = new THREE.Color(evening ? '#4f6544' : '#7ea162');
      let idx = 0;
      for (const t of deciduous) {
        col.copy(cA).lerp(cB, t.shade);
        // Main lower crown
        dummy.position.set(t.x, 2.35 * t.scale, t.z);
        dummy.rotation.set(0.1, t.rotY, 0.08);
        dummy.scale.set(1.22 * t.scale, 1.05 * t.scale, 1.18 * t.scale);
        dummy.updateMatrix();
        decRef.current.setMatrixAt(idx, dummy.matrix);
        decRef.current.setColorAt(idx, col);
        idx++;

        // Upper sunlit tuft
        const ox = Math.cos(t.rotY) * 0.35 * t.scale;
        const oz = Math.sin(t.rotY) * 0.35 * t.scale;
        dummy.position.set(t.x + ox, 3.15 * t.scale, t.z + oz);
        dummy.rotation.set(-0.1, t.rotY + 1.2, 0.1);
        dummy.scale.set(0.84 * t.scale, 0.78 * t.scale, 0.84 * t.scale);
        dummy.updateMatrix();
        decRef.current.setMatrixAt(idx, dummy.matrix);
        decRef.current.setColorAt(idx, col.clone().offsetHSL(0.01, 0.02, 0.04));
        idx++;
      }
      decRef.current.instanceMatrix.needsUpdate = true;
      if (decRef.current.instanceColor) decRef.current.instanceColor.needsUpdate = true;
    }

    // Conifer trees: 2 stacked tapered tiers per tree
    if (conRef.current) {
      const cA = new THREE.Color(evening ? '#283e32' : '#43674b');
      const cB = new THREE.Color(evening ? '#385240' : '#587d56');
      let idx = 0;
      for (const t of conifers) {
        col.copy(cA).lerp(cB, t.shade);
        // Lower tier
        dummy.position.set(t.x, 2.0 * t.scale, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(1.08 * t.scale, 1.05 * t.scale, 1.08 * t.scale);
        dummy.updateMatrix();
        conRef.current.setMatrixAt(idx, dummy.matrix);
        conRef.current.setColorAt(idx, col);
        idx++;

        // Upper tier
        dummy.position.set(t.x, 3.15 * t.scale, t.z);
        dummy.rotation.set(0, t.rotY + 0.5, 0);
        dummy.scale.set(0.76 * t.scale, 0.92 * t.scale, 0.76 * t.scale);
        dummy.updateMatrix();
        conRef.current.setMatrixAt(idx, dummy.matrix);
        conRef.current.setColorAt(idx, col.clone().offsetHSL(0, 0.02, 0.04));
        idx++;
      }
      conRef.current.instanceMatrix.needsUpdate = true;
      if (conRef.current.instanceColor) conRef.current.instanceColor.needsUpdate = true;
    }

    // Low-poly garden shrubs
    if (shrubRef.current) {
      const cA = new THREE.Color(evening ? '#3c5236' : '#648950');
      const cB = new THREE.Color(evening ? '#526845' : '#89ab68');
      for (let i = 0; i < shrubs.length; i++) {
        const s = shrubs[i];
        col.copy(cA).lerp(cB, s.shade);
        dummy.position.set(s.x, 0.34 * s.scaleY, s.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.set(s.scaleX, s.scaleY, s.scaleZ);
        dummy.updateMatrix();
        shrubRef.current.setMatrixAt(i, dummy.matrix);
        shrubRef.current.setColorAt(i, col);
      }
      shrubRef.current.instanceMatrix.needsUpdate = true;
      if (shrubRef.current.instanceColor) shrubRef.current.instanceColor.needsUpdate = true;
    }
  }, [trees, deciduous, conifers, shrubs, evening]);

  return (
    <group name="outdoor-foliage">
      {trees.length > 0 && (
        <instancedMesh ref={trunkRef} args={[trunkGeo, trunkMat, trees.length]} castShadow receiveShadow raycast={() => null} />
      )}
      {deciduous.length > 0 && (
        <instancedMesh ref={decRef} args={[crownGeo, leafMat, deciduous.length * 2]} castShadow receiveShadow raycast={() => null} />
      )}
      {conifers.length > 0 && (
        <instancedMesh ref={conRef} args={[coneGeo, leafMat, conifers.length * 2]} castShadow receiveShadow raycast={() => null} />
      )}
      {shrubs.length > 0 && (
        <instancedMesh ref={shrubRef} args={[shrubGeo, leafMat, shrubs.length]} castShadow receiveShadow raycast={() => null} />
      )}
    </group>
  );
}

export interface EnvironmentProps {
  bounds: Bounds;
  houseBox: HouseBox;
  lighting: LightingPreset;
  groundColor: string;
}

/**
 * Offline procedural outdoor environment: adaptive sky dome, natural lawn + building pad + distant hills + stylized
 * low-poly trees/shrubs for Daylight and Warm Evening, and a clean minimal architectural backdrop for Studio.
 */
export function Environment({ bounds, houseBox, lighting, groundColor }: EnvironmentProps) {
  const studio = lighting === 'studio';
  const evening = lighting === 'evening';
  const groundSize = Math.max(150, bounds.span * 6 + 60);
  const skyRadius = Math.min(145, Math.max(95, bounds.span * 5 + 40));

  const grassTex = useMemo(() => {
    const t = grassTexture();
    if (t) t.repeat.setScalar(groundSize / 4.2);
    return t;
  }, [groundSize]);

  const padW = (houseBox.maxX - houseBox.minX) + 1.1;
  const padD = (houseBox.maxZ - houseBox.minZ) + 1.1;
  const padCx = (houseBox.minX + houseBox.maxX) / 2;
  const padCz = (houseBox.minZ + houseBox.maxZ) / 2;

  const hillInner = Math.max(26, bounds.span * 1.9 + 14);
  const hillOuter = Math.min(skyRadius - 8, hillInner + 52);

  return (
    <group name="scene-environment">
      <SkyDome cx={bounds.cx} cz={bounds.cz} radius={skyRadius} lighting={lighting} />

      {studio ? (
        <mesh rotation-x={-Math.PI / 2} position={[bounds.cx, -0.012, bounds.cz]} receiveShadow raycast={() => null} name="studio-ground">
          <planeGeometry args={[groundSize, groundSize]} />
          <meshStandardMaterial color={groundColor} roughness={1} envMapIntensity={0.35} />
        </mesh>
      ) : (
        <>
          {/* Procedural grass/lawn ground plane */}
          <mesh rotation-x={-Math.PI / 2} position={[bounds.cx, -0.016, bounds.cz]} receiveShadow raycast={() => null} name="lawn-ground">
            <planeGeometry args={[groundSize, groundSize]} />
            <meshStandardMaterial
              map={grassTex}
              color={evening ? '#939d8c' : '#dde4d2'}
              roughness={0.96}
              envMapIntensity={0.25}
            />
          </mesh>

          {/* Architectural concrete/stone foundation pad directly under the building footprint */}
          <mesh position={[padCx, -0.009, padCz]} receiveShadow raycast={() => null} name="building-pad">
            <boxGeometry args={[padW, 0.014, padD]} />
            <meshStandardMaterial color={evening ? '#8a8680' : '#ccc7be'} roughness={0.9} envMapIntensity={0.35} />
          </mesh>

          {/* Distant gentle rolling hills horizon ring */}
          <RollingHills cx={bounds.cx} cz={bounds.cz} innerR={hillInner} outerR={hillOuter} lighting={lighting} />

          {/* Stylized low-poly trees & shrubs strictly outside the house bounding box */}
          <Foliage houseBox={houseBox} lighting={lighting} />
        </>
      )}
    </group>
  );
}
