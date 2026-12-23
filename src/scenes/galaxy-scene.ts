import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { AudioLevels } from '../core/music';
import type { PhotoOrnament } from '../core/photos';
import {
  QUALITY_PROFILES,
  particleCountFor,
  type QualityTier,
} from '../core/quality';
import type { ThemeDefinition } from '../core/themes';

export interface GalaxySceneOptions {
  canvas: HTMLCanvasElement;
  tier: QualityTier;
  mobile: boolean;
  reducedMotion: boolean;
  onPhotoClick(id: string): void;
  onSceneBurst(): void;
  onFrame(frameMs: number): void;
}

interface TreeUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uMorph: THREE.IUniform<number>;
  uEnergy: THREE.IUniform<number>;
  uBeat: THREE.IUniform<number>;
  uPixelRatio: THREE.IUniform<number>;
  uSize: THREE.IUniform<number>;
  uPointer: THREE.IUniform<THREE.Vector3>;
  uPointerForce: THREE.IUniform<number>;
  uColorA: THREE.IUniform<THREE.Color>;
  uColorB: THREE.IUniform<THREE.Color>;
  uColorC: THREE.IUniform<THREE.Color>;
  uColorD: THREE.IUniform<THREE.Color>;
}

interface StarUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uPixelRatio: THREE.IUniform<number>;
  uColorA: THREE.IUniform<THREE.Color>;
  uColorB: THREE.IUniform<THREE.Color>;
}

interface BurstParticle {
  active: boolean;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  color: THREE.Color;
  age: number;
  life: number;
  size: number;
  gravity: number;
  drag: number;
  phase: number;
}

interface PendingBurst {
  delay: number;
  origin: THREE.Vector3;
  count: number;
  power: number;
}

interface Shockwave {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  age: number;
  life: number;
  strength: number;
}

interface PhotoObject {
  id: string;
  sprite: THREE.Sprite;
  halo: THREE.Sprite;
  angle: number;
  radius: number;
  baseY: number;
  phase: number;
}

const TAU = Math.PI * 2;
const MAX_BURST_PARTICLES = 2200;

const TREE_VERTEX_SHADER = `
  uniform float uTime;
  uniform float uMorph;
  uniform float uEnergy;
  uniform float uBeat;
  uniform float uPixelRatio;
  uniform float uSize;
  uniform float uPointerForce;
  uniform vec3 uPointer;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uColorD;

  attribute vec3 aScatter;
  attribute float aTint;
  attribute float aSize;
  attribute float aSeed;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float morph = smoothstep(0.0, 1.0, uMorph);
    vec3 home = position;
    vec3 pos = mix(home, aScatter, morph);

    float orbit = morph * (0.7 + aSeed * 1.35) + uTime * (0.045 + aSeed * 0.06) * morph;
    float cs = cos(orbit);
    float sn = sin(orbit);
    pos.xz = mat2(cs, -sn, sn, cs) * pos.xz;

    float treeWeight = 1.0 - morph;
    pos.x += treeWeight * sin(uTime * 0.78 + home.y * 0.63 + aSeed * 9.0) * 0.075;
    pos.z += treeWeight * cos(uTime * 0.67 + aSeed * 10.0) * 0.055;
    pos.y += sin(uTime * 1.18 + aSeed * 19.0) * (0.025 + uBeat * 0.04);
    pos *= 1.0 + treeWeight * (uBeat * 0.017 + uEnergy * 0.007) * sin(home.y * 0.42 + uTime * 1.4);

    vec3 pointerDelta = pos - uPointer;
    float pointerInfluence = exp(-dot(pointerDelta, pointerDelta) * 0.17) * uPointerForce;
    pos += normalize(pointerDelta + vec3(0.0001)) * pointerInfluence * 1.75;

    vec4 modelView = modelViewMatrix * vec4(pos, 1.0);
    float twinkle = 0.62 + 0.38 * sin(uTime * (1.2 + aSeed * 2.4) + aSeed * 23.0);
    float energyBoost = 1.0 + uBeat * 0.42 + uEnergy * 0.16;
    float pointSize = aSize * uSize * energyBoost * uPixelRatio * (14.0 / max(3.0, -modelView.z));
    gl_PointSize = clamp(pointSize * (0.66 + twinkle * 0.48), 1.0, 36.0);
    gl_Position = projectionMatrix * modelView;

    int tint = int(aTint + 0.5);
    vec3 tintColor = tint == 0 ? uColorA : tint == 1 ? uColorB : tint == 2 ? uColorC : uColorD;
    vColor = tintColor * (0.48 + twinkle * 0.34 + uBeat * 0.24 + uEnergy * 0.07);
    vAlpha = mix(0.64, 0.98, twinkle) * (1.0 - morph * 0.09);
  }
`;

const TREE_FRAGMENT_SHADER = `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float radius = length(gl_PointCoord - vec2(0.5));
    if (radius > 0.5) discard;
    float glow = smoothstep(0.5, 0.0, radius);
    float core = smoothstep(0.16, 0.0, radius);
    float halo = pow(glow, 2.4) * 0.34 + core * 0.62;
    gl_FragColor = vec4(vColor * halo, vAlpha * glow);
  }
`;

const STAR_VERTEX_SHADER = `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  attribute float aPhase;
  attribute float aSize;
  attribute float aTint;
  varying vec3 vColor;

  void main() {
    vec4 modelView = modelViewMatrix * vec4(position, 1.0);
    float flicker = 0.58 + 0.42 * sin(uTime * (0.8 + aPhase) + aPhase * 31.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (70.0 / max(8.0, -modelView.z)) * (0.68 + flicker * 0.38), 1.0, 7.0);
    gl_Position = projectionMatrix * modelView;
    vColor = mix(uColorA, uColorB, aTint) * (0.42 + flicker * 0.66);
  }
`;

const STAR_FRAGMENT_SHADER = `
  varying vec3 vColor;
  void main() {
    float radius = length(gl_PointCoord - vec2(0.5));
    if (radius > 0.5) discard;
    float glow = smoothstep(0.5, 0.0, radius);
    float core = smoothstep(0.14, 0.0, radius);
    gl_FragColor = vec4(vColor * (pow(glow, 2.0) * 0.42 + core * 0.86), glow);
  }
`;

const SNOW_VERTEX_SHADER = `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uWind;
  attribute float aSeed;
  attribute float aSize;
  varying float vAlpha;

  void main() {
    vec3 pos = position;
    float speed = 0.75 + aSeed * 1.45;
    pos.y = mod(pos.y - uTime * speed + 5.0, 20.0) - 5.0;
    pos.x += sin(uTime * (0.24 + aSeed * 0.28) + aSeed * 18.0) * (0.8 + uWind);
    pos.z += cos(uTime * (0.18 + aSeed * 0.22) + aSeed * 13.0) * 0.75;
    vec4 modelView = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (15.0 / max(4.0, -modelView.z)), 1.0, 4.8);
    gl_Position = projectionMatrix * modelView;
    vAlpha = 0.24 + 0.44 * (0.5 + 0.5 * sin(uTime * 0.8 + aSeed * 29.0));
  }
`;

