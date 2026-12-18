/**
 * Served-asset name claiming, shared by the JSDoc and TypeDoc bridges (#418).
 *
 * With `hashCustomAssets: false` a custom file is served as `_assets/<base><ext>`,
 * so two different files that share a basename (`css/extra.css`,
 * `other/extra.css`) map to the same served path. Instead of dropping the second
 * one, {@link claimAssetPath} gives it the first free `<base>-<n><ext>` name, in
 * option order, so the output is deterministic. The same file listed twice is
 * still emitted once.
 */

/** A served path that's taken, with the bytes written there and where they came from. */
export interface ClaimedAsset {
  bytes: Uint8Array;
  source: string;
}

/** Served paths claimed so far in one build, keyed by served path. */
export type ClaimedAssets = Map<string, ClaimedAsset>;

export interface AssetClaim {
  /** The served path to write (and link) this file at. */
  path: string;
  /** `true` when identical bytes are already claimed at `path`: write nothing. */
  duplicate: boolean;
  /**
   * Set when `servedPath` was taken by a different file, so `path` is a
   * renamed one: the source of the file that holds `servedPath`.
   */
  collidedWith?: string;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** `_assets/extra.css` + 1 → `_assets/extra-1.css` (suffix before the last extension). */
function withSuffix(servedPath: string, n: number): string {
  const slash = servedPath.lastIndexOf('/');
  const dot = servedPath.lastIndexOf('.');
  if (dot <= slash + 1) return `${servedPath}-${n}`;
  return `${servedPath.slice(0, dot)}-${n}${servedPath.slice(dot)}`;
}

/**
 * Claim `servedPath` for `bytes` (read from `source`) in `claimed`. Returns the
 * path to use: `servedPath` itself when it's free, the same path flagged
 * `duplicate` when identical bytes already sit there, or else the first
 * `<base>-<n><ext>` that is free (or already holds these bytes), with
 * `collidedWith` naming the file that owns `servedPath` so the caller can warn.
 */
export function claimAssetPath(
  servedPath: string,
  bytes: Uint8Array,
  source: string,
  claimed: ClaimedAssets
): AssetClaim {
  const owner = claimed.get(servedPath);
  if (!owner) {
    claimed.set(servedPath, { bytes, source });
    return { path: servedPath, duplicate: false };
  }
  if (sameBytes(owner.bytes, bytes)) return { path: servedPath, duplicate: true };
  for (let n = 1; ; n++) {
    const candidate = withSuffix(servedPath, n);
    const taken = claimed.get(candidate);
    if (!taken) {
      claimed.set(candidate, { bytes, source });
      return { path: candidate, duplicate: false, collidedWith: owner.source };
    }
    if (sameBytes(taken.bytes, bytes)) return { path: candidate, duplicate: true };
  }
}
