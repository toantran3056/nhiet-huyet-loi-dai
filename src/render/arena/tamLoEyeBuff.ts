import * as THREE from 'three';
import { BUFF_EYE_RADIUS, JUNGLE_CAMP_I1, JUNGLE_CAMP_I2, TAM_LO_JUNGLE_CAMPS } from '../../sim/tamLo/jungle';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import type { TeamId, World } from '../../sim/types';
import { tamLoGroundHeight } from './tamLoHeight';

/**
 * 27 Mắt soi sáng (Dã miêu buff) render, own team only: while any hero of the local team holds `eye1` / `eye2`, the lit
 * Dã miêu den shows a small glowing eye floating over it and a faint team-coloured 18m disc + ring on the ground
 * (the area the team sees and runs 15% faster in). Everything fades out over the last 5 seconds. Render-only.
 */
export interface TamLoEyeBuffRenderHandle {
  sync(world: World, localTeamId: TeamId, elapsedSeconds: number): void;
  dispose(): void;
}

const TEAM_COLORS: readonly [number, number] = [0x38bdf8, 0xf87171];
const FADE_SECONDS = 5;
const RING_OPACITY = 0.5;
const DISC_OPACITY = 0.07;
const LIFT = 0.07;
/** Height of the floating eye over the den (m). */
const EYE_Y = 3.0;

/** Ticks left of the local team's eye buff on den `which` (max over its heroes; 0 = off). */
export function tamLoTeamEyeTicks(world: World, teamId: TeamId, which: 1 | 2): number {
  let best = 0;
  for (const f of world.fighters) {
    if (f.teamId !== teamId) continue;
    const v = which === 1 ? f.inv.eye1 : f.inv.eye2;
    if (v > best) best = v;
  }
  return best;
}

/** 0..1 visibility of the buff markers: 1 until the last 5s, then fades linearly to 0. */
export function tamLoEyeBuffAlpha(ticksLeft: number): number {
  if (ticksLeft <= 0) return 0;
  return Math.min(1, ticksLeft / (FADE_SECONDS * TAM_LO_TICKS_PER_REAL_SEC));
}

export function createTamLoEyeBuffRender(parent: THREE.Object3D): TamLoEyeBuffRenderHandle {
  const root = new THREE.Group();
  root.name = 'tamLoEyeBuff';
  parent.add(root);
  const ringGeo = new THREE.RingGeometry(BUFF_EYE_RADIUS - 0.18, BUFF_EYE_RADIUS, 128);
  const discGeo = new THREE.CircleGeometry(BUFF_EYE_RADIUS, 72);
  const eyeGeo = new THREE.SphereGeometry(0.7, 22, 16);
  const pupilGeo = new THREE.SphereGeometry(0.32, 14, 10);
  const haloGeo = new THREE.RingGeometry(0.9, 1.15, 40);
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x111827, transparent: true });
  const flatMat = (color: number, opacity: number): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

  interface Den {
    readonly group: THREE.Group;
    readonly eye: THREE.Group;
    readonly ringMat: THREE.MeshBasicMaterial;
    readonly discMat: THREE.MeshBasicMaterial;
    readonly eyeMat: THREE.MeshStandardMaterial;
    readonly haloMat: THREE.MeshBasicMaterial;
    team: number;
  }
  const dens: Den[] = [];
  for (const idx of [JUNGLE_CAMP_I1, JUNGLE_CAMP_I2]) {
    const c = TAM_LO_JUNGLE_CAMPS[idx]!;
    const group = new THREE.Group();
    group.name = `tamLoEyeBuff${idx === JUNGLE_CAMP_I1 ? 1 : 2}`;
    group.position.set(c.x, tamLoGroundHeight(c.x, c.z), c.z);
    const ringMat = flatMat(TEAM_COLORS[0], RING_OPACITY);
    const discMat = flatMat(TEAM_COLORS[0], DISC_OPACITY);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = LIFT;
    ring.renderOrder = 3;
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = LIFT * 0.5;
    disc.renderOrder = 3;
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0xfefce8, emissive: TEAM_COLORS[0], emissiveIntensity: 1.4, roughness: 0.35, transparent: true });
    const haloMat = flatMat(TEAM_COLORS[0], 0.55);
    const eye = new THREE.Group();
    const ball = new THREE.Mesh(eyeGeo, eyeMat);
    ball.scale.set(1, 0.7, 1);
    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.position.set(0, 0, 0.55);
    const halo = new THREE.Mesh(haloGeo, haloMat);
    eye.add(ball, pupil, halo);
    eye.position.y = EYE_Y;
    group.add(disc, ring, eye);
    group.visible = false;
    root.add(group);
    dens.push({ group, eye, ringMat, discMat, eyeMat, haloMat, team: 0 });
  }

  return {
    sync(world: World, localTeamId: TeamId, elapsedSeconds: number): void {
      if (world.config.mode !== 'tamLo') {
        for (const d of dens) d.group.visible = false;
        return;
      }
      for (let i = 0; i < dens.length; i += 1) {
        const d = dens[i]!;
        const left = tamLoTeamEyeTicks(world, localTeamId, i === 0 ? 1 : 2);
        const a = tamLoEyeBuffAlpha(left);
        d.group.visible = a > 0;
        if (a <= 0) continue;
        if (d.team !== localTeamId) {
          d.team = localTeamId;
          const col = TEAM_COLORS[localTeamId === 1 ? 1 : 0];
          d.ringMat.color.setHex(col);
          d.discMat.color.setHex(col);
          d.haloMat.color.setHex(col);
          d.eyeMat.emissive.setHex(col);
        }
        d.ringMat.opacity = RING_OPACITY * a;
        d.discMat.opacity = DISC_OPACITY * a;
        d.haloMat.opacity = 0.55 * a;
        d.eyeMat.opacity = a;
        pupilMat.opacity = a;
        d.eye.rotation.y = elapsedSeconds * 0.9;
        d.eye.position.y = EYE_Y + Math.sin(elapsedSeconds * 2.2 + i) * 0.12;
      }
    },
    dispose(): void {
      parent.remove(root);
      ringGeo.dispose();
      discGeo.dispose();
      eyeGeo.dispose();
      pupilGeo.dispose();
      haloGeo.dispose();
      pupilMat.dispose();
      for (const d of dens) {
        d.ringMat.dispose();
        d.discMat.dispose();
        d.eyeMat.dispose();
        d.haloMat.dispose();
      }
    },
  };
}