const SNOW_FRAGMENT_SHADER = `
  varying float vAlpha;
  void main() {
    float radius = length(gl_PointCoord - vec2(0.5));
    if (radius > 0.5) discard;
    float glow = smoothstep(0.5, 0.05, radius);
    gl_FragColor = vec4(vec3(0.93, 0.97, 1.0), glow * vAlpha);
  }
`;

const AURORA_VERTEX_SHADER = `
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec3 pos = position;
    float wave = sin(pos.x * 0.25 + uTime * 0.34) * 1.15;
    wave += sin(pos.x * 0.52 - uTime * 0.23 + pos.y * 0.24) * 0.58;
    pos.z += wave;
    pos.y += sin(pos.x * 0.18 + uTime * 0.27) * 0.72;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const AURORA_FRAGMENT_SHADER = `
  uniform float uTime;
  uniform float uEnergy;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;

  void main() {
    float edge = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.68, vUv.y);
    float curtain = 0.5 + 0.5 * sin(vUv.x * 20.0 + sin(vUv.y * 13.0 + uTime * 0.38) * 2.6);
    float flow = 0.5 + 0.5 * sin(vUv.x * 8.0 - uTime * 0.24 + vUv.y * 4.0);
    float weave = curtain * 0.62 + flow * 0.38;
    float alpha = edge * smoothstep(0.26, 0.9, weave) * (0.17 + uEnergy * 0.15);
    vec3 color = mix(uColorA, uColorB, smoothstep(0.1, 0.9, flow));
    gl_FragColor = vec4(color * (0.72 + weave * 0.75), alpha);
  }
`;

const GROUND_VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GROUND_FRAGMENT_SHADER = `
  uniform float uTime;
  uniform float uBeat;
  uniform float uEnergy;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float radius = length(centered);
    float glow = exp(-radius * radius * 2.8);
    float rings = 0.5 + 0.5 * sin((radius - uTime * 0.055) * 34.0);
    float spokes = 0.5 + 0.5 * sin(atan(centered.y, centered.x) * 16.0 + uTime * 0.2);
    float edgeFade = 1.0 - smoothstep(0.68, 1.0, radius);
    float alpha = edgeFade * (glow * 0.028 + rings * glow * 0.014 + spokes * glow * 0.006 + uBeat * glow * 0.035 + uEnergy * glow * 0.012);
    gl_FragColor = vec4(uColor * (0.68 + glow * 0.52 + uBeat * 0.55), alpha);
  }
`;

const BURST_VERTEX_SHADER = `
  uniform float uPixelRatio;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 modelView = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (16.0 / max(3.0, -modelView.z)), 1.0, 34.0);
    gl_Position = projectionMatrix * modelView;
    vColor = aColor;
    vAlpha = aAlpha;
  }
`;

const BURST_FRAGMENT_SHADER = `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float radius = length(gl_PointCoord - vec2(0.5));
    if (radius > 0.5) discard;
    float glow = smoothstep(0.5, 0.0, radius);
    float core = smoothstep(0.15, 0.0, radius);
    gl_FragColor = vec4(vColor * (pow(glow, 2.3) * 0.75 + core * 1.8), glow * vAlpha);
  }
