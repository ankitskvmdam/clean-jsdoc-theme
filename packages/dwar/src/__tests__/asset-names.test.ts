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

  it('suffixes different bytes deterministically and names the file that holds the path', () => {
    const claimed: ClaimedAssets = new Map();
    claimAssetPath('_assets/extra.css', bytes('a'), 'css/extra.css', claimed);
    expect(claimAssetPath('_assets/extra.css', bytes('b'), 'other/extra.css', claimed)).toEqual({
      path: '_assets/extra-1.css',
      duplicate: false,
      collision: { source: 'css/extra.css', path: '_assets/extra.css' },
    });
    expect(claimAssetPath('_assets/extra.css', bytes('c'), 'third/extra.css', claimed)).toEqual({
      path: '_assets/extra-2.css',
      duplicate: false,
      collision: { source: 'css/extra.css', path: '_assets/extra.css' },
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

  it('says when the path is held by a file that was itself renamed', () => {
    const claimed: ClaimedAssets = new Map();
    claimAssetPath('_assets/extra.css', bytes('a'), 'css/extra.css', claimed);
    claimAssetPath('_assets/extra.css', bytes('b'), 'other/extra.css', claimed); // → extra-1.css
    expect(claimAssetPath('_assets/extra-1.css', bytes('c'), 'lit/extra-1.css', claimed)).toEqual({
      path: '_assets/extra-1-1.css',
      duplicate: false,
      collision: {
        source: 'other/extra.css',
        path: '_assets/extra-1.css',
        renamedFrom: '_assets/extra.css',
      },
    });
  });

  it('treats names that differ only in case as the same path, keeping the original case', () => {
    const claimed: ClaimedAssets = new Map();
    claimAssetPath('_assets/extra.css', bytes('a'), 'css/extra.css', claimed);
    expect(claimAssetPath('_assets/Extra.css', bytes('b'), 'other/Extra.css', claimed)).toEqual({
      path: '_assets/Extra-1.css',
      duplicate: false,
      collision: { source: 'css/extra.css', path: '_assets/extra.css' },
    });
    // A suffixed candidate is case-folded too.
    claimAssetPath('_assets/EXTRA-2.css', bytes('x'), 'EXTRA-2.css', claimed);
    expect(claimAssetPath('_assets/extra.css', bytes('c'), 'third/extra.css', claimed).path).toBe(
      '_assets/extra-3.css'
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
