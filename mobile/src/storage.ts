import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

/** Encrypted key-value storage on device; localStorage in the web preview (SecureStore has no web implementation). */
export const storage: Pick<typeof SecureStore, "getItemAsync" | "setItemAsync" | "deleteItemAsync"> = Platform.OS === "web"
  ? {
    getItemAsync: async (k) => localStorage.getItem(k),
    setItemAsync: async (k, v) => localStorage.setItem(k, v),
    deleteItemAsync: async (k) => localStorage.removeItem(k),
  }
  : SecureStore;
