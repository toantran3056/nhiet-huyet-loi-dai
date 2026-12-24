import * as THREE from 'three';
import type { SimMatchMode } from '../sim/types';
import {
  BlendFunction,
  BloomEffect,
  BrightnessContrastEffect,
  Effect,
  EffectComposer,
  EffectPass,
  HueSaturationEffect,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
import { getMemoryLimits, getMemoryTier } from './deviceTier';
import { installDirectOutput } from './directOutput';
import { updateSceneMatrices } from './matrixUpdate';
import { PALETTE } from './palette';
import { createSunShadows } from './shadows';

export type RenderQuality = 'high' | 'medium' | 'low';

/**
 * Pixels drawn per CSS pixel. Fine screens get up to 2 as long as the whole picture stays within a pixel budget (a 2560 x 1600
 * tablet: all of it on `high`, about 1600 x 1000 on `medium`); never below 1.5 / 1.25.
 */
export function getQualityPixelRatio(quality: RenderQuality, devicePixelRatio: number, cssPixels = Infinity): number {
  const dpr = Math.max(1, devicePixelRatio || 1);
  const within = (least: number, budget: number): number => Math.min(dpr, Math.max(least, Math.min(2, Math.sqrt(budget / cssPixels))));
  if (quality === 'high') return within(1.5, 4.2e6);
  if (quality === 'medium') return within(1.25, getMemoryTier() === 'full' ? 2.63e6 : 1.64e6);
  // Phones pack ~3 pixels per CSS pixel: below 1 the picture is mush, and 1 is already cheap there.
  return getMemoryTier() === 'full' ? 0.75 : 1;
}

export interface LightingAndPostHandle {
  sunDirection: THREE.Vector3;
  setQuality(quality: RenderQuality): void;
  setArenaMode(mode: SimMatchMode): void;
  getQuality(): RenderQuality;
  getShadowMapSize(): number;
  /** `focus`: what the camera follows; the shadows of moving things are drawn around it. */
  render(deltaSeconds?: number, focus?: THREE.Vector3): void;
  setSize(width: number, height: number): void;
  dispose(): void;
}

class WarmColorGradeEffect extends Effect {
  constructor() {
    super(
      'WarmColorGradeEffect',
      /* glsl */ `
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  // Clean warm sunlit tint without washing out dark shadows
  vec3 c = max(inputColor.rgb, vec3(0.0));
  vec3 warmTint = vec3(1.022, 1.004, 0.972);
  outputColor = vec4(c * warmTint, inputColor.a);
}`,
      {
        blendFunction: BlendFunction.SRC,
      }
    );
  }
}

/** Bloom worked out at half size: a glow has no detail to lose, and the first (largest) steps are the expensive ones. */
class HalfSizeBloomEffect extends BloomEffect {
  override setSize(width: number, height: number): void {
    super.setSize(Math.max(1, Math.round(width / 2)), Math.max(1, Math.round(height / 2)));
  }
}

/**
 * Winter daylight (hemisphere + sun with `shadows.ts` + cool fill), far fog, and the picture chain:
 * the scene goes into one multisampled HDR buffer, then a single pass adds bloom, grading, tone mapping and vignette.
 * Touch devices skip that chain and draw straight to the screen (`directOutput.ts`). `low` has no shadows anywhere.
 */
export function setupLightingAndPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  initialQuality: RenderQuality = 'high'
): LightingAndPostHandle {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;

  // Enable layer 0 (solid shaded geometry) + layer 2 (outlines, flames, sparks, snow, sky)
  camera.layers.enable(0);
  camera.layers.enable(2);

  // Far horizon mist: courtyard, walls, and Main Hall remain crisp & fog-free
  scene.fog = new THREE.Fog(PALETTE.fog, 75, 165);

  const hemiLight = new THREE.HemisphereLight(0xd9ecff, 0x8e847b, 0.82);
  scene.add(hemiLight);

  let currentQuality: RenderQuality = initialQuality;
  const direct = getMemoryTier() !== 'full';
  const applyShadows = (q: RenderQuality): void => {
    const cap = getMemoryLimits().shadow;
    renderer.shadowMap.enabled = q !== 'low';
    shadows.setSizes(q === 'low' ? null : { still: Math.min(cap, 4096), live: Math.min(cap / 2, q === 'high' ? 2048 : 1024) });
  };

  const sunPos = new THREE.Vector3(16, 26, 18);
  const shadows = createSunShadows(scene, 0xfff1d6, 1.72);
  applyShadows(initialQuality);
  shadows.setArena(sunPos, { left: -26, right: 26, top: 30, bottom: -26, far: 76 }, 20);

  // Soft cool-blue fill light from opposite direction for sculptural readability
  const fillLight = new THREE.DirectionalLight(0xc4deff, 0.28);
  fillLight.position.set(-14, 14, -16);
  scene.add(fillLight);

  const samplesFor = (q: RenderQuality): number => (q === 'low' ? 0 : 4);
  const createChain = () => {
    const composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: samplesFor(initialQuality),
    });
    // Half the memory traffic of half floats and the same picture (there is no use for the alpha channel).
    if (renderer.getContext().getExtension('EXT_color_buffer_float')) {
      for (const b of [composer.inputBuffer, composer.outputBuffer]) {
        b.texture.format = THREE.RGBFormat;
        b.texture.type = THREE.UnsignedInt101111Type;
      }
    }
    for (const b of [composer.inputBuffer, composer.outputBuffer]) b.resolveDepthBuffer = false;

    const renderPass = new RenderPass(scene, camera);

    const createGradePass = (withBloom: boolean): EffectPass => {
      const bloomEffect = new HalfSizeBloomEffect({
        mipmapBlur: true,
        luminanceThreshold: 1.40,
        luminanceSmoothing: 0.14,
        intensity: 0.56,
        radius: 0.46,
        levels: 3,
      });

      const warmGradeEffect = new WarmColorGradeEffect();
      const toneMappingEffect = new ToneMappingEffect({
        mode: ToneMappingMode.NEUTRAL,
      });
      const brightnessContrastEffect = new BrightnessContrastEffect({
        brightness: 0.0,
        contrast: 0.07,
      });
      const hueSaturationEffect = new HueSaturationEffect({
        saturation: 0.15,
      });
      const vignetteEffect = new VignetteEffect({
        offset: 0.46,
        darkness: 0.16,
      });

      if (!withBloom) {
        bloomEffect.dispose();
        return new EffectPass(
          camera,
          warmGradeEffect,
          toneMappingEffect,
          brightnessContrastEffect,
          hueSaturationEffect,
          vignetteEffect
        );
      }

      return new EffectPass(
        camera,
        bloomEffect,
        warmGradeEffect,
        toneMappingEffect,
        brightnessContrastEffect,
        hueSaturationEffect,
        vignetteEffect
      );
    };

    let gradePass = createGradePass(initialQuality !== 'low');

    composer.addPass(renderPass);
    composer.addPass(gradePass);

    const syncScreenPass = (): void => {
      const enabled = composer.passes.filter((p) => p.enabled);
      const last = enabled[enabled.length - 1];
      for (const p of composer.passes) p.renderToScreen = p === last;
    };
    syncScreenPass();

    const initialSize = renderer.getSize(new THREE.Vector2());
    composer.setSize(initialSize.x, initialSize.y);

    return {
      setQuality(quality: RenderQuality): void {
        composer.multisampling = samplesFor(quality);
        composer.removePass(gradePass);
        gradePass.dispose();
        gradePass = createGradePass(quality !== 'low');
        composer.addPass(gradePass);
        syncScreenPass();

        const curSize = renderer.getSize(new THREE.Vector2());
        composer.setSize(curSize.x, curSize.y);
      },
      setSize: (width: number, height: number): void => composer.setSize(width, height),
      render: (deltaSeconds?: number): void => composer.render(deltaSeconds),
      dispose(): void {
        composer.dispose();
        renderPass.dispose();
        gradePass.dispose();
      },
    };
  };

  const chain = direct ? null : createChain();
  if (direct) installDirectOutput(renderer);
  let shadowFrame = 0;
  let currentArenaMode: SimMatchMode = 'loiDai';

  return {
    sunDirection: sunPos.clone().normalize(),
    setQuality(quality: RenderQuality): void {
      if (quality === currentQuality) return;
      currentQuality = quality;
      applyShadows(quality);
      chain?.setQuality(quality);
    },
    getQuality(): RenderQuality {
      return currentQuality;
    },
    setArenaMode(mode: SimMatchMode): void {
      currentArenaMode = mode;
      if (mode === 'tamLo') {
        shadows.setArena(new THREE.Vector3(36, 58, 38), { left: -84, right: 84, top: 84, bottom: -84, far: 180 }, 24);
        // Bright sky-horizon fog & clear color for scenic outer meadow (near=145 keeps play area crystal clear).
        scene.background = new THREE.Color(0xdcf0ff);
        if (scene.fog instanceof THREE.Fog) {
          scene.fog.color.setHex(0xdcf0ff);
          scene.fog.near = 145;
          scene.fog.far = 330;
        }
      } else if (mode === 'theLucChien') {
        shadows.setArena(new THREE.Vector3(24, 38, 26), { left: -52, right: 52, top: 34, bottom: -34, far: 120 }, 24);
        scene.background = null;
        if (scene.fog instanceof THREE.Fog) {
          scene.fog.color.setHex(PALETTE.fog);
          scene.fog.near = 105;
          scene.fog.far = 215;
        }
      } else {
        shadows.setArena(sunPos, { left: -26, right: 26, top: 30, bottom: -26, far: 76 }, 20);
        scene.background = null;
        if (scene.fog instanceof THREE.Fog) {
          scene.fog.color.setHex(PALETTE.fog);
          scene.fog.near = 75;
          scene.fog.far = 165;
        }
      }
    },
    getShadowMapSize(): number {
      return shadows.sun.shadow.mapSize.x;
    },
    render(deltaSeconds?: number, focus?: THREE.Vector3): void {
      renderer.info.reset();
      // The live shadows are drawn every 2nd frame on the big maps (every 3rd when slow): one frame of lag cannot be seen.
      shadowFrame += 1;
      const slow = deltaSeconds !== undefined && deltaSeconds > 1 / 24;
      const big = currentArenaMode === 'theLucChien' || currentArenaMode === 'tamLo';
      shadows.update(scene, focus, shadowFrame % (big && slow ? 3 : 2) === 0);
      updateSceneMatrices(scene);
      scene.matrixWorldAutoUpdate = false;
      try {
        if (chain) chain.render(deltaSeconds);
        else renderer.render(scene, camera);
      } finally {
        scene.matrixWorldAutoUpdate = true;
      }
    },
    setSize(width: number, height: number): void {
      chain?.setSize(width, height);
    },
    dispose(): void {
      chain?.dispose();
    },
  };
}
