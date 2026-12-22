import * as THREE from 'three';
import { TAM_LO_WARD_PLACE_RANGE, TAM_LO_WARD_TICKS, TAM_LO_WARD_VISION_RADIUS } from '../../sim/tamLo/items';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isTamLoPointVisibleToTeam } from '../../sim/tamLo/vision';
import type { TamLoWardState, TeamId, World } from '../../sim/types';
import { TAM_LO_WARD_HP } from '../../sim/tamLo/wards';
import { tamLoGroundHeight } from './tamLoHeight';

/**
 * 24a Mắt canh render: a small procedural eye-totem per ward (own team always; enemy wards only where the local team
 * has vision), a faint 8m vision circle + a shrinking countdown ring for own-team wards, and the targeting preview
 * (7m range ring around the hero + ground circle at the cursor, green = valid / red = invalid).
 * 26a: 3 HP pips above every visible ward (a camera-facing sprite) and a short break effect (totem topples and shrinks,
 * shards fly out) when a ward is destroyed before it expires.
 */
export interface TamLoWardAim {
  readonly x: number;
  readonly z: number;
  readonly valid: boolean;
}

export interface TamLoWardsRenderHandle {
  sync(world: World, localTeamId: TeamId, localHero: { readonly x: number; readonly z: number } | null, elapsedSeconds: number): void;
  setAim(aim: TamLoWardAim | null): void;
  dispose(): void;
}

const TEAM_COLORS: readonly [number, number] = [0x38bdf8, 0xf87171];
const COUNTDOWN_SEGMENTS = 48;
const LIFT = 0.06;
const BREAK_SECONDS = 0.45;

