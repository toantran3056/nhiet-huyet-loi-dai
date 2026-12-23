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
  NormalPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  SSAOEffect,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
import { getMemoryLimits, getMemoryTier } from './deviceTier';
import { updateSceneMatrices } from './matrixUpdate';
import { PALETTE } from './palette';

export type RenderQuality = 'high' | 'medium' | 'low';

/** Max device-pixel-ratio / render scale per quality preset (`high` keeps the original cap of 2). */
export function getQualityPixelRatio(quality: RenderQuality, devicePixelRatio: number): number {
  const dpr = Math.max(1, devicePixelRatio || 1);
  // 09z perf: hi-DPI caps lowered (2 -> 1.5, 1.5 -> 1.25); beyond that the extra pixels are not visible on a moving fight.
  if (quality === 'high') return Math.min(dpr, 1.5);
  if (quality === 'medium') return Math.min(dpr, 1.25);
  // Phones pack ~3 pixels per CSS pixel: below 1 the picture is mush, and 1 is already cheap there.
  return getMemoryTier() === 'full' ? 0.75 : 1;
}

class SolidNormalPass extends NormalPass {
  private readonly targetCamera: THREE.Camera;

  constructor(scene: THREE.Scene, camera: THREE.Camera) {
    // Half-res normals: SSAO is a soft low-frequency term and depth-aware upsampling keeps edges clean.
    super(scene, camera, { resolutionScale: 0.5 });
    this.targetCamera = camera;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    inputBuffer: THREE.WebGLRenderTarget | null,
    outputBuffer: THREE.WebGLRenderTarget | null,
    deltaTime?: number,
    stencilTest?: boolean
  ): void {
    // Only capture layer 0 (solid geometry) for crisp SSAO normals
    this.targetCamera.layers.disable(2);
    try {
      super.render(renderer, inputBuffer, outputBuffer, deltaTime, stencilTest);
    } finally {
      this.targetCamera.layers.enable(2);
    }
  }
}

