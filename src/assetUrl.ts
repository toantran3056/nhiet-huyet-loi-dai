/**
 * Resolve a root-relative public asset path ("/models/x.glb") against Vite's `base`
 * so the game also works when hosted under a subpath (e.g. GitHub Pages).
 */
export function assetUrl(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path;
  const base = (import.meta.env?.BASE_URL as string | undefined) ?? '/';
  if (base === '/' || base === '') return path;
  const prefix = base.replace(/\/+$/, '');
  return path.startsWith(prefix + '/') ? path : prefix + path;
}
