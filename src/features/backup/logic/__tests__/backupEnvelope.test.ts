import { describe, expect, it } from 'vitest';
import {
  deriveBackupKey,
  keyForEnvelope,
  openEnvelope,
  readEnvelopeHeader,
  sealEnvelope,
} from '~/features/backup/logic/backupEnvelope';

// Low iteration count keeps the suite fast; production uses DEFAULT_ITERATIONS.
const ITER = 100_000;

describe('backup envelope', () => {
  it('round-trips unicode JSON and hides the contents', async () => {
    const key = await deriveBackupKey('correct horse', undefined, ITER);
    const json = JSON.stringify({ cards: [{ card_number: '4242424242424242', cvv: '123', note: 'සිංහල 🙂' }] });
    const file = sealEnvelope(json, key, { kind: 'backup', parts: ['accounts'] });

    expect(file).not.toContain('4242');
    expect(file).not.toContain('cvv');
    const opened = openEnvelope(file, key);
    expect(opened.ok && opened.plaintext).toBe(json);
    expect(readEnvelopeHeader(file)?.parts).toEqual(['accounts']);
  });

  it('identifies the password from the header, without decrypting', async () => {
    const key = await deriveBackupKey('pw-one', undefined, ITER);
    const header = readEnvelopeHeader(sealEnvelope('{}', key, { kind: 'sync' }))!;
    expect(await keyForEnvelope('pw-one', header)).toEqual(key);
    expect(await keyForEnvelope('pw-two', header)).toBeNull();
  });

  it('rejects the wrong key and any tampering', async () => {
    const key = await deriveBackupKey('pw', undefined, ITER);
    const other = await deriveBackupKey('pw', undefined, ITER); // new salt
    const file = sealEnvelope('{"a":1}', key, { kind: 'backup' });

    expect(openEnvelope(file, other)).toEqual({ ok: false, reason: 'wrong-key' });

    const parsed = JSON.parse(file);
    const flipped = { ...parsed, data: parsed.data.slice(0, 20) + (parsed.data[20] === 'A' ? 'B' : 'A') + parsed.data.slice(21) };
    expect(openEnvelope(JSON.stringify(flipped), key)).toEqual({ ok: false, reason: 'damaged' });

    // The header is authenticated: relabelling the kind breaks it.
    expect(openEnvelope(JSON.stringify({ ...parsed, kind: 'sync' }), key)).toEqual({ ok: false, reason: 'damaged' });
  });

  it('does not mistake a plain backup for an envelope', () => {
    expect(readEnvelopeHeader(JSON.stringify({ version: 3, tables: {} }))).toBeNull();
  });

  it('refuses a downgraded KDF', async () => {
    await expect(deriveBackupKey('pw', undefined, 1000)).rejects.toThrow();
  });
});

describe('binary envelope', () => {
  it('round-trips attachment bytes and leaves plain files recognisable as plain', async () => {
    const { sealBinary, openBinary, readBinaryHeader } = await import('~/features/backup/logic/backupEnvelope');
    const key = await deriveBackupKey('pw', undefined, ITER);
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);
    const sealed = sealBinary(jpeg, key);
    expect(Array.from(sealed.subarray(0, 4))).not.toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect(Array.from(openBinary(sealed, key)!)).toEqual(Array.from(jpeg));
    expect(readBinaryHeader(jpeg)).toBeNull();
    const other = await deriveBackupKey('pw2', undefined, ITER);
    expect(openBinary(sealed, other)).toBeNull();
  });
});