export interface LightingAndPostHandle {
  sunDirection: THREE.Vector3;
  setQuality(quality: RenderQuality): void;
  setArenaMode(mode: SimMatchMode): void;
  getQuality(): RenderQuality;
  getShadowMapSize(): number;
  isSsaoEnabled(): boolean;
  render(deltaSeconds?: number): void;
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

/**
 * Sets up crisp winter daytime lighting (Hemisphere + 3072/1536 PCFSoft Directional shadow + cool fill),
 * far atmospheric fog (>= 70m), and `postprocessing` pipeline:
 * NormalPass + half-res SSAO (toggleable via quality), selective HDR Bloom, Neutral tone mapping,
 * contrast/saturation, subtle vignette, and SMAA High.
 */
export function setupLightingAndPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  initialQuality: RenderQuality = 'high'
): LightingAndPostHandle {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = initialQuality !== 'low';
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
  const shadowSizeFor = (q: RenderQuality): number =>
    Math.min(getMemoryLimits().shadow, q === 'high' ? 3072 : q === 'medium' ? 1536 : 1024);
  const initialShadowSize = shadowSizeFor(initialQuality);

  const sunPos = new THREE.Vector3(16, 26, 18);
  const sunLight = new THREE.DirectionalLight(0xfff1d6, 1.72);
  sunLight.position.copy(sunPos);
  sunLight.castShadow = initialQuality !== 'low';
  sunLight.shadow.mapSize.set(initialShadowSize, initialShadowSize);
  // Tightly constrain shadow frustum to courtyard, gate & Main Hall
  sunLight.shadow.camera.left = -26;
  sunLight.shadow.camera.right = 26;
  sunLight.shadow.camera.top = 30;
  sunLight.shadow.camera.bottom = -26;
  sunLight.shadow.camera.near = 6;
  sunLight.shadow.camera.far = 76;
  sunLight.shadow.bias = -0.00025;
  sunLight.shadow.normalBias = 0.020;
  sunLight.shadow.radius = 1.35;
  scene.add(sunLight);

  // Soft cool-blue fill light from opposite direction for sculptural readability
  const fillLight = new THREE.DirectionalLight(0xc4deff, 0.28);
  fillLight.position.set(-14, 14, -16);
  scene.add(fillLight);

  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
  });

  const renderPass = new RenderPass(scene, camera);

  // Full-resolution NormalPass restricted to layer 0 (excludes outlines, flames, sparks, snow, sky)
  const normalPass = new SolidNormalPass(scene, camera);
  normalPass.enabled = initialQuality === 'high';

  const createGradePass = (withSsao: boolean, withBloom: boolean): EffectPass => {
    const bloomEffect = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: 1.40,
      luminanceSmoothing: 0.14,
      intensity: 0.56,
      radius: 0.46,
      levels: 4,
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

    if (withSsao) {
      const ssaoEffect = new SSAOEffect(camera, normalPass.texture, {
        blendFunction: BlendFunction.MULTIPLY,
        samples: 11,
        rings: 7,
        radius: 0.042,
        minRadiusScale: 0.25,
        intensity: 0.58,
        bias: 0.032,
        fade: 0.02,
        luminanceInfluence: 0.45,
        worldDistanceThreshold: 72,
        worldDistanceFalloff: 20,
        worldProximityThreshold: 0.45,
        worldProximityFalloff: 0.25,
        depthAwareUpsampling: true,
        resolutionScale: 0.5,
        color: new THREE.Color(0x4b5568),
      });
      return new EffectPass(
        camera,
        ssaoEffect,
        bloomEffect,
        warmGradeEffect,
        toneMappingEffect,
        brightnessContrastEffect,
        hueSaturationEffect,
        vignetteEffect
      );
    }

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

  let shadowFrame = 0;
  let currentArenaMode: SimMatchMode = 'loiDai';
  let gradePass = createGradePass(initialQuality === 'high', initialQuality !== 'low');

  const smaaEffect = new SMAAEffect({
    preset: SMAAPreset.HIGH,
  });
  const smaaPass = new EffectPass(camera, smaaEffect);
  smaaPass.enabled = initialQuality !== 'low';

  composer.addPass(renderPass);
  composer.addPass(normalPass);
  composer.addPass(gradePass);
  composer.addPass(smaaPass);

  // The composer flags only the LAST pass for screen output, even when that pass is disabled (SMAA is off on
  // `low`), which rendered a black frame. Always hand screen output to the last ENABLED pass.
  const syncScreenPass = (): void => {
    const enabled = composer.passes.filter((p) => p.enabled);
    const last = enabled[enabled.length - 1];
    for (const p of composer.passes) p.renderToScreen = p === last;
  };
  syncScreenPass();

  const initialSize = renderer.getSize(new THREE.Vector2());
  composer.setSize(initialSize.x, initialSize.y);

  return {
    sunDirection: sunPos.clone().normalize(),
    setQuality(quality: RenderQuality): void {
      if (quality === currentQuality) return;
      currentQuality = quality;
      const isHigh = quality === 'high';
      const targetShadowSize = shadowSizeFor(quality);
      const shadowsOn = quality !== 'low';

      if (sunLight.shadow.mapSize.x !== targetShadowSize) {
        sunLight.shadow.mapSize.set(targetShadowSize, targetShadowSize);
        if (sunLight.shadow.map) {
          sunLight.shadow.map.dispose();
          sunLight.shadow.map = null;
        }
        sunLight.shadow.needsUpdate = true;
      }

      if (renderer.shadowMap.enabled !== shadowsOn) {
        renderer.shadowMap.enabled = shadowsOn;
        sunLight.castShadow = shadowsOn;
        // Shadow sampling is baked into material programs: recompile everything once.
        scene.traverse((obj) => {
          const mat = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          if (!mat) return;
          if (Array.isArray(mat)) for (const m of mat) m.needsUpdate = true;
          else mat.needsUpdate = true;
        });
      }

      normalPass.enabled = isHigh;
      smaaPass.enabled = shadowsOn;
      composer.removePass(gradePass);
      gradePass.dispose();
      gradePass = createGradePass(isHigh, shadowsOn);
      composer.addPass(gradePass, 2);
      syncScreenPass();

      const curSize = renderer.getSize(new THREE.Vector2());
      composer.setSize(curSize.x, curSize.y);
    },
    getQuality(): RenderQuality {
      return currentQuality;
    },
    setArenaMode(mode: SimMatchMode): void {
      currentArenaMode = mode;
      if (mode === 'tamLo') {
        sunLight.position.set(36, 58, 38);
        sunLight.shadow.camera.left = -84;
        sunLight.shadow.camera.right = 84;
        sunLight.shadow.camera.top = 84;
        sunLight.shadow.camera.bottom = -84;
        sunLight.shadow.camera.far = 180;
        // Bright sky-horizon fog & clear color for scenic outer meadow (near=145 keeps play area crystal clear).
        scene.background = new THREE.Color(0xdcf0ff);
        if (scene.fog instanceof THREE.Fog) {
          scene.fog.color.setHex(0xdcf0ff);
          scene.fog.near = 145;
          scene.fog.far = 330;
        }
      } else if (mode === 'theLucChien') {
        sunLight.position.set(24, 38, 26);
        sunLight.shadow.camera.left = -52;
        sunLight.shadow.camera.right = 52;
        sunLight.shadow.camera.top = 34;
        sunLight.shadow.camera.bottom = -34;
        sunLight.shadow.camera.far = 120;
        scene.background = null;
        if (scene.fog instanceof THREE.Fog) {
          scene.fog.color.setHex(PALETTE.fog);
          scene.fog.near = 105;
          scene.fog.far = 215;
        }
      } else {
        sunLight.position.copy(sunPos);
        sunLight.shadow.camera.left = -26;
        sunLight.shadow.camera.right = 26;
        sunLight.shadow.camera.top = 30;
        sunLight.shadow.camera.bottom = -26;
        sunLight.shadow.camera.far = 76;
        scene.background = null;
        if (scene.fog instanceof THREE.Fog) {
          scene.fog.color.setHex(PALETTE.fog);
          scene.fog.near = 75;
          scene.fog.far = 165;
        }
      }
      sunLight.shadow.camera.updateProjectionMatrix();
      sunLight.shadow.needsUpdate = true;
    },
    getShadowMapSize(): number {
      return sunLight.shadow.mapSize.x;
    },
    isSsaoEnabled(): boolean {
      return normalPass.enabled;
    },
    render(deltaSeconds?: number): void {
      renderer.info.reset();
      // 09t: the sun shadow map (arena + 10 fighters) is re-rendered every 2nd frame while fps is healthy; a one-frame shadow lag is
      // invisible at 60 Hz but halves the shadow-pass cost. Slow frames (<24 fps) refresh every frame so shadows never go visibly stale.
      shadowFrame += 1;
      sunLight.shadow.autoUpdate = false;
      if (currentArenaMode === 'theLucChien' || currentArenaMode === 'tamLo') {
        // In 36-fighter TLC, refresh shadow map every 2nd frame (or 3rd when slow) to avoid slow-frame cascade.
        const cadence = deltaSeconds !== undefined && deltaSeconds > 1 / 24 ? 3 : 2;
        if (shadowFrame % cadence === 0 || !sunLight.shadow.map) {
          sunLight.shadow.needsUpdate = true;
        }
      } else {
        const slow = deltaSeconds !== undefined && deltaSeconds > 1 / 24;
        if (slow || (shadowFrame & 1) === 0 || !sunLight.shadow.map) sunLight.shadow.needsUpdate = true;
      }
      // Once for all passes: the color and the normal pass would each recompute every matrix of the scene.
      updateSceneMatrices(scene);
      scene.matrixWorldAutoUpdate = false;
      try {
        composer.render(deltaSeconds);
      } finally {
        scene.matrixWorldAutoUpdate = true;
      }
    },
    setSize(width: number, height: number): void {
      composer.setSize(width, height);
    },
    dispose(): void {
      composer.dispose();
      renderPass.dispose();
      normalPass.dispose();
      gradePass.dispose();
      smaaPass.dispose();
    },
  };
}
