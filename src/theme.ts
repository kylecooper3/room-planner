// Shared visual palette. src/styles/tokens.css mirrors these as CSS custom properties (--bg, --surface, ...); the 2D plan
// (SVG) and 3D scene read them from here. Dark Studio architectural drafting palette with realistic 3D wall paint.
export const THEME = {
  bg: '#0c0e13',
  surface: '#13161f',
  surface2: '#1a1f2b',
  border: '#252b3b',
  text: '#eef1f7',
  text2: '#9ba5ba',
  text3: '#68738a',
  accent: '#5b8cff',
  accentSoft: '#1b2742',
  danger: '#f05a65',
  success: '#34d399',
  warning: '#f5b942',

  // 2D plan
  planBg: '#10131a',
  planGrid: '#1a1f2b',
  planGridMajor: '#252c3d',
  planFloor: '#1b202c',
  planWall: '#dce5f5',
  planItemFill: '#232a3a',
  planItemStroke: '#8fa0bd',
  planLabel: '#cfd8ea',
  planDim: '#8e9ab2',

  // 3D scene
  sceneBg: '#11151f',
  sceneGround: '#181d29',
  wall3d: '#f2f0ec',
} as const;
