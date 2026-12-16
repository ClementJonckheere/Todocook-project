import { Platform } from "react-native";
import { File, Paths } from "expo-file-system";
import { setDeviceStore } from "./device-storage";

/**
 * Stockage réel de l'appareil (voir ./device-storage) : un fichier JSON par clé dans le dossier
 * documents de l'application, jamais effacé par le système. La cible web d'Expo utilise localStorage.
 */
const fileFor = (key: string) => new File(Paths.document, `${key}.json`);

setDeviceStore(Platform.OS === "web"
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
    });