`;

const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uEnergy: { value: 0 },
    uTime: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uEnergy;
    uniform float uTime;
    varying vec2 vUv;

    float noise(vec2 point) {
      return fract(sin(dot(point, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float edge = length(centered);
      vec2 shift = centered * edge * (0.0018 + uEnergy * 0.0034);
      float red = texture2D(tDiffuse, vUv + shift).r;
      float green = texture2D(tDiffuse, vUv).g;
      float blue = texture2D(tDiffuse, vUv - shift).b;
      vec3 color = vec3(red, green, blue);
      color += (noise(gl_FragCoord.xy + uTime * 19.0) - 0.5) * 0.022;
      color *= 1.0 - smoothstep(0.4, 0.92, edge) * 0.26;
      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(random: () => number): number {
  return (random() + random() + random() + random() - 2) * 0.86;
}

function createTreeGeometry(count: number): THREE.BufferGeometry {
  const random = mulberry32(20261225);
  const home = new Float32Array(count * 3);
  const scatter = new Float32Array(count * 3);
  const tint = new Float32Array(count);
  const size = new Float32Array(count);
  const seed = new Float32Array(count);
  const treeHeight = 12.5;
  const treeBaseY = -4.1;

  for (let index = 0; index < count; index += 1) {
    const kind = random();
    const heightRatio = Math.pow(random(), 0.9);
    const y = treeBaseY + heightRatio * treeHeight;
    const radiusLimit = 4.9 * Math.pow(1 - heightRatio, 0.9) + 0.15;
    let angle = random() * TAU + heightRatio * 2.7;
    let radius = radiusLimit * Math.pow(random(), 0.18);
    let particleSize = 0.85 + random() * 1.85;
    let particleTint = Math.floor(random() * 4) % 4;

    if (kind < 0.61) {
      radius = radiusLimit * (0.91 + random() * 0.12);
      if (random() < 0.2) radius *= 0.55 + random() * 0.33;
    } else if (kind < 0.84) {
      const ribbonOffset = random() < 0.5 ? 0 : Math.PI;
      angle = heightRatio * TAU * 5.8 + ribbonOffset;
      radius = radiusLimit * (1.01 + random() * 0.07);
      particleSize = 3.1 + random() * 2.8;
      particleTint = random() < 0.72 ? 1 : 2;
    } else if (kind < 0.975) {
      radius = radiusLimit * Math.pow(random(), 1.4) * 0.86;
      angle = random() * TAU;
      particleSize = 0.65 + random() * 1.55;
    } else {
      radius = radiusLimit * (0.96 + random() * 0.16);
      angle = random() * TAU;
      particleSize = 3.6 + random() * 3.4;
      particleTint = random() < 0.55 ? 1 : 2;
    }

    const layerRipple = 1 + Math.sin(heightRatio * 29) * 0.055;
    radius *= layerRipple;
    const homeX = Math.cos(angle) * radius;
    const homeZ = Math.sin(angle) * radius;
    home[index * 3] = homeX;
    home[index * 3 + 1] = y + (random() - 0.5) * 0.08;
    home[index * 3 + 2] = homeZ;

    const scatterRadius = Math.pow(random(), 0.58) * 12.2 + (kind >= 0.84 ? 0.4 : 0);
    const scatterAngle = random() * TAU + scatterRadius * 0.34;
    const armLift = Math.sin(scatterRadius * 0.86 + scatterAngle * 2.0);
    scatter[index * 3] = Math.cos(scatterAngle) * scatterRadius;
    scatter[index * 3 + 1] = 1.3 + armLift * 0.88 + gaussian(random) * (0.34 + scatterRadius * 0.025);
    scatter[index * 3 + 2] = Math.sin(scatterAngle) * scatterRadius;

    tint[index] = particleTint;
    size[index] = particleSize;
    seed[index] = random();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(home, 3));
  geometry.setAttribute('aScatter', new THREE.BufferAttribute(scatter, 3));
  geometry.setAttribute('aTint', new THREE.BufferAttribute(tint, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.5, 0), 26);
  return geometry;
}

function createStarGeometry(count: number): THREE.BufferGeometry {
  const random = mulberry32(7122026);
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const sizes = new Float32Array(count);
  const tints = new Float32Array(count);

  for (let index = 0; index < count; index += 1) {
    const radius = 28 + Math.pow(random(), 0.7) * 46;
    const theta = random() * TAU;
    const phi = Math.acos(2 * random() - 1);
    positions[index * 3] = Math.sin(phi) * Math.cos(theta) * radius;
    positions[index * 3 + 1] = Math.cos(phi) * radius * 0.74 + 1.5;
    positions[index * 3 + 2] = Math.sin(phi) * Math.sin(theta) * radius;
    phases[index] = random() * 3.5;
    sizes[index] = 0.65 + Math.pow(random(), 3) * 2.65;
    tints[index] = random();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aTint', new THREE.BufferAttribute(tints, 1));
  return geometry;
}

function createSnowGeometry(count: number): THREE.BufferGeometry {
  const random = mulberry32(8122026);
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  const sizes = new Float32Array(count);
  for (let index = 0; index < count; index += 1) {
    positions[index * 3] = (random() - 0.5) * 29;
    positions[index * 3 + 1] = random() * 20;
    positions[index * 3 + 2] = (random() - 0.5) * 22;
    seeds[index] = random();
    sizes[index] = 1.2 + random() * 3.8;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  return geometry;
}

function createGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.12, 'rgba(255,247,213,0.96)');
    gradient.addColorStop(0.3, 'rgba(255,211,111,0.46)');
    gradient.addColorStop(0.62, 'rgba(255,185,86,0.12)');
    gradient.addColorStop(1, 'rgba(255,185,86,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 256);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createStarTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (context) {
    const glow = context.createRadialGradient(256, 256, 5, 256, 256, 242);
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.12, 'rgba(255,246,198,0.96)');
    glow.addColorStop(0.34, 'rgba(255,204,84,0.38)');
    glow.addColorStop(0.68, 'rgba(255,183,63,0.08)');
    glow.addColorStop(1, 'rgba(255,183,63,0)');
    context.fillStyle = glow;
    context.fillRect(0, 0, 512, 512);

    context.save();
    context.translate(256, 256);
    context.shadowColor = '#ffd36f';
    context.shadowBlur = 34;
    context.beginPath();
    for (let point = 0; point < 10; point += 1) {
      const radius = point % 2 === 0 ? 116 : 45;
      const angle = -Math.PI / 2 + (point * Math.PI) / 5;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (point === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.closePath();
    const starFill = context.createRadialGradient(-18, -26, 2, 0, 0, 120);
    starFill.addColorStop(0, '#fffdf0');
    starFill.addColorStop(0.5, '#ffe494');
    starFill.addColorStop(1, '#ffb840');
    context.fillStyle = starFill;
    context.fill();
    context.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

export class GalaxyScene {
  private readonly options: GalaxySceneOptions;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly world = new THREE.Scene();
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly gradePass: ShaderPass;
  private readonly clock = new THREE.Clock();
  private readonly resizeObserver: ResizeObserver;

  private readonly glowTexture = createGlowTexture();
  private readonly starTexture = createStarTexture();
  private readonly paletteCurrent: THREE.Color[];
  private readonly paletteTarget: THREE.Color[];
  private readonly ribbonCurrent = new THREE.Color('#ffe09a');
  private readonly ribbonTarget = new THREE.Color('#ffe09a');
  private readonly auroraCurrent: [THREE.Color, THREE.Color];
  private readonly auroraTarget: [THREE.Color, THREE.Color];
  private readonly groundCurrent = new THREE.Color('#ffd36f');
  private readonly groundTarget = new THREE.Color('#ffd36f');

  private readonly treeMaterial: THREE.ShaderMaterial;
  private readonly treeUniforms: TreeUniforms;
  private readonly starMaterial: THREE.ShaderMaterial;
  private readonly starUniforms: StarUniforms;
  private readonly snowMaterial: THREE.ShaderMaterial;
  private readonly snowUniforms: Record<string, THREE.IUniform<unknown>>;
  private readonly auroraMaterialA: THREE.ShaderMaterial;
  private readonly auroraMaterialB: THREE.ShaderMaterial;
  private readonly groundMaterial: THREE.ShaderMaterial;
  private readonly burstMaterial: THREE.ShaderMaterial;
  private readonly burstUniforms: Record<string, THREE.IUniform<unknown>>;

  private treePoints: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private starPoints: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private snowPoints: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly starTopper: THREE.Sprite;
  private readonly topHalo: THREE.Sprite;
  private readonly haloRings: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly ornaments: THREE.Sprite[] = [];
  private readonly photoGroup = new THREE.Group();
  private photoObjects: PhotoObject[] = [];
  private readonly particleCloud = new THREE.Group();

  private readonly burstGeometry: THREE.BufferGeometry;
  private readonly burstPoints: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly burstParticles: BurstParticle[] = [];
  private readonly shockwaves: Shockwave[] = [];
  private readonly pendingBursts: PendingBurst[] = [];

  private tier: QualityTier;
  private particleCount: number;
  private pixelRatio = 1;
  private animationFrame = 0;
  private running = false;
  private elapsed = 0;
  private lastFrameMs = 16.67;
  private bloomStrengthTarget = 0.28;
  private useBloom = true;

  private yaw = -0.64;
  private pitch = 0.16;
  private distance: number;
  private targetYaw = -0.5;
  private targetPitch = 0.17;
  private targetDistance: number;
  private readonly defaultDistance: number;
  private orbitVelocityX = 0;
  private orbitVelocityY = 0;
  private autoRotate = true;
  private reducedMotion: boolean;

  private currentMorph = 1;
  private targetMorph = 0;
  private energy = 0;
  private energyTarget = 0;
  private beat = 0;
  private beatTarget = 0;
  private audioLevels: AudioLevels = { overall: 0, bass: 0, treble: 0 };
  private shake = 0;
  private introActive = false;
  private introTime = 0;
  private introStage = 0;

  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pointerStart = { x: 0, y: 0, time: 0 };
  private previousPointer = { x: 0, y: 0 };
  private dragDistance = 0;
  private previousPinch = 0;
  private pointerNdc = new THREE.Vector2();
  private readonly pointerWorld = new THREE.Vector3(0, 2, 1);
  private readonly pointerWorldTarget = new THREE.Vector3(0, 2, 1);
  private pointerForce = 0;
  private pointerForceTarget = 0;
  private readonly raycaster = new THREE.Raycaster();

  constructor(options: GalaxySceneOptions) {
    this.options = options;
    this.tier = options.tier;
    this.reducedMotion = options.reducedMotion;
    this.defaultDistance = options.mobile ? 29 : 23.5;
    this.distance = options.mobile ? 39 : 36;
    this.targetDistance = this.defaultDistance;

    this.renderer = new THREE.WebGLRenderer({
      canvas: options.canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor('#04030b', 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 180);
    this.camera.position.set(0, 2, 36);

    this.paletteCurrent = [
      new THREE.Color('#35eda0'),
      new THREE.Color('#ffd36f'),
      new THREE.Color('#fff3d5'),
      new THREE.Color('#ff7589'),
    ];
    this.paletteTarget = this.paletteCurrent.map((color) => color.clone());
    this.auroraCurrent = [new THREE.Color('#27c98d'), new THREE.Color('#ffbe5d')];
    this.auroraTarget = [this.auroraCurrent[0].clone(), this.auroraCurrent[1].clone()];

    this.treeUniforms = {
      uTime: { value: 0 },
      uMorph: { value: this.currentMorph },
      uEnergy: { value: 0 },
      uBeat: { value: 0 },
      uPixelRatio: { value: 1 },
      uSize: { value: 1.08 },
      uPointer: { value: this.pointerWorld },
      uPointerForce: { value: 0 },
      uColorA: { value: this.paletteCurrent[0] as THREE.Color },
      uColorB: { value: this.paletteCurrent[1] as THREE.Color },
      uColorC: { value: this.paletteCurrent[2] as THREE.Color },
      uColorD: { value: this.paletteCurrent[3] as THREE.Color },
    };
    this.treeMaterial = new THREE.ShaderMaterial({
      uniforms: this.treeUniforms,
      vertexShader: TREE_VERTEX_SHADER,
      fragmentShader: TREE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.starUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uColorA: { value: new THREE.Color('#fff1c4') },
      uColorB: { value: new THREE.Color('#92bfff') },
    };
    this.starMaterial = new THREE.ShaderMaterial({
      uniforms: this.starUniforms,
      vertexShader: STAR_VERTEX_SHADER,
      fragmentShader: STAR_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.snowUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uWind: { value: 0.8 },
    };
    this.snowMaterial = new THREE.ShaderMaterial({
      uniforms: this.snowUniforms,
      vertexShader: SNOW_VERTEX_SHADER,
      fragmentShader: SNOW_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.auroraMaterialA = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0 },
        uColorA: { value: this.auroraCurrent[0] },
        uColorB: { value: this.auroraCurrent[1] },
      },
      vertexShader: AURORA_VERTEX_SHADER,
      fragmentShader: AURORA_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.auroraMaterialB = this.auroraMaterialA.clone();
    this.auroraMaterialB.uniforms.uColorA = { value: this.auroraCurrent[1] };
    this.auroraMaterialB.uniforms.uColorB = { value: this.auroraCurrent[0] };

    this.groundMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uBeat: { value: 0 },
        uEnergy: { value: 0 },
        uColor: { value: this.groundCurrent },
      },
      vertexShader: GROUND_VERTEX_SHADER,
      fragmentShader: GROUND_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.burstUniforms = {
      uPixelRatio: { value: 1 },
    };
    this.burstMaterial = new THREE.ShaderMaterial({
      uniforms: this.burstUniforms,
      vertexShader: BURST_VERTEX_SHADER,
      fragmentShader: BURST_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.particleCloud = new THREE.Group();
    this.world.add(this.particleCloud);

    this.particleCount = particleCountFor(this.tier, options.mobile);
    this.treePoints = new THREE.Points(createTreeGeometry(this.particleCount), this.treeMaterial);
    this.treePoints.frustumCulled = false;
    this.particleCloud.add(this.treePoints);

    this.starPoints = new THREE.Points(
      createStarGeometry(options.mobile ? 4200 : 9000),
      this.starMaterial,
    );
    this.starPoints.frustumCulled = false;
    this.world.add(this.starPoints);

    this.snowPoints = new THREE.Points(
      createSnowGeometry(QUALITY_PROFILES[this.tier].snowCount),
      this.snowMaterial,
    );
    this.snowPoints.frustumCulled = false;
    this.world.add(this.snowPoints);

    const auroraA = new THREE.Mesh(new THREE.PlaneGeometry(46, 18, 72, 24), this.auroraMaterialA);
    auroraA.position.set(-2, 5.6, -14);
    auroraA.rotation.z = -0.1;
    this.world.add(auroraA);

    const auroraB = new THREE.Mesh(new THREE.PlaneGeometry(42, 16, 64, 22), this.auroraMaterialB);
    auroraB.position.set(3, 6.9, -17);
    auroraB.rotation.z = 0.13;
    this.world.add(auroraB);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(76, 76), this.groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -4.38;
    this.world.add(ground);

    this.starTopper = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.starTexture,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.starTopper.position.set(0, 8.9, 0.2);
    this.starTopper.scale.setScalar(2.45);
    this.particleCloud.add(this.starTopper);

    this.topHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: '#ffd875',
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.topHalo.position.set(0, 8.9, -0.2);
    this.topHalo.scale.setScalar(5.2);
    this.particleCloud.add(this.topHalo);

    for (let index = 0; index < 3; index += 1) {
      const material = new THREE.MeshBasicMaterial({
        color: '#ffd875',
        transparent: true,
        opacity: 0.22 - index * 0.045,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.25 + index * 1.15, 0.015 + index * 0.008, 8, 120), material);
      ring.position.set(0, 8.3, 0);
      ring.rotation.x = Math.PI / 2 + (index - 1) * 0.32;
      ring.rotation.y = index * 0.48;
      this.haloRings.push(ring);
      this.particleCloud.add(ring);
    }

    const ornamentRandom = mulberry32(12122026);
    for (let index = 0; index < 18; index += 1) {
      const heightRatio = 0.08 + ornamentRandom() * 0.82;
      const y = -4.1 + heightRatio * 12.1;
      const radius = (4.85 * (1 - heightRatio) + 0.25) * (0.94 + ornamentRandom() * 0.1);
      const angle = ornamentRandom() * TAU;
      const material = new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: this.paletteCurrent[index % 4],
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ornament = new THREE.Sprite(material);
      ornament.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
      ornament.scale.setScalar(0.34 + ornamentRandom() * 0.46);
      ornament.userData.baseY = y;
      ornament.userData.phase = ornamentRandom() * TAU;
      this.ornaments.push(ornament);
      this.particleCloud.add(ornament);
    }

    this.photoGroup.position.set(0, 0, 0);
    this.world.add(this.photoGroup);

    this.burstGeometry = new THREE.BufferGeometry();
    this.burstGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_BURST_PARTICLES * 3), 3));
    this.burstGeometry.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(MAX_BURST_PARTICLES * 3), 3));
    this.burstGeometry.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(MAX_BURST_PARTICLES), 1));
    this.burstGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(MAX_BURST_PARTICLES), 1));
    this.burstGeometry.setDrawRange(0, 0);
    for (let index = 0; index < MAX_BURST_PARTICLES; index += 1) {
      this.burstParticles.push({
        active: false,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        color: new THREE.Color(),
        age: 0,
        life: 1,
        size: 2,
        gravity: 0.8,
        drag: 0.984,
        phase: 0,
      });
    }
    this.burstPoints = new THREE.Points(this.burstGeometry, this.burstMaterial);
    this.burstPoints.frustumCulled = false;
    this.burstPoints.renderOrder = 8;
    this.world.add(this.burstPoints);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.world, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.28, 0.18, 0.94);
    this.composer.addPass(this.bloomPass);
    this.gradePass = new ShaderPass(GRADE_SHADER);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(new OutputPass());

    this.resizeObserver = new ResizeObserver(this.handleResize);
    this.resizeObserver.observe(options.canvas);
    window.addEventListener('resize', this.handleResize);
    options.canvas.addEventListener('pointerdown', this.handlePointerDown);
    options.canvas.addEventListener('pointermove', this.handlePointerMove);
    options.canvas.addEventListener('pointerup', this.handlePointerUp);
    options.canvas.addEventListener('pointercancel', this.handlePointerUp);
    options.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    options.canvas.addEventListener('contextmenu', this.handleContextMenu);

    this.applyQuality(this.tier);
    this.handleResize();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.clock.start();
    this.tick();
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.animationFrame);
    this.clock.stop();
  }

  playIntro(): void {
    this.currentMorph = 1;
    this.targetMorph = 0;
    this.distance = this.defaultDistance + 13;
    this.yaw = -1.12;
    this.pitch = 0.28;
    this.targetYaw = -0.5;
    this.targetPitch = 0.17;
    this.targetDistance = this.defaultDistance;
    this.introActive = true;
    this.introTime = 0;
    this.introStage = 0;
    this.energyTarget = 0.85;
  }

  setTheme(theme: ThemeDefinition): void {
    theme.palette.forEach((color, index) => {
      this.paletteTarget[index]?.set(color);
    });
    this.ribbonTarget.set(theme.ribbon);
    this.auroraTarget[0].set(theme.aurora[0]);
    this.auroraTarget[1].set(theme.aurora[1]);
    this.groundTarget.set(theme.ground);
    this.bloomStrengthTarget = theme.bloom;
    (this.topHalo.material as THREE.SpriteMaterial).color.set(theme.accent);
    this.haloRings.forEach((ring) => {
      ring.material.color.set(theme.accent);
    });
    this.ornaments.forEach((ornament, index) => {
      (ornament.material as THREE.SpriteMaterial).color.copy(this.paletteTarget[index % 4] ?? this.groundTarget);
    });
  }

  setQuality(tier: QualityTier): void {
    if (tier === this.tier) return;
    this.tier = tier;
    this.particleCount = particleCountFor(tier, this.options.mobile);
    this.treePoints.geometry.dispose();
    this.treePoints.geometry = createTreeGeometry(this.particleCount);

    this.snowPoints.geometry.dispose();
    this.snowPoints.geometry = createSnowGeometry(QUALITY_PROFILES[tier].snowCount);
    this.applyQuality(tier);
  }

  getParticleCount(): number {
    return this.particleCount;
  }

  getMode(): 'tree' | 'scatter' {
    return this.targetMorph > 0.5 ? 'scatter' : 'tree';
  }

  setMode(mode: 'tree' | 'scatter'): void {
    this.targetMorph = mode === 'scatter' ? 1 : 0;
    this.energyTarget = Math.max(this.energyTarget, 0.58);
    this.shake = Math.max(this.shake, 0.36);
  }

  toggleMode(): 'tree' | 'scatter' {
    const next = this.getMode() === 'tree' ? 'scatter' : 'tree';
    this.setMode(next);
    return next;
  }

  setAutoRotate(enabled: boolean): void {
    this.autoRotate = enabled;
  }

  isAutoRotate(): boolean {
    return this.autoRotate;
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced) this.shake = 0;
  }

  resetView(): void {
    this.targetYaw = -0.5;
    this.targetPitch = 0.17;
    this.targetDistance = this.defaultDistance;
    this.orbitVelocityX = 0;
    this.orbitVelocityY = 0;
  }

  setAudioLevels(levels: AudioLevels): void {
    this.audioLevels = levels;
  }

  setGestureAim(x: number, y: number, pinching: boolean): void {
    this.pointerNdc.set(x * 2 - 1, -(y * 2 - 1));
    this.pointerWorldTarget.copy(this.screenToWorld(this.pointerNdc.x, this.pointerNdc.y, 1.2));
    this.pointerForceTarget = pinching ? 2.8 : 0.85;
    if (pinching) this.targetDistance = Math.max(this.defaultDistance * 0.72, this.targetDistance - 0.04);
  }

  clearGestureAim(): void {
    this.pointerForceTarget = 0;
    this.pointerWorldTarget.set(0, 2, 1);
  }

  triggerCentralBurst(power = 1): void {
    this.spawnBurst(new THREE.Vector3(0, 2.3, 1.4), Math.round(85 + power * 58), 5.8 + power * 1.8, power);
    this.spawnShockwave(new THREE.Vector3(0, 2.3, 1.4), 0.8 + power * 0.45);
    this.shake = Math.max(this.shake, 0.42 * power);
  }

  triggerWishBurst(): void {
    const origin = new THREE.Vector3(0, 9.0, 1.1);
    this.spawnBurst(origin, 180, 8.2, 1.25);
    this.spawnShockwave(origin, 1.2);
    this.spawnShockwave(new THREE.Vector3(0, 2.2, 1.2), 0.8);
    this.energyTarget = 1;
    this.shake = Math.max(this.shake, 0.56);
  }

  triggerFireworksShow(): void {
    const random = mulberry32(12252026);
    const positions: Array<[number, number, number]> = [
      [0, 9.2, 1.4],
      [-6.8, 6.8, 0.2],
      [6.9, 7.4, 0.4],
      [-3.8, 11.2, -1.2],
      [4.2, 10.8, -0.6],
      [0, 5.4, 2.0],
      [-8.2, 4.4, 0.8],
      [8.1, 4.8, 0.6],
    ];
    for (let index = 0; index < 14; index += 1) {
      const position = positions[index % positions.length] ?? [0, 8, 0];
      this.pendingBursts.push({
        delay: index * 0.31 + random() * 0.12,
        origin: new THREE.Vector3(position[0] + (random() - 0.5) * 1.2, position[1] + (random() - 0.5) * 0.8, position[2]),
        count: index % 3 === 0 ? 145 : 105,
        power: index % 4 === 0 ? 1.35 : 0.92,
      });
    }
    this.energyTarget = 1;
    this.shake = Math.max(this.shake, 0.52);
  }

  async setPhotos(photos: PhotoOrnament[]): Promise<void> {
    for (const object of this.photoObjects) {
      object.sprite.material.map?.dispose();
      object.sprite.material.dispose();
      object.halo.material.dispose();
      this.photoGroup.remove(object.sprite, object.halo);
    }
    this.photoObjects = [];

    const loader = new THREE.TextureLoader();
    for (const [index, photo] of photos.slice(0, 8).entries()) {
      try {
        const texture = await loader.loadAsync(photo.dataUrl);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.minFilter = THREE.LinearFilter;
        texture.generateMipmaps = false;

        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: this.glowTexture,
            color: this.paletteTarget[index % 4] ?? this.groundTarget,
            transparent: true,
            opacity: 0.72,
            depthWrite: false,
            depthTest: false,
            blending: THREE.AdditiveBlending,
          }),
        );
        halo.scale.setScalar(2.35);
        halo.renderOrder = 6;

        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: texture,
            transparent: true,
            depthWrite: false,
            depthTest: false,
          }),
        );
        sprite.scale.setScalar(1.76);
        sprite.renderOrder = 7;
        sprite.userData.photoId = photo.id;
        sprite.userData.photoName = photo.name;

        const count = Math.min(photos.length, 8);
        const angle = (index / Math.max(1, count)) * TAU + Math.PI * 0.2;
        const radius = 6.15 + (index % 2) * 0.7;
        const baseY = -1.2 + (index / Math.max(1, count - 1)) * 6.8;
        this.photoGroup.add(halo, sprite);
        this.photoObjects.push({
          id: photo.id,
          sprite,
          halo,
          angle,
          radius,
          baseY,
          phase: index * 1.37,
        });
      } catch {
      }
    }
  }

  dispose(): void {
    this.stop();
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.handleResize);
    const canvas = this.options.canvas;
    canvas.removeEventListener('pointerdown', this.handlePointerDown);
    canvas.removeEventListener('pointermove', this.handlePointerMove);
    canvas.removeEventListener('pointerup', this.handlePointerUp);
    canvas.removeEventListener('pointercancel', this.handlePointerUp);
    canvas.removeEventListener('wheel', this.handleWheel);
    canvas.removeEventListener('contextmenu', this.handleContextMenu);
    this.treePoints.geometry.dispose();
    this.treeMaterial.dispose();
    this.starPoints.geometry.dispose();
    this.starMaterial.dispose();
    this.snowPoints.geometry.dispose();
    this.snowMaterial.dispose();
    this.burstGeometry.dispose();
    this.burstMaterial.dispose();
    this.glowTexture.dispose();
    this.starTexture.dispose();
    this.photoObjects.forEach((object) => {
      object.sprite.material.map?.dispose();
      object.sprite.material.dispose();
      object.halo.material.dispose();
    });
    this.renderer.dispose();
  }

  private applyQuality(tier: QualityTier): void {
    const profile = QUALITY_PROFILES[tier];
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, profile.pixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.composer.setPixelRatio(this.pixelRatio);
    this.useBloom = profile.bloom;
    this.bloomPass.enabled = profile.bloom;
    this.treeUniforms.uPixelRatio.value = this.pixelRatio;
    this.treeUniforms.uSize.value = this.options.mobile ? 1.17 : 1.03;
    this.starUniforms.uPixelRatio.value = this.pixelRatio;
    this.snowUniforms.uPixelRatio = { value: this.pixelRatio };
    this.burstUniforms.uPixelRatio = { value: this.pixelRatio };
    this.handleResize();
  }

  private readonly handleResize = (): void => {
    const width = Math.max(1, this.options.canvas.clientWidth);
    const height = Math.max(1, this.options.canvas.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.options.canvas.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.pointers.size === 1) {
      this.pointerStart = { x: event.clientX, y: event.clientY, time: performance.now() };
      this.previousPointer = { x: event.clientX, y: event.clientY };
      this.dragDistance = 0;
      this.orbitVelocityX = 0;
      this.orbitVelocityY = 0;
    } else if (this.pointers.size === 2) {
      const points = [...this.pointers.values()];
      const first = points[0];
      const second = points[1];
      if (first && second) this.previousPinch = Math.hypot(second.x - first.x, second.y - first.y);
    }
    this.pointerForceTarget = 2.6;
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const bounds = this.options.canvas.getBoundingClientRect();
    const normalizedX = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
    const normalizedY = -(((event.clientY - bounds.top) / bounds.height) * 2 - 1);
    this.pointerNdc.set(normalizedX, normalizedY);
    this.pointerWorldTarget.copy(this.screenToWorld(normalizedX, normalizedY, 1.2));

    if (!this.pointers.has(event.pointerId)) return;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (this.pointers.size === 2) {
      const points = [...this.pointers.values()];
      const first = points[0];
      const second = points[1];
      if (!first || !second) return;
      const pinch = Math.hypot(second.x - first.x, second.y - first.y);
      if (this.previousPinch > 0) {
        this.targetDistance = THREE.MathUtils.clamp(this.targetDistance + (this.previousPinch - pinch) * 0.035, 14, 44);
      }
      this.previousPinch = pinch;
      return;
    }

    const deltaX = event.clientX - this.previousPointer.x;
    const deltaY = event.clientY - this.previousPointer.y;
    this.previousPointer = { x: event.clientX, y: event.clientY };
    this.dragDistance += Math.abs(deltaX) + Math.abs(deltaY);
    const motionScale = this.reducedMotion ? 0.42 : 1;
    this.targetYaw -= deltaX * 0.0056 * motionScale;
    this.targetPitch = THREE.MathUtils.clamp(this.targetPitch + deltaY * 0.0038 * motionScale, -0.1, 0.72);
    this.orbitVelocityX = -deltaX * 0.0056 * motionScale;
    this.orbitVelocityY = deltaY * 0.0038 * motionScale;
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    const wasSingle = this.pointers.size === 1;
    this.pointers.delete(event.pointerId);
    this.previousPinch = 0;
    this.pointerForceTarget = 0;

    if (wasSingle && this.dragDistance < 9 && performance.now() - this.pointerStart.time < 650) {
      const bounds = this.options.canvas.getBoundingClientRect();
      const x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
      const y = -(((event.clientY - bounds.top) / bounds.height) * 2 - 1);
      if (!this.pickPhoto(x, y)) {
        const origin = this.screenToWorld(x, y, 1.6);
        this.spawnBurst(origin, 92, 6.2, 1);
        this.spawnShockwave(origin, 0.78);
        this.shake = Math.max(this.shake, 0.38);
        this.energyTarget = Math.max(this.energyTarget, 0.82);
        this.options.onSceneBurst();
      }
    }
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.targetDistance = THREE.MathUtils.clamp(this.targetDistance + event.deltaY * 0.018, 14, 44);
  };

  private readonly handleContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private pickPhoto(ndcX: number, ndcY: number): boolean {
    if (this.photoObjects.length === 0) return false;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.raycaster.intersectObjects(this.photoObjects.map((object) => object.sprite), false);
    const photoId = hits[0]?.object.userData.photoId;
    if (typeof photoId !== 'string') return false;
    this.spawnBurst(this.screenToWorld(ndcX, ndcY, 1.5), 74, 5.5, 0.9);
    this.options.onPhotoClick(photoId);
    return true;
  }

  private screenToWorld(ndcX: number, ndcY: number, planeZ: number): THREE.Vector3 {
    const near = new THREE.Vector3(ndcX, ndcY, -1).unproject(this.camera);
    const far = new THREE.Vector3(ndcX, ndcY, 1).unproject(this.camera);
    const direction = far.sub(near).normalize();
    const denominator = Math.abs(direction.z) < 0.0001 ? 0.0001 : direction.z;
    const distanceToPlane = (planeZ - near.z) / denominator;
    return near.add(direction.multiplyScalar(distanceToPlane));
  }

  private spawnBurst(origin: THREE.Vector3, count: number, speed: number, power: number): void {
    const random = Math.random;
    let created = 0;
    for (const particle of this.burstParticles) {
      if (particle.active) continue;
      const theta = random() * TAU;
      const phi = Math.acos(2 * random() - 1);
      const velocity = speed * (0.18 + Math.pow(random(), 0.55) * 0.92);
      particle.active = true;
      particle.position.copy(origin);
      particle.velocity.set(
        Math.sin(phi) * Math.cos(theta) * velocity,
        Math.cos(phi) * velocity + 0.45,
        Math.sin(phi) * Math.sin(theta) * velocity,
      );
      particle.color.copy(this.paletteCurrent[Math.floor(random() * 4) % 4] ?? this.ribbonCurrent);
      if (random() < 0.2) particle.color.lerp(new THREE.Color('#ffffff'), 0.72);
      particle.age = 0;
      particle.life = 0.75 + random() * 1.15 + power * 0.22;
      particle.size = 1.6 + random() * 4.2 + power * 0.8;
      particle.gravity = 0.58 + random() * 0.9;
      particle.drag = 0.978 + random() * 0.012;
      particle.phase = random() * TAU;
      created += 1;
      if (created >= count) break;
    }
  }

  private spawnShockwave(origin: THREE.Vector3, strength: number): void {
    const material = new THREE.MeshBasicMaterial({
      color: this.paletteCurrent[1] ?? this.ribbonCurrent,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.78, 0.84, 64), material);
    mesh.position.copy(origin);
    mesh.renderOrder = 5;
    mesh.scale.setScalar(0.35);
    this.world.add(mesh);
    this.shockwaves.push({ mesh, age: 0, life: 0.8, strength });
  }

  private updateBursts(delta: number): void {
    for (let index = this.pendingBursts.length - 1; index >= 0; index -= 1) {
      const pending = this.pendingBursts[index];
      if (!pending) continue;
      pending.delay -= delta;
      if (pending.delay <= 0) {
        this.spawnBurst(pending.origin, pending.count, 6.4 * pending.power, pending.power);
        this.spawnShockwave(pending.origin, pending.power);
        this.shake = Math.max(this.shake, 0.36 * pending.power);
        this.pendingBursts.splice(index, 1);
      }
    }

    const positions = this.burstGeometry.getAttribute('position') as THREE.BufferAttribute;
    const colors = this.burstGeometry.getAttribute('aColor') as THREE.BufferAttribute;
    const sizes = this.burstGeometry.getAttribute('aSize') as THREE.BufferAttribute;
    const alphas = this.burstGeometry.getAttribute('aAlpha') as THREE.BufferAttribute;
    let drawCount = 0;

    for (const particle of this.burstParticles) {
      if (!particle.active) continue;
      particle.age += delta;
      if (particle.age >= particle.life) {
        particle.active = false;
        continue;
      }
      const drag = Math.pow(particle.drag, delta * 60);
      particle.velocity.x *= drag;
      particle.velocity.z *= drag;
      particle.velocity.y = particle.velocity.y * drag - particle.gravity * delta;
      particle.position.addScaledVector(particle.velocity, delta);

      const progress = particle.age / particle.life;
      const fade = Math.pow(1 - progress, 1.25);
      const flicker = 0.72 + 0.28 * Math.sin(particle.age * 22 + particle.phase);
      positions.setXYZ(drawCount, particle.position.x, particle.position.y, particle.position.z);
      colors.setXYZ(drawCount, particle.color.r, particle.color.g, particle.color.b);
      sizes.setX(drawCount, particle.size * (0.58 + fade * 0.72));
      alphas.setX(drawCount, fade * flicker);
      drawCount += 1;
      if (drawCount >= MAX_BURST_PARTICLES) break;
    }

    positions.needsUpdate = true;
    colors.needsUpdate = true;
    sizes.needsUpdate = true;
    alphas.needsUpdate = true;
    this.burstGeometry.setDrawRange(0, drawCount);

    for (let index = this.shockwaves.length - 1; index >= 0; index -= 1) {
      const wave = this.shockwaves[index];
      if (!wave) continue;
      wave.age += delta;
      const progress = wave.age / wave.life;
      if (progress >= 1) {
        this.world.remove(wave.mesh);
        wave.mesh.geometry.dispose();
        wave.mesh.material.dispose();
        this.shockwaves.splice(index, 1);
        continue;
      }
      const eased = 1 - Math.pow(1 - progress, 3);
      wave.mesh.scale.setScalar(0.35 + eased * wave.strength * 8.2);
      wave.mesh.material.opacity = Math.pow(1 - progress, 2.2) * 0.78;
      wave.mesh.quaternion.copy(this.camera.quaternion);
    }
  }

  private updateCamera(delta: number): void {
    if (this.autoRotate && this.pointers.size === 0 && !this.reducedMotion) {
      this.targetYaw += delta * 0.055;
    }
    if (this.pointers.size === 0) {
      this.targetYaw += this.orbitVelocityX;
      this.targetPitch = THREE.MathUtils.clamp(this.targetPitch + this.orbitVelocityY, -0.1, 0.72);
      const damping = Math.pow(0.9, delta * 60);
      this.orbitVelocityX *= damping;
      this.orbitVelocityY *= damping;
    }

    const smoothing = 1 - Math.exp(-delta * (this.reducedMotion ? 7 : 4.2));
    this.yaw += (this.targetYaw - this.yaw) * smoothing;
    this.pitch += (this.targetPitch - this.pitch) * smoothing;
    this.distance += (this.targetDistance - this.distance) * smoothing;

    const horizontalRadius = Math.cos(this.pitch) * this.distance;
    const pointerX = this.reducedMotion ? 0 : this.pointerNdc.x * 0.38;
    const pointerY = this.reducedMotion ? 0 : -this.pointerNdc.y * 0.26;
    const shakeX = this.shake > 0.001 ? Math.sin(this.elapsed * 71) * this.shake * 0.18 : 0;
    const shakeY = this.shake > 0.001 ? Math.cos(this.elapsed * 63) * this.shake * 0.14 : 0;

    this.camera.position.set(
      Math.sin(this.yaw) * horizontalRadius + pointerX + shakeX,
      1.6 + Math.sin(this.pitch) * this.distance + pointerY + shakeY,
      Math.cos(this.yaw) * horizontalRadius,
    );
    this.camera.lookAt(pointerX * 0.18, 1.65 + pointerY * 0.16, 0);
    this.shake *= Math.pow(0.06, delta);
  }

  private updateTheme(delta: number): void {
    const blend = 1 - Math.exp(-delta * 3.2);
    this.paletteCurrent.forEach((color, index) => {
      color.lerp(this.paletteTarget[index] ?? color, blend);
    });
    this.ribbonCurrent.lerp(this.ribbonTarget, blend);
    this.auroraCurrent[0].lerp(this.auroraTarget[0], blend);
    this.auroraCurrent[1].lerp(this.auroraTarget[1], blend);
    this.groundCurrent.lerp(this.groundTarget, blend);
    this.treeUniforms.uColorA.value.copy(this.paletteCurrent[0] ?? this.groundCurrent);
    this.treeUniforms.uColorB.value.copy(this.paletteCurrent[1] ?? this.ribbonCurrent);
    this.treeUniforms.uColorC.value.copy(this.paletteCurrent[2] ?? this.ribbonCurrent);
    this.treeUniforms.uColorD.value.copy(this.paletteCurrent[3] ?? this.groundCurrent);
    this.starUniforms.uColorA.value.copy(this.paletteCurrent[2] ?? this.ribbonCurrent);
    this.starUniforms.uColorB.value.copy(this.paletteCurrent[3] ?? this.groundCurrent);
    this.auroraMaterialA.uniforms.uColorA.value.copy(this.auroraCurrent[0]);
    this.auroraMaterialA.uniforms.uColorB.value.copy(this.auroraCurrent[1]);
    this.auroraMaterialB.uniforms.uColorA.value.copy(this.auroraCurrent[1]);
    this.auroraMaterialB.uniforms.uColorB.value.copy(this.auroraCurrent[0]);
    this.groundMaterial.uniforms.uColor.value.copy(this.groundCurrent);
    this.bloomPass.strength += (this.bloomStrengthTarget + this.beat * 0.1 - this.bloomPass.strength) * blend;
    this.haloRings.forEach((ring, index) => {
      ring.material.color.copy(this.paletteCurrent[index === 1 ? 1 : 0] ?? this.groundCurrent);
    });
  }

  private updateParticles(delta: number): void {
    this.energy += (this.energyTarget - this.energy) * (1 - Math.exp(-delta * 4.2));
    this.energyTarget *= Math.pow(0.16, delta);
    const analyzerBass = this.stateEnabledMusic() ? this.audioLevels.bass : 0;
    this.beatTarget = analyzerBass > 0.6 ? 1 : analyzerBass * 0.48;
    this.beat += (this.beatTarget - this.beat) * (1 - Math.exp(-delta * (this.beatTarget > this.beat ? 12 : 3.4)));

    this.currentMorph += (this.targetMorph - this.currentMorph) * (1 - Math.exp(-delta * 2.15));
    this.pointerWorld.lerp(this.pointerWorldTarget, 1 - Math.exp(-delta * 8));
    this.pointerForce += (this.pointerForceTarget - this.pointerForce) * (1 - Math.exp(-delta * 7));

    this.treeUniforms.uTime.value = this.elapsed;
    this.treeUniforms.uMorph.value = this.currentMorph;
    this.treeUniforms.uEnergy.value = this.energy;
    this.treeUniforms.uBeat.value = this.beat;
    this.treeUniforms.uPointer.value.copy(this.pointerWorld);
    this.treeUniforms.uPointerForce.value = this.pointerForce;
    this.starUniforms.uTime.value = this.elapsed;
    this.starUniforms.uPixelRatio.value = this.pixelRatio;
    this.snowUniforms.uTime.value = this.elapsed;
    this.snowUniforms.uPixelRatio.value = this.pixelRatio;
    this.snowUniforms.uWind.value = 0.8 + this.energy * 2.2 + this.beat * 1.4;
    this.auroraMaterialA.uniforms.uTime.value = this.elapsed;
    this.auroraMaterialA.uniforms.uEnergy.value = this.energy;
    this.auroraMaterialB.uniforms.uTime.value = this.elapsed * 0.82;
    this.auroraMaterialB.uniforms.uEnergy.value = this.energy * 0.85;
    this.groundMaterial.uniforms.uTime.value = this.elapsed;
    this.groundMaterial.uniforms.uBeat.value = this.beat;
    this.groundMaterial.uniforms.uEnergy.value = this.energy;
    this.gradePass.uniforms.uEnergy.value = this.energy;
    this.gradePass.uniforms.uTime.value = this.elapsed;

    this.starPoints.rotation.y = this.elapsed * 0.008;
    this.particleCloud.rotation.y = Math.sin(this.elapsed * 0.17) * 0.025 + this.currentMorph * 0.06;

    this.starTopper.position.y = 8.9 + Math.sin(this.elapsed * 1.2) * 0.08;
    this.starTopper.scale.setScalar(2.45 + this.beat * 0.36 + this.energy * 0.24);
    this.starTopper.material.rotation = Math.sin(this.elapsed * 0.35) * 0.08;
    this.topHalo.position.y = this.starTopper.position.y;
    this.topHalo.scale.setScalar(5.2 + this.beat * 0.9 + this.energy * 0.6);
    this.haloRings.forEach((ring, index) => {
      ring.position.y = 8.25 + Math.sin(this.elapsed * 0.8 + index) * 0.08;
      ring.rotation.z += delta * (0.11 + index * 0.045) * (index % 2 === 0 ? 1 : -1);
      ring.scale.setScalar(1 + this.beat * 0.04);
    });

    for (const ornament of this.ornaments) {
      const phase = Number(ornament.userData.phase ?? 0);
      const baseY = Number(ornament.userData.baseY ?? ornament.position.y);
      ornament.position.y = baseY + Math.sin(this.elapsed * 0.9 + phase) * 0.11;
      const pulse = 1 + Math.sin(this.elapsed * 1.7 + phase) * 0.12 + this.beat * 0.18;
      const baseScale = ornament.userData.baseScale ?? ornament.scale.x;
      ornament.userData.baseScale = baseScale;
      ornament.scale.setScalar(baseScale * pulse);
    }

    this.photoGroup.rotation.y = this.elapsed * 0.095;
    for (const object of this.photoObjects) {
      const bob = Math.sin(this.elapsed * 0.8 + object.phase) * 0.2;
      object.sprite.position.set(
        Math.cos(object.angle) * object.radius,
        object.baseY + bob,
        Math.sin(object.angle) * object.radius,
      );
      object.halo.position.copy(object.sprite.position);
      const pulse = 1 + Math.sin(this.elapsed * 1.5 + object.phase) * 0.09 + this.beat * 0.16;
      object.sprite.scale.setScalar(1.76 * pulse);
      object.halo.scale.setScalar(2.35 * pulse);
    }
  }

  private stateEnabledMusic(): boolean {
    return this.audioLevels.overall > 0 || this.audioLevels.bass > 0;
  }

  private updateIntro(delta: number): void {
    if (!this.introActive) return;
    this.introTime += delta;
    if (this.introStage === 0 && this.introTime > 0.45) {
      this.introStage = 1;
      this.spawnShockwave(new THREE.Vector3(0, 8.8, 0.6), 1.1);
      this.spawnBurst(new THREE.Vector3(0, 8.8, 0.8), 130, 7.2, 1.15);
    }
    if (this.introStage === 1 && this.introTime > 1.15) {
      this.introStage = 2;
      this.spawnBurst(new THREE.Vector3(-5.8, 7.2, 0.2), 110, 6.3, 0.95);
      this.spawnBurst(new THREE.Vector3(5.9, 7.7, 0.3), 110, 6.3, 0.95);
      this.shake = Math.max(this.shake, 0.5);
    }
    if (this.introStage === 2 && this.introTime > 2.05) {
      this.introStage = 3;
      this.energyTarget = 0.92;
      this.spawnBurst(new THREE.Vector3(0, 2.5, 1.4), 170, 8.1, 1.25);
      this.spawnShockwave(new THREE.Vector3(0, 2.4, 0.8), 1.35);
    }
    if (this.introTime > 3.1) {
      this.introActive = false;
    }
  }

  private readonly tick = (): void => {
    if (!this.running) return;
    const frameMs = this.clock.getDelta() * 1000;
    const delta = Math.min(0.05, Math.max(0.001, frameMs / 1000));
    this.lastFrameMs = frameMs;
    this.elapsed += delta;

    this.updateIntro(delta);
    this.updateCamera(delta);
    this.updateTheme(delta);
    this.updateParticles(delta);
    this.updateBursts(delta);

    if (this.useBloom) this.composer.render();
    else this.renderer.render(this.world, this.camera);

    this.options.onFrame(this.lastFrameMs);
    this.animationFrame = requestAnimationFrame(this.tick);
  };
}
