import * as THREE from 'three';

/**
 * Touch devices draw the scene straight to the screen: no intermediate picture, no pass over it. Their graphics chips work
 * tile by tile and smooth edges for free there, while every extra full-size buffer has to travel through slow shared memory.
 * The colour grading of `post.ts` is therefore part of every material (three.js calls it as its tone mapping).
 */
const GRADE = /* glsl */ `vec3 CustomToneMapping( vec3 color ) {
  vec3 c = NeutralToneMapping( max( color, vec3( 0.0 ) ) * vec3( 1.022, 1.004, 0.972 ) );
  // Contrast 0.07 on display values (square root is close enough to the sRGB curve), then saturation 0.15.
  c = max( ( sqrt( max( c, vec3( 0.0 ) ) ) - 0.5 ) / 0.93 + 0.5, vec3( 0.0 ) );
  c *= c;
  return clamp( mix( vec3( ( c.r + c.g + c.b ) / 3.0 ), c, 1.175 ), 0.0, 1.0 );
}`;
const STOCK = 'vec3 CustomToneMapping( vec3 color ) { return color; }';

let installed = false;
export function installDirectOutput(renderer: THREE.WebGLRenderer): void {
  if (!installed) {
    const chunk = THREE.ShaderChunk as Record<string, string>;
    if (!chunk.tonemapping_pars_fragment!.includes(STOCK)) throw new Error('three.js tone mapping shader changed');
    chunk.tonemapping_pars_fragment = chunk.tonemapping_pars_fragment!.replace(STOCK, GRADE);
    installed = true;
  }
  renderer.toneMapping = THREE.CustomToneMapping;
}

const OUTPUT = /* glsl */ `
#ifdef TONE_MAPPING
  gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif
  gl_FragColor = linearToOutputTexel( gl_FragColor );
`;

/** A hand-written effect shader that also comes out right when drawn straight to the screen (no change inside a buffer). */
export class OutputShaderMaterial extends THREE.ShaderMaterial {
  constructor(parameters: THREE.ShaderMaterialParameters) {
    const src = parameters.fragmentShader ?? '';
    const end = src.lastIndexOf('}'); // `main` is the last function in all of them
    super({ ...parameters, fragmentShader: `${src.slice(0, end)}${OUTPUT}${src.slice(end)}` });
  }
}
