import { describe, expect, it } from 'vitest';
import { claimAssetPath, type ClaimedAssets } from '../asset-names';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('claimAssetPath (#418)', () => {
  it('claims a free path as-is', () => {
    const claimed: ClaimedAssets = new Map();
    expect(claimAssetPath('_assets/extra.css', bytes('a'), 'css/extra.css', claimed)).toEqual({
      path: '_assets/extra.css',
      duplicate: false,
    });
  });

  it('reports identical bytes at a taken path as a duplicate', () => {
    const claimed: ClaimedAssets = new Map();
    claimAssetPath('_assets/extra.css', bytes('a'), 'css/extra.css', claimed);
    expect(claimAssetPath('_assets/extra.css', bytes('a'), 'css/extra.css', claimed)).toEqual({
      path: '_assets/extra.css',
      duplicate: true,
    });
  });

  it('suffixes different bytes deterministically and names the first claimant', () => {
    const claimed: ClaimedAssets = new Map();
    claimAssetPath('_assets/extra.css', bytes('a'), 'css/extra.css', claimed);
    expect(claimAssetPath('_assets/extra.css', bytes('b'), 'other/extra.css', claimed)).toEqual({
      path: '_assets/extra-1.css',
      duplicate: false,
      collidedWith: 'css/extra.css',
    });
    expect(claimAssetPath('_assets/extra.css', bytes('c'), 'third/extra.css', claimed)).toEqual({
      path: '_assets/extra-2.css',
      duplicate: false,
      collidedWith: 'css/extra.css',
    });
    // The renamed file listed again is still a duplicate, not a third copy.
    expect(claimAssetPath('_assets/extra.css', bytes('b'), 'other/extra.css', claimed)).toEqual({
      path: '_assets/extra-1.css',
      duplicate: true,
    });
  });

  it('skips a suffixed name a user file already took', () => {
    const claimed: ClaimedAssets = new Map();
    claimAssetPath('_assets/extra-1.css', bytes('x'), 'extra-1.css', claimed);
    claimAssetPath('_assets/extra.css', bytes('a'), 'css/extra.css', claimed);
    expect(claimAssetPath('_assets/extra.css', bytes('b'), 'other/extra.css', claimed).path).toBe(
      '_assets/extra-2.css'
    );
  });

  it('suffixes a name with no extension', () => {
    const claimed: ClaimedAssets = new Map();
    claimAssetPath('_assets/LICENSE', bytes('a'), 'a/LICENSE', claimed);
    expect(claimAssetPath('_assets/LICENSE', bytes('b'), 'b/LICENSE', claimed).path).toBe(
      '_assets/LICENSE-1'
    );
  });
});
