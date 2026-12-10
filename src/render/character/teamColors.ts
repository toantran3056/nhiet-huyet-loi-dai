import type * as THREE from 'three';
import type { CharacterVariant } from './textures';

/** Fixed team palettes (sRGB hue in degrees): Blue = teal/azure (Cung thủ's outfit), Red = crimson. */
export const TEAM_HUE: Readonly<Record<CharacterVariant, number>> = { azure: 190, crimson: 355 };

/** A source hue band of a character's atlas that is the "outfit" colour (circular hue distance). */
interface Band {
  readonly center: number;
  readonly half: number;
  readonly sMin: number;
  readonly vMin: number;
}

interface RecolorSpec {
  readonly bands: readonly Band[];
  /** Silver/grey cloth (low saturation, bright) gets a light team tint. */
  readonly neutral?: { readonly sMax: number; readonly vMin: number; readonly tint: number };
  /** Variants whose original colours already are the palette (no shader). */
  readonly keep?: CharacterVariant;
}

const RED: Band = { center: 350, half: 24, sMin: 0.5, vMin: 0.1 };

const SPECS: Readonly<Record<string, RecolorSpec>> = {
  // indigo / violet armour & cloth; gold, red ribbons, skin, hair untouched
  thietThuong: { bands: [{ center: 262, half: 64, sMin: 0.2, vMin: 0.1 }] },
  // black-and-red robe with orange skirt (lavender hair/sash stay)
  kiemKhach: {
    bands: [RED, { center: 20, half: 10, sMin: 0.66, vMin: 0.45 }],
  },
  // teal outfit is the blue palette already
  cungThu: { bands: [{ center: 195, half: 58, sMin: 0.2, vMin: 0.08 }], keep: 'azure' },
  // bow (held weapon): same teal band as the outfit
  cungThuBow: { bands: [{ center: 195, half: 58, sMin: 0.2, vMin: 0.08 }], keep: 'azure' },
  // silver-grey and red
  ninja: { bands: [RED], neutral: { sMax: 0.16, vMin: 0.34, tint: 0.42 } },
  // orange robe and dark red trousers
  quyenSu: { bands: [RED, { center: 22, half: 9, sMin: 0.68, vMin: 0.4 }] },
  // blue robe & trousers; warm gold armor, skin, hair untouched
  daoKhach: { bands: [{ center: 228, half: 38, sMin: 0.22, vMin: 0.12 }], keep: 'azure' },
  daiPhu: { bands: [{ center: 220, half: 40, sMin: 0.22, vMin: 0.12 }], keep: 'azure' },
  daiPhuFan: { bands: [{ center: 210, half: 45, sMin: 0.18, vMin: 0.08 }], keep: 'azure' },
  // crimson / magenta robe (hue ~290-360); gold trim, skin, hair untouched
  bachPhong: { bands: [{ center: 330, half: 40, sMin: 0.3, vMin: 0.1 }] },
  bossTo: { bands: [{ center: 353, half: 18, sMin: 0.52, vMin: 0.10 }], keep: 'crimson' },
  bossToWeapon: { bands: [{ center: 355, half: 20, sMin: 0.55, vMin: 0.15 }], keep: 'crimson' },
  bossNho: { bands: [{ center: 353, half: 16, sMin: 0.58, vMin: 0.12 }], keep: 'crimson' },
};

const f = (n: number): string => n.toFixed(4);

function buildSnippet(spec: RecolorSpec, targetHue: number): string {
  const bandCode = spec.bands
    .map(
      (b) => `
  {
    float dh = abs(hueDeg - ${f(b.center)});
    dh = min(dh, 360.0 - dh);
    float m = (1.0 - smoothstep(${f(b.half)}, ${f(b.half + 14)}, dh))
      * smoothstep(${f(b.sMin - 0.07)}, ${f(b.sMin + 0.04)}, sat)
      * smoothstep(${f(b.vMin * 0.6)}, ${f(b.vMin)}, cMax);
    mask = max(mask, m);
  }`
    )
    .join('');
  const neutralCode = spec.neutral
    ? `
  float nm = (1.0 - smoothstep(${f(spec.neutral.sMax)}, ${f(spec.neutral.sMax + 0.06)}, sat))
    * smoothstep(${f(spec.neutral.vMin)}, ${f(spec.neutral.vMin + 0.1)}, cMax);
  if (nm > 0.001) {
    vec3 tc = hkHsv(vec3(${f(targetHue / 360)}, ${f(spec.neutral.tint)}, cMax * 0.84));
    diffuseColor.rgb = mix(diffuseColor.rgb, pow(tc, vec3(2.2)), nm);
  }`
    : '';
  return /* glsl */ `
#include <map_fragment>
{
  vec3 srgb = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(1.0 / 2.2));
  float cMax = max(srgb.r, max(srgb.g, srgb.b));
  float cMin = min(srgb.r, min(srgb.g, srgb.b));
  float cDelta = cMax - cMin;
  float hue = 0.0;
  if (cDelta > 1e-4) {
    if (cMax == srgb.r) hue = mod((srgb.g - srgb.b) / cDelta, 6.0);
    else if (cMax == srgb.g) hue = (srgb.b - srgb.r) / cDelta + 2.0;
    else hue = (srgb.r - srgb.g) / cDelta + 4.0;
    hue /= 6.0;
    if (hue < 0.0) hue += 1.0;
  }
  float hueDeg = hue * 360.0;
  float sat = cMax > 1e-4 ? cDelta / cMax : 0.0;
  float mask = 0.0;${bandCode}
  if (mask > 0.001) {
    float tS = clamp(sat * 1.45, 0.58, 0.88);
    vec3 tc = hkHsv(vec3(${f(targetHue / 360)}, tS, cMax * 0.98));
    diffuseColor.rgb = mix(diffuseColor.rgb, pow(tc, vec3(2.2)), mask);
  }${neutralCode}
}`;
}

const HSV_FN = /* glsl */ `
vec3 hkHsv(vec3 c) {
  vec3 p = clamp(abs(fract(c.x + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
  return c.z * mix(vec3(1.0), p, c.y);
}
`;

/**
 * Recolours the outfit hues of a character body to the fixed team palette (Blue teal/azure, Red crimson) by hue
 * mask in the fragment shader, keeping skin, hair and gold trim. Returns false when the variant needs no shader.
 */
export function applyTeamColor(mat: THREE.MeshStandardMaterial, characterId: string, variant: CharacterVariant): boolean {
  const spec = SPECS[characterId];
  if (!spec || spec.keep === variant) return false;
  const snippet = buildSnippet(spec, TEAM_HUE[variant]);
  mat.customProgramCacheKey = () => `hkgh-team-${characterId}-${variant}-v1`;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${HSV_FN}`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', snippet);
  };
  mat.needsUpdate = true;
  return true;
}
