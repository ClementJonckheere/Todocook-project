/**
 * Données gardées sur l'appareil, trop longues pour le trousseau sécurisé (limité à ~2 Ko par valeur).
 * Module sans dépendance native (testable) : le stockage réel du téléphone est installé au démarrage
 * par ./device-store (importé par ./api). Avant cela, ou dans les tests, rien n'est conservé.
 */
export interface DeviceStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

let current: DeviceStore = {
  get: async () => null,
  set: async () => undefined,
  remove: async () => undefined,
};

export function setDeviceStore(store: DeviceStore): void {
  current = store;
}

export const deviceStore: DeviceStore = {
  get: (key) => current.get(key),
  set: (key, value) => current.set(key, value),
  remove: (key) => current.remove(key),
};
