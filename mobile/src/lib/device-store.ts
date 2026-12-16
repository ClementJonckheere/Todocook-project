import { Platform } from "react-native";
import { File, Paths } from "expo-file-system";

/**
 * Données gardées sur l'appareil, trop longues pour le trousseau sécurisé (limité à ~2 Ko par valeur) :
 * un fichier JSON par clé dans le dossier documents de l'application (jamais effacé par le système).
 * La cible web d'Expo (développement) utilise localStorage.
 */
export interface DeviceStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

const fileFor = (key: string) => new File(Paths.document, `${key}.json`);

export const deviceStore: DeviceStore = Platform.OS === "web"
  ? {
      get: async (key) => globalThis.localStorage?.getItem(key) ?? null,
      set: async (key, value) => globalThis.localStorage?.setItem(key, value),
      remove: async (key) => globalThis.localStorage?.removeItem(key),
    }
  : {
      get: async (key) => {
        const file = fileFor(key);
        return file.exists ? file.text() : null;
      },
      set: async (key, value) => {
        const file = fileFor(key);
        if (!file.exists) file.create();
        await file.write(value);
      },
      remove: async (key) => {
        const file = fileFor(key);
        if (file.exists) file.delete();
      },
    };
