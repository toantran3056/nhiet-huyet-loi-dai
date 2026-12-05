import * as THREE from 'three';

/**
 * Centralized color palette for "Quảng Trường Tuyết Thành" (Snow Citadel Square).
 * Bright, warm, soft Asian chibi-MMO diorama palette.
 */
export const PALETTE = {
  // Architectural & decorative reds
  crimson: 0xc93b33,
  crimsonDeep: 0x992522,
  crimsonSilk: 0xde433a,

  // Glazed roof tiles
  roofTile: 0xb93c33,
  roofTileDark: 0x8f2924,
  roofFascia: 0xd95143,

  // Imperial gold & bronze
  gold: 0xe6b94c,
  goldBright: 0xf7d56e,
  bronze: 0x9b7242,
  bronzeDark: 0x6b4c2c,

  // Warm timber
  wood: 0x855237,
  woodDark: 0x5c3624,
  woodLight: 0xa66e4d,

  // Warm grey stone & courtyard plaster
  stone: 0x99938c,
  stoneLight: 0xb7b1a9,
  stoneDark: 0x6f6a64,
  stoneMedallion: 0x878179,
  plasterWall: 0xede3d5,

  // Soft pale-blue snow
  snow: 0xf4f8ff,
  snowTint: 0xe3eefb,
  snowShadow: 0xd2e3f7,

  // Evergreen pine foliage
  pineDark: 0x245945,
  pineMid: 0x317056,
  pineLight: 0x418666,

  // Daytime sky & horizon mist
  skyZenith: 0x62aee5,
  skyMid: 0xaad6f7,
  skyHorizon: 0xe2f0fc,
  fog: 0xdcebfa,
  sunGlow: 0xfff3d9,

  // Toon rim & soft ink outline
  rimWarm: 0xffe5ba,
  outlineInk: 0x46383e,

  // Emissive lights, lanterns & fire (HDR values > 1.0 for selective bloom)
  lanternGlow: 0xffb347,
  windowPaper: 0xffe7b8,
  fireCore: 0xfff5c0,
  fireMid: 0xff8a24,
  fireTip: 0xe83b1c,

  // Scale marker accents
  jadeMarker: 0x4b9e88,
} as const;

export const PALETTE_HEX = {
  crimson: '#c93b33',
  crimsonDeep: '#992522',
  gold: '#e6b94c',
  goldBright: '#f7d56e',
  roofTile: '#b93c33',
  roofTileDark: '#8f2924',
  wood: '#855237',
  woodDark: '#5c3624',
  woodLight: '#a66e4d',
  stone: '#99938c',
  stoneLight: '#b7b1a9',
  stoneDark: '#6f6a64',
  plasterWall: '#ede3d5',
  snow: '#f3f7fe',
  snowTint: '#e3eefb',
  ivory: '#faf4ea',
} as const;

export function colorFromHex(hex: number): THREE.Color {
  return new THREE.Color(hex);
}
