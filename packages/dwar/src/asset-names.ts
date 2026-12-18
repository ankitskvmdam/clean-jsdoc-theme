/**
 * Served-asset name claiming, shared by the JSDoc and TypeDoc bridges (#418).
 *
 * With `hashCustomAssets: false` a custom file is served as `_assets/<base><ext>`,
 * so two different files that share a basename (`css/extra.css`,
 * `other/extra.css`) map to the same served path. Instead of dropping the second
 * one, {@link claimAssetPath} gives it the first free `<base>-<n><ext>` name, in
 * option order, so the output is deterministic. Names are compared
 * case-insensitively (`Extra.css` and `extra.css` are one file on Windows and
 * macOS). A file whose bytes already sit under that name (the same file listed
 * twice, or an identical copy) is emitted once, as hashed names already are.
 */

/** A served path that's taken: the file written there and where it came from. */
export interface ClaimedAsset {
  /** The served path as written (original case). */
  path: string;
  bytes: Uint8Array;
  source: string;
  /** Set when the file was renamed: the served path it asked for. */
  renamedFrom?: string;
}

/**
 * Served paths claimed so far in one build, keyed by the lower-cased served
 * path: on a case-insensitive file system (Windows, macOS) `Extra.css` and
 * `extra.css` are the same file, so the second write would replace the first.
 */
export type ClaimedAssets = Map<string, ClaimedAsset>;

export interface AssetClaim {
  /** The served path to write (and link) this file at. */
  path: string;
  /** `true` when identical bytes are already claimed at `path`: write nothing. */
  duplicate: boolean;
  /**
   * Set when the asked-for path was taken by a different file, so `path` is a
   * renamed one: the file that holds the asked-for path.
   */
  collision?: { source: string; path: string; renamedFrom?: string };
}

/**
 * The warning for a renamed file (without the bridge's prefix), e.g.
 * `customCssFile 'other/extra.css' would be served as '_assets/extra.css', but
 * that name already holds 'css/extra.css'; writing it as '_assets/extra-1.css'.
 * Rename one of them, or leave hashCustomAssets on.`
 */
export function assetCollisionMessage(
  label: string,
  source: string,
  askedPath: string,
  claim: AssetClaim
): string {
  const c = claim.collision;
  if (!c) return '';
  const holder = c.renamedFrom
    ? `'${c.path}' already holds '${c.source}' (renamed from '${c.renamedFrom}')`
    : c.path === askedPath
      ? `that name already holds '${c.source}'`
      : `'${c.path}' already holds '${c.source}' (names that differ only in case are one file on some systems)`;
  return (
    `${label} '${source}' would be served as '${askedPath}', but ${holder}; ` +
    `writing it as '${claim.path}'. Rename one of them, or leave hashCustomAssets on.`
  );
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
 * Claim `servedPath` for `bytes` (read from `source`) in `claimed`. Paths are
 * compared case-insensitively; the returned path keeps `servedPath`'s case.
 * Returns `servedPath` itself when it's free, the taken path flagged
 * `duplicate` when identical bytes already sit there (the same rule as hashed
 * names, where identical content gets the identical name), or else the first
 * `<base>-<n><ext>` that is free (or already holds these bytes), with
 * `collision` naming the file that holds `servedPath` so the caller can warn.
 */
export function claimAssetPath(
  servedPath: string,
  bytes: Uint8Array,
  source: string,
  claimed: ClaimedAssets
): AssetClaim {
  const owner = claimed.get(servedPath.toLowerCase());
  if (!owner) {
    claimed.set(servedPath.toLowerCase(), { path: servedPath, bytes, source });
    return { path: servedPath, duplicate: false };
  }
  if (sameBytes(owner.bytes, bytes)) return { path: owner.path, duplicate: true };
  const collision = {
    source: owner.source,
    path: owner.path,
    ...(owner.renamedFrom !== undefined ? { renamedFrom: owner.renamedFrom } : {}),
  };
  for (let n = 1; ; n++) {
    const candidate = withSuffix(servedPath, n);
    const taken = claimed.get(candidate.toLowerCase());
    if (!taken) {
      claimed.set(candidate.toLowerCase(), {
        path: candidate,
        bytes,
        source,
        renamedFrom: servedPath,
      });
      return { path: candidate, duplicate: false, collision };
    }
    if (sameBytes(taken.bytes, bytes)) return { path: taken.path, duplicate: true };
  }
}
