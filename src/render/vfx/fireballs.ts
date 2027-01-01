import * as THREE from 'three';
import { OutputShaderMaterial } from '../directOutput';
import { SHARED_VFX_INTENSITY_UNIFORM, syncSharedVfxIntensityUniform } from './shaders';

/**
 * Cung thủ F1 fireballs: replaces the thin arrows. Pooled homing balls (glowing core + flame shell + fading trail ribbon,
 * slight wobble) that land exactly when the sim hit lands, then burst (flash + expanding flame shell). `scale` > 1 for Hỏa Tiễn.
 */

const BALL_POOL = 6;
const BURST_POOL = 4;
const TRAIL_POINTS = 12;
const BURST_SECONDS = 0.45;
const TRAIL_LINGER = 0.3;

function createFlameMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uAlpha: { value: 1 },
      uCore: { value: 1 },
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main() {
  vP = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: /* glsl */ `
uniform float uTime; uniform float uAlpha; uniform float uCore; uniform float uVfxIntensity;
varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main() {
  float f = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
  float flick = 0.75 + 0.25 * sin(vP.x * 23.0 + uTime * 30.0) * sin(vP.y * 19.0 - uTime * 24.0 + vP.z * 17.0);
  vec3 hot = vec3(3.0, 2.4, 1.2);
  vec3 mid = vec3(2.4, 0.85, 0.12);
  vec3 col = mix(mid, hot, pow(f, 2.2 * (1.2 - uCore * 0.6)));
  float a = (uCore > 0.5 ? (0.55 + 0.45 * f) : pow(1.0 - f, 0.8) * 0.65) * flick * uAlpha;
  gl_FragColor = vec4(col * uVfxIntensity, a);
}`,
  });
}

function createTrailMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute float aFade; varying float vFade; varying float vSide;
void main() { vFade = aFade; vSide = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying float vFade; varying float vSide;
void main() {
  float edge = 1.0 - abs(vSide * 2.0 - 1.0);
  vec3 col = mix(vec3(2.2, 0.55, 0.08), vec3(3.0, 2.0, 0.8), vFade * vFade);
  float a = vFade * edge * 0.9;
  if (a < 0.004) discard;
  gl_FragColor = vec4(col * uVfxIntensity, a);
}`,
  });
}

interface Ball {
  readonly root: THREE.Group;
  readonly core: THREE.Mesh;
  readonly shell: THREE.Mesh;
  readonly coreMat: THREE.ShaderMaterial;
  readonly shellMat: THREE.ShaderMaterial;
  readonly trail: THREE.Mesh;
  readonly trailPos: THREE.BufferAttribute;
  readonly trailFade: THREE.BufferAttribute;
  readonly hist: Float32Array;
  histCount: number;
  active: boolean;
  state: 'wait' | 'fly' | 'linger';
  from: THREE.Vector3;
  targetId: number;
  delay: number;
  flight: number;
  t: number;
  linger: number;
  scale: number;
  alphaScale: number;
  phase: number;
  last: THREE.Vector3;
}

interface Burst {
  readonly shell: THREE.Mesh;
  readonly flash: THREE.Mesh;
  readonly shellMat: THREE.ShaderMaterial;
  readonly flashMat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  scale: number;
}

export interface FireballFx {
  readonly group: THREE.Group;
  spawn(from: THREE.Vector3, targetId: number, delaySec: number, flightSec: number, scale: number, alphaScale?: number): void;
  update(dt: number, camera: THREE.Camera | undefined, getTargetChest: (id: number) => THREE.Vector3 | null, onImpact: (at: THREE.Vector3, scale: number) => void, isPointVisible?: ((x: number, z: number) => boolean) | null): void;
  clear(): void;
  dispose(): void;
}

const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _s = new THREE.Vector3();
const _w = new THREE.Vector3();

export function createFireballFx(): FireballFx {
  syncSharedVfxIntensityUniform();
  const group = new THREE.Group();
  group.name = 'vfx-fireballs';
  const ico = new THREE.IcosahedronGeometry(1, 1);
  const trailMat = createTrailMaterial();
  let time = 0;

  const balls: Ball[] = [];
  for (let i = 0; i < BALL_POOL; i += 1) {
    const root = new THREE.Group();
    const coreMat = createFlameMaterial();
    coreMat.uniforms.uCore!.value = 1;
    const shellMat = createFlameMaterial();
    shellMat.uniforms.uCore!.value = 0;
    const core = new THREE.Mesh(ico, coreMat);
    const shell = new THREE.Mesh(ico, shellMat);
    root.add(core, shell);
    root.visible = false;
    group.add(root);
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(TRAIL_POINTS * 2 * 3);
    const fade = new Float32Array(TRAIL_POINTS * 2);
    const uv = new Float32Array(TRAIL_POINTS * 2 * 2);
    const idx: number[] = [];
    for (let k = 0; k < TRAIL_POINTS; k += 1) {
      uv[k * 4] = k / (TRAIL_POINTS - 1);
      uv[k * 4 + 1] = 0;
      uv[k * 4 + 2] = k / (TRAIL_POINTS - 1);
      uv[k * 4 + 3] = 1;
      if (k < TRAIL_POINTS - 1) idx.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2);
    }
    const trailPos = new THREE.BufferAttribute(pos, 3);
    const trailFade = new THREE.BufferAttribute(fade, 1);
    g.setAttribute('position', trailPos);
    g.setAttribute('aFade', trailFade);
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    const trail = new THREE.Mesh(g, trailMat);
    trail.frustumCulled = false;
    trail.visible = false;
    trail.renderOrder = 23;
    group.add(trail);
    core.renderOrder = 24;
    shell.renderOrder = 24;
    balls.push({
      root, core, shell, coreMat, shellMat, trail, trailPos, trailFade, hist: new Float32Array(TRAIL_POINTS * 3), histCount: 0,
      active: false, state: 'wait', from: new THREE.Vector3(), targetId: -1, delay: 0, flight: 0.1, t: 0, linger: 0, scale: 1, alphaScale: 1, phase: 0, last: new THREE.Vector3(),
    });
  }

  const bursts: Burst[] = [];
  for (let i = 0; i < BURST_POOL; i += 1) {
    const shellMat = createFlameMaterial();
    shellMat.uniforms.uCore!.value = 0;
    const flashMat = createFlameMaterial();
    flashMat.uniforms.uCore!.value = 1;
    const shell = new THREE.Mesh(ico, shellMat);
    const flash = new THREE.Mesh(ico, flashMat);
    shell.visible = false;
    flash.visible = false;
    shell.renderOrder = 25;
    flash.renderOrder = 25;
    group.add(shell, flash);
    bursts.push({ shell, flash, shellMat, flashMat, active: false, age: 0, scale: 1 });
  }
  let burstCursor = 0;
  let ballCursor = 0;

  const writeTrail = (b: Ball, fadeAll: number): void => {
    // Ribbon of width ~0.5*scale facing roughly up, newest point first.
    const w = 0.16 * b.scale;
    for (let k = 0; k < TRAIL_POINTS; k += 1) {
      const src = Math.min(k, Math.max(0, b.histCount - 1));
      _p.set(b.hist[src * 3]!, b.hist[src * 3 + 1]!, b.hist[src * 3 + 2]!);
      const f = (1 - k / (TRAIL_POINTS - 1)) * fadeAll * (k < b.histCount ? 1 : 0);
      const ww = w * (0.35 + 0.65 * (1 - k / (TRAIL_POINTS - 1)));
      b.trailPos.setXYZ(k * 2, _p.x, _p.y - ww, _p.z);
      b.trailPos.setXYZ(k * 2 + 1, _p.x, _p.y + ww, _p.z);
      b.trailFade.setX(k * 2, f);
      b.trailFade.setX(k * 2 + 1, f);
    }
    b.trailPos.needsUpdate = true;
    b.trailFade.needsUpdate = true;
  };

  return {
    group,
    spawn(from, targetId, delaySec, flightSec, scale, alphaScale = 1): void {
      let b = balls.find((x) => !x.active);
      if (!b) b = balls[ballCursor++ % BALL_POOL]!;
      b.active = true;
      b.state = delaySec > 0 ? 'wait' : 'fly';
      b.from.copy(from);
      b.targetId = targetId;
      b.delay = delaySec;
      b.flight = Math.max(0.03, flightSec);
      b.t = 0;
      b.linger = 0;
      b.scale = scale;
      b.alphaScale = Math.max(0.05, Math.min(1, alphaScale));
      b.coreMat.uniforms.uAlpha!.value = b.alphaScale;
      b.shellMat.uniforms.uAlpha!.value = b.alphaScale;
      b.phase = Math.random() * 6.28;
      b.histCount = 0;
      b.root.visible = false;
      b.trail.visible = false;
    },
    update(dt, camera, getTargetChest, onImpact, isPointVisible): void {
      time += dt;
      void camera;
      for (const b of balls) {
        if (!b.active) continue;
        if (b.state === 'wait') {
          b.delay -= dt;
          if (b.delay > 0) continue;
          b.t = -b.delay;
          b.state = 'fly';
        } else if (b.state === 'fly') {
          b.t += dt;
        }
        if (b.state === 'fly') {
          const tgt = getTargetChest(b.targetId);
          const k = tgt ? Math.min(1, b.t / b.flight) : 1;
          if (!tgt || k >= 1) {
            // 16ap: impact burst only where the viewer can see it (fog of war); travelling part is hidden per frame below.
            if (tgt && (!isPointVisible || isPointVisible(tgt.x, tgt.z))) {
              onImpact(tgt, b.scale);
              const bu = bursts[burstCursor++ % BURST_POOL]!;
              bu.active = true;
              bu.age = 0;
              bu.scale = b.scale;
              bu.shell.position.copy(tgt);
              bu.flash.position.copy(tgt);
              bu.shell.visible = true;
              bu.flash.visible = true;
            }
            b.state = 'linger';
            b.linger = 0;
            b.root.visible = false;
          } else {
            _p.copy(b.from).lerp(tgt, k);
            // Slight wobble perpendicular to the flight line, fading out on approach; gentle arc.
            _d.subVectors(tgt, b.from).normalize();
            _s.set(-_d.z, 0, _d.x);
            const wob = Math.sin(time * 38 + b.phase) * 0.09 * (1 - k) * b.scale;
            _p.addScaledVector(_s, wob);
            _p.y += Math.sin(Math.PI * k) * 0.25 * b.scale + Math.cos(time * 31 + b.phase) * 0.05 * (1 - k);
            b.root.position.copy(_p);
            b.last.copy(_p);
            const r = 0.2 * b.scale;
            b.core.scale.setScalar(r * 0.62);
            b.shell.scale.setScalar(r * (1.0 + 0.12 * Math.sin(time * 40 + b.phase)));
            b.coreMat.uniforms.uTime!.value = time;
            b.shellMat.uniforms.uTime!.value = time;
            const seen = !isPointVisible || isPointVisible(_p.x, _p.z);
            b.root.visible = seen;
            // push history (newest first)
            if (b.histCount < TRAIL_POINTS) b.histCount += 1;
            b.hist.copyWithin(3, 0, (TRAIL_POINTS - 1) * 3);
            b.hist[0] = _p.x;
            b.hist[1] = _p.y;
            b.hist[2] = _p.z;
            b.trail.visible = seen;
            writeTrail(b, b.alphaScale);
          }
        }
        if (b.state === 'linger') {
          b.linger += dt;
          if (b.linger >= TRAIL_LINGER) {
            b.active = false;
            b.trail.visible = false;
          } else {
            if (isPointVisible && !isPointVisible(b.last.x, b.last.z)) b.trail.visible = false;
            writeTrail(b, (1 - b.linger / TRAIL_LINGER) * b.alphaScale);
          }
        }
      }
      for (const bu of bursts) {
        if (!bu.active) continue;
        bu.age += dt;
        const p = bu.age / BURST_SECONDS;
        if (p >= 1) {
          bu.active = false;
          bu.shell.visible = false;
          bu.flash.visible = false;
          continue;
        }
        const e = 1 - (1 - p) * (1 - p);
        bu.shell.scale.setScalar(bu.scale * (0.3 + 1.5 * e));
        bu.flash.scale.setScalar(bu.scale * 0.55 * (1 - p) + 0.02);
        bu.shellMat.uniforms.uAlpha!.value = (1 - p) * 0.9;
        bu.flashMat.uniforms.uAlpha!.value = (1 - p) * (1 - p);
        bu.shellMat.uniforms.uTime!.value = time;
        bu.flashMat.uniforms.uTime!.value = time;
      }
      void _w;
    },
    clear(): void {
      for (const b of balls) {
        b.active = false;
        b.root.visible = false;
        b.trail.visible = false;
      }
      for (const bu of bursts) {
        bu.active = false;
        bu.shell.visible = false;
        bu.flash.visible = false;
      }
    },
    dispose(): void {
      ico.dispose();
      trailMat.dispose();
      for (const b of balls) {
        b.coreMat.dispose();
        b.shellMat.dispose();
        b.trail.geometry.dispose();
      }
      for (const bu of bursts) {
        bu.shellMat.dispose();
        bu.flashMat.dispose();
      }
    },
  };
}
