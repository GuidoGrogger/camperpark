import type { SceneDef, VehicleProfile } from './types.ts';

// Lokale Persistenz über IndexedDB (Spec Abschnitt 14: Szenen und Profile).

const DB_NAME = 'camperpark';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('scenes')) {
        db.createObjectStore('scenes', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('profiles')) {
        db.createObjectStore('profiles', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    t.oncomplete = () => db.close();
  });
}

export async function saveScene(scene: SceneDef): Promise<void> {
  await tx('scenes', 'readwrite', (s) => s.put(scene));
}

export async function listScenes(): Promise<SceneDef[]> {
  return tx('scenes', 'readonly', (s) => s.getAll() as IDBRequest<SceneDef[]>);
}

export async function deleteScene(id: string): Promise<void> {
  await tx('scenes', 'readwrite', (s) => s.delete(id));
}

export async function saveProfile(p: VehicleProfile): Promise<void> {
  await tx('profiles', 'readwrite', (s) => s.put(p));
}

export async function loadProfile(id: string): Promise<VehicleProfile | undefined> {
  return tx('profiles', 'readonly', (s) => s.get(id) as IDBRequest<VehicleProfile | undefined>);
}
