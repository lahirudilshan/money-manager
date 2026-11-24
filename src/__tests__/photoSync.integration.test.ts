import './harness/nativeMocks';
import { beforeAll, expect, it, vi } from 'vitest';

/** Every photo on the phone AND in Drive, on the real store with a fake Drive. */

const drive = vi.hoisted(() => ({ sent: [] as string[], fetched: [] as string[] }));
vi.mock('~/features/backup/logic/googleDrive', async (original) => ({
  ...(await original<object>()),
  isDriveAvailable: () => true,
  isSignedIn: async () => true,
  uploadAttachment: async (uri: string) => {
    drive.sent.push(uri);
    return { ok: true, id: `id${drive.sent.length}` };
  },
  downloadAttachment: async (id: string) => {
    drive.fetched.push(id);
    ((globalThis as Record<string, unknown>).__mockFiles as Map<string, string>).set(
      `file:///app/Documents/drive-attachments/${id}.jpg`,
      'photo',
    );
    return id;
  },
}));

const OLD = 'file:///var/mobile/Containers/Data/Application/OLD-INSTALL/Documents/transaction-photos';
let store: typeof import('~/store/useAppStore');
let repos: typeof import('~/db/repositories');
let files: Map<string, string>;
let car = '';
const add = (imageUri: string, odometer: number) =>
  repos.fuelEntryRepo.create({ vehicleId: car, filledAt: new Date(), odometer, litres: 10, imageUri });

beforeAll(async () => {
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  repos = await import('~/db/repositories');
  await import('expo-file-system');
  files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  car = repos.vehicleRepo.create({ name: 'Car' } as never).id;
});

it('uploads photos saved by an earlier install, past rows whose file is gone', async () => {
  for (let i = 0; i < 12; i += 1) add(`${OLD}/gone${i}.jpg`, 100 + i);
  for (let i = 0; i < 25; i += 1) {
    add(`${OLD}/photo${i}.jpg`, 200 + i);
    files.set(`file:///app/Documents/transaction-photos/photo${i}.jpg`, 'photo');
  }
  await store.useAppStore.getState().uploadPendingImages();

  expect(drive.sent).toHaveLength(25);
  expect(new Set(drive.sent).size).toBe(25);
  const saved = repos.fuelEntryRepo.all().filter((f) => f.imageUri?.startsWith('drive:'));
  expect(saved).toHaveLength(25);
  // The local half is kept beside the Drive id.
  expect(saved.every((f) => f.imageUri?.includes('|file:'))).toBe(true);
});

it('brings a Drive-only photo onto the phone to stay, once', async () => {
  add('drive:remote', 300);
  files.set('file:///app/Caches/drive-attachments/remote.jpg', 'iOS may clear this');
  await store.useAppStore.getState().downloadMissingImages();
  await store.useAppStore.getState().downloadMissingImages();

  expect(drive.fetched).toEqual(['remote']);
  expect(files.has('file:///app/Documents/drive-attachments/remote.jpg')).toBe(true);
});