/** Canvas texture of `hp` filled pips out of TAM_LO_WARD_HP (team-coloured fill, dark outline). */
function makePipTexture(hp: number, color: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const n = TAM_LO_WARD_HP;
  const canvas = document.createElement('canvas');
  canvas.width = 32 * n;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const hex = `#${color.toString(16).padStart(6, '0')}`;
  for (let i = 0; i < n; i += 1) {
    const cx = 16 + 32 * i;
    ctx.beginPath();
    ctx.arc(cx, 16, 10, 0, Math.PI * 2);
    ctx.fillStyle = i < hp ? hex : 'rgba(15,23,42,0.55)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface WardVisual {
  readonly group: THREE.Group;
  readonly pips: THREE.Sprite;
  lastHp: number;
  hitFlashUntil: number;
  expireTick: number;
  readonly totem: THREE.Group;
  readonly eye: THREE.Mesh;
  readonly baseEyeMat: THREE.MeshStandardMaterial;
  readonly visionRing: THREE.Mesh;
  readonly visionDisc: THREE.Mesh;
  readonly countdown: THREE.Mesh;
  readonly countdownGeo: THREE.RingGeometry;
}

function flat(mesh: THREE.Mesh): THREE.Mesh {
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 3;
  return mesh;
}

export function createTamLoWardsRender(parent: THREE.Object3D): TamLoWardsRenderHandle {
  const root = new THREE.Group();
  root.name = 'tamLoWards';
  parent.add(root);

  // Shared geometry / materials.
  const postGeo = new THREE.CylinderGeometry(0.07, 0.11, 1.0, 8);
  postGeo.translate(0, 0.5, 0);
  const capGeo = new THREE.ConeGeometry(0.2, 0.22, 8);
  const eyeGeo = new THREE.SphereGeometry(0.2, 16, 12);
  const pupilGeo = new THREE.SphereGeometry(0.09, 12, 8);
  const baseGeo = new THREE.CylinderGeometry(0.22, 0.28, 0.12, 10);
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.85 });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x111827 });
  const teamEyeMats = TEAM_COLORS.map((c) => new THREE.MeshStandardMaterial({ color: 0xfefce8, emissive: c, emissiveIntensity: 0.9, roughness: 0.4 }));
  const hitFlashMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const teamCapMats = TEAM_COLORS.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 }));
  const visionRingGeo = new THREE.RingGeometry(TAM_LO_WARD_VISION_RADIUS - 0.12, TAM_LO_WARD_VISION_RADIUS, 96);
  const visionDiscGeo = new THREE.CircleGeometry(TAM_LO_WARD_VISION_RADIUS, 64);
  const ringMat = (color: number, opacity: number): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide, forceSinglePass: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
  const visionRingMats = TEAM_COLORS.map((c) => ringMat(c, 0.45));
  const visionDiscMats = TEAM_COLORS.map((c) => ringMat(c, 0.06));
  const countdownMats = TEAM_COLORS.map(() => ringMat(0xfde68a, 0.9));

  const visuals = new Map<number, WardVisual>();
  // pipMats[team][hp]
  const pipMats = TEAM_COLORS.map((c) => {
    const out: THREE.SpriteMaterial[] = [];
    for (let hp = 0; hp <= TAM_LO_WARD_HP; hp += 1) {
      const tex = makePipTexture(hp, c);
      out.push(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
    }
    return out;
  });
  const shardGeo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
  interface Breaking {
    readonly group: THREE.Group;
    readonly totem: THREE.Group;
    readonly shards: THREE.Mesh[];
    readonly dirs: { x: number; z: number }[];
    readonly countdownGeo: THREE.RingGeometry;
    start: number;
  }
  const breaking: Breaking[] = [];

  const makeVisual = (w: TamLoWardState): WardVisual => {
    const team = w.teamId === 1 ? 1 : 0;
    const group = new THREE.Group();
    const totem = new THREE.Group();
    const base = new THREE.Mesh(baseGeo, woodMat);
    base.position.y = 0.06;
    const post = new THREE.Mesh(postGeo, woodMat);
    const eye = new THREE.Mesh(eyeGeo, teamEyeMats[team]!);
    eye.position.y = 1.15;
    eye.scale.set(1, 0.75, 1);
    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.position.set(0, 0, 0.16);
    pupil.scale.set(1, 1.2, 0.5);
    eye.add(pupil);
    const cap = new THREE.Mesh(capGeo, teamCapMats[team]!);
    cap.position.y = 1.4;
    totem.add(base, post, eye, cap);
    for (const o of [base, post, eye, cap]) o.castShadow = true;
    const visionRing = flat(new THREE.Mesh(visionRingGeo, visionRingMats[team]!));
    visionRing.position.y = LIFT;
    const visionDisc = flat(new THREE.Mesh(visionDiscGeo, visionDiscMats[team]!));
    visionDisc.position.y = LIFT * 0.5;
    const countdownGeo = new THREE.RingGeometry(0.42, 0.56, COUNTDOWN_SEGMENTS, 1, Math.PI / 2, Math.PI * 2);
    const countdown = flat(new THREE.Mesh(countdownGeo, countdownMats[team]!));
    countdown.position.y = LIFT * 1.5;
    const pips = new THREE.Sprite(pipMats[team]![TAM_LO_WARD_HP]!);
    pips.position.y = 1.85;
    pips.scale.set(0.66, 0.22, 1);
    pips.renderOrder = 6;
    group.add(totem, visionDisc, visionRing, countdown, pips);
    root.add(group);
    return { group, pips, lastHp: w.hp, hitFlashUntil: 0, expireTick: w.expireTick, totem, eye, baseEyeMat: teamEyeMats[team]!, visionRing, visionDisc, countdown, countdownGeo };
  };

  // Targeting preview.
  const aimDiscGeo = new THREE.CircleGeometry(0.55, 32);
  const aimRingGeo = new THREE.RingGeometry(0.55, 0.72, 40);
  const aimVisionGeo = new THREE.RingGeometry(TAM_LO_WARD_VISION_RADIUS - 0.08, TAM_LO_WARD_VISION_RADIUS, 96);
  const rangeGeo = new THREE.RingGeometry(TAM_LO_WARD_PLACE_RANGE - 0.08, TAM_LO_WARD_PLACE_RANGE, 96);
  const aimOk = ringMat(0x4ade80, 0.55);
  const aimBad = ringMat(0xef4444, 0.55);
  const aimRingOk = ringMat(0x86efac, 0.95);
  const aimRingBad = ringMat(0xfca5a5, 0.95);
  const aimVisionOk = ringMat(0x4ade80, 0.35);
  const rangeMat = ringMat(0xfde68a, 0.4);
  const aimGroup = new THREE.Group();
  const aimDisc = flat(new THREE.Mesh(aimDiscGeo, aimOk));
  const aimRing = flat(new THREE.Mesh(aimRingGeo, aimRingOk));
  const aimVision = flat(new THREE.Mesh(aimVisionGeo, aimVisionOk));
  aimDisc.position.y = LIFT * 2;
  aimRing.position.y = LIFT * 2;
  aimVision.position.y = LIFT * 2;
  aimGroup.add(aimDisc, aimRing, aimVision);
  aimGroup.visible = false;
  const rangeRing = flat(new THREE.Mesh(rangeGeo, rangeMat));
  rangeRing.visible = false;
  root.add(aimGroup, rangeRing);
  let aim: TamLoWardAim | null = null;

  return {
    setAim(next: TamLoWardAim | null): void {
      aim = next;
    },
    sync(world: World, localTeamId: TeamId, localHero, elapsedSeconds: number): void {
      const wards = world.tamLo?.wards ?? [];
      const live = new Set<number>();
      for (const w of wards) {
        live.add(w.id);
        let v = visuals.get(w.id);
        if (!v) {
          v = makeVisual(w);
          visuals.set(w.id, v);
        }
        const own = w.teamId === localTeamId;
        const seen = own || isTamLoPointVisibleToTeam(world, w.x, w.z, localTeamId);
        v.group.visible = seen;
        if (!seen) continue;
        v.group.position.set(w.x, tamLoGroundHeight(w.x, w.z), w.z);
        if (w.hp < v.lastHp) v.hitFlashUntil = elapsedSeconds + 0.14;
        v.lastHp = w.hp;
        v.expireTick = w.expireTick;
        const flashOn = elapsedSeconds < v.hitFlashUntil;
        const wantEyeMat = flashOn ? hitFlashMat : v.baseEyeMat;
        if (v.eye.material !== wantEyeMat) v.eye.material = wantEyeMat;
        const pulse = flashOn ? 1.2 : 1.0;
        v.totem.scale.setScalar(pulse);
        const pipMat = pipMats[w.teamId === 1 ? 1 : 0]![Math.max(0, Math.min(TAM_LO_WARD_HP, w.hp))]!;
        if (v.pips.material !== pipMat) v.pips.material = pipMat;
        v.eye.rotation.y = elapsedSeconds * 1.2;
        v.eye.position.y = 1.15 + Math.sin(elapsedSeconds * 2.4 + w.id) * 0.04;
        v.visionRing.visible = own;
        v.visionDisc.visible = own;
        v.countdown.visible = own;
        if (own) {
          const frac = Math.max(0, Math.min(1, (w.expireTick - world.tick) / TAM_LO_WARD_TICKS));
          const segs = Math.max(0, Math.ceil(frac * COUNTDOWN_SEGMENTS));
          v.countdownGeo.setDrawRange(0, segs * 6);
          // Last 5 seconds: the countdown ring blinks.
          const secLeft = (w.expireTick - world.tick) / TAM_LO_TICKS_PER_REAL_SEC;
          (v.countdown.material as THREE.MeshBasicMaterial).opacity = 0.9;
          v.countdown.visible = secLeft > 5 || Math.sin(elapsedSeconds * 14) > -0.2;
        }
      }
      for (const [id, v] of visuals) {
        if (live.has(id)) continue;
        visuals.delete(id);
        // Destroyed (not expired / replaced at full HP) while visible -> break effect.
        if (v.group.visible && world.tick < v.expireTick && v.lastHp < TAM_LO_WARD_HP) {
          v.visionRing.visible = false;
          v.visionDisc.visible = false;
          v.countdown.visible = false;
          v.pips.visible = false;
          const shards: THREE.Mesh[] = [];
          const dirs: { x: number; z: number }[] = [];
          for (let i = 0; i < 6; i += 1) {
            const a = (i / 6) * Math.PI * 2 + id;
            const m = new THREE.Mesh(shardGeo, i % 2 === 0 ? woodMat : v.baseEyeMat);
            m.position.set(0, 1.1, 0);
            v.group.add(m);
            shards.push(m);
            dirs.push({ x: Math.cos(a), z: Math.sin(a) });
          }
          breaking.push({ group: v.group, totem: v.totem, shards, dirs, countdownGeo: v.countdownGeo, start: elapsedSeconds });
          continue;
        }
        root.remove(v.group);
        v.countdownGeo.dispose();
      }
      for (let i = breaking.length - 1; i >= 0; i -= 1) {
        const b = breaking[i]!;
        const k = Math.max(0, Math.min(1, (elapsedSeconds - b.start) / BREAK_SECONDS));
        b.totem.rotation.z = k * 1.3;
        const s = Math.max(0.001, 1 - k);
        b.totem.scale.set(s, s, s);
        for (let j = 0; j < b.shards.length; j += 1) {
          const sh = b.shards[j]!;
          const d = b.dirs[j]!;
          sh.position.set(d.x * k * 1.2, 1.1 + k * 0.8 - k * k * 1.6, d.z * k * 1.2);
          sh.rotation.set(k * 6, k * 4, 0);
        }
        if (k >= 1) {
          root.remove(b.group);
          b.countdownGeo.dispose();
          breaking.splice(i, 1);
        }
      }

      if (aim && localHero) {
        aimGroup.visible = true;
        aimGroup.position.set(aim.x, tamLoGroundHeight(aim.x, aim.z), aim.z);
        aimDisc.material = aim.valid ? aimOk : aimBad;
        aimRing.material = aim.valid ? aimRingOk : aimRingBad;
        aimVision.visible = aim.valid;
        rangeRing.visible = true;
        rangeRing.position.set(localHero.x, tamLoGroundHeight(localHero.x, localHero.z) + LIFT * 2, localHero.z);
      } else {
        aimGroup.visible = false;
        rangeRing.visible = false;
      }
    },
    dispose(): void {
      parent.remove(root);
      for (const v of visuals.values()) v.countdownGeo.dispose();
      visuals.clear();
      for (const b of breaking) b.countdownGeo.dispose();
      breaking.length = 0;
      shardGeo.dispose();
      for (const row of pipMats) for (const m of row) {
        m.map?.dispose();
        m.dispose();
      }
      for (const g of [postGeo, capGeo, eyeGeo, pupilGeo, baseGeo, visionRingGeo, visionDiscGeo, aimDiscGeo, aimRingGeo, aimVisionGeo, rangeGeo]) g.dispose();
      for (const m of [woodMat, pupilMat, hitFlashMat, ...teamEyeMats, ...teamCapMats, ...visionRingMats, ...visionDiscMats, ...countdownMats, aimOk, aimBad, aimRingOk, aimRingBad, aimVisionOk, rangeMat]) m.dispose();
    },
  };
}
