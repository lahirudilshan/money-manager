import { describe, expect, it } from 'vitest';
import { underDocuments } from '../imageRef';

const base = 'file:///var/mobile/Containers/Data/Application';

describe('an attachment saved by an earlier install', () => {
  it('is found under the container this install has', () => {
    expect(underDocuments(`${base}/OLD/Documents/transaction-photos/a.jpg`, `${base}/NEW/Documents/`)).toBe(
      `${base}/NEW/Documents/transaction-photos/a.jpg`,
    );
  });

  it('never leaves Documents, and ignores paths that are not ours', () => {
    expect(underDocuments(`${base}/OLD/Documents/../Library/dayly.db`, `${base}/NEW/Documents`)).toBeNull();
    expect(underDocuments('file:///tmp/Documents/a.jpg', `${base}/NEW/Documents`)).toBeNull();
  });
});
