import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { summarizeFrames } from '../../game/deviceProbe';
import { OutputShaderMaterial, installDirectOutput } from '../directOutput';
import { createSunShadows } from '../shadows';

describe('máy cảm ứng vẽ thẳng ra màn hình, mức Thấp nhẹ thật (50)', () => {
  it('mức Thấp không có bóng: không đèn nào đổ bóng, không vẽ lại bản đồ bóng; bật lại thì vẽ ngay', () => {
    const scene = new THREE.Scene();
    const shadows = createSunShadows(scene, 0xffffff, 1);
    shadows.setArena(new THREE.Vector3(36, 58, 38), { left: -84, right: 84, top: 84, bottom: -84, far: 180 }, 24);
    const lights = scene.children.filter((c): c is THREE.DirectionalLight => c instanceof THREE.DirectionalLight);
    shadows.setSizes(null);
    for (const l of lights) l.shadow.needsUpdate = false;
    shadows.update(scene, new THREE.Vector3(), true);
    expect(lights.map((l) => [l.castShadow, l.shadow.needsUpdate])).toEqual([[false, false], [false, false]]);
    shadows.setSizes({ still: 1024, live: 512 });
    shadows.update(scene, new THREE.Vector3(), true);
    expect(lights.every((l) => l.castShadow)).toBe(true);
    expect(lights[0]!.shadow.needsUpdate).toBe(true);
  });

  it('chỉnh màu nằm trong từng vật liệu, kể cả hiệu ứng tự viết', () => {
    const renderer = { toneMapping: THREE.NoToneMapping } as THREE.WebGLRenderer;
    installDirectOutput(renderer);
    installDirectOutput(renderer);
    expect(renderer.toneMapping).toBe(THREE.CustomToneMapping);
    expect(THREE.ShaderChunk.tonemapping_pars_fragment.match(/vec3 CustomToneMapping/g)).toHaveLength(1);
    const m = new OutputShaderMaterial({ fragmentShader: 'void main() { if (true) { gl_FragColor = vec4(1.0); } }' });
    expect(m.fragmentShader).toMatch(/\} \n#ifdef TONE_MAPPING[\s\S]*linearToOutputTexel\( gl_FragColor \);\n\}$/);
  });

  it('đo máy: FPS, khung chậm, thời gian xử lý', () => {
    const r = summarizeFrames([...Array<number>(90).fill(20), ...Array<number>(10).fill(50)], [4, 6]);
    expect(r.fps).toBeCloseTo(1000 / 23);
    expect([r.p95, r.work]).toEqual([50, 5]);
  });
});
