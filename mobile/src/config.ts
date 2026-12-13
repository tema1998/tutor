import Constants from "expo-constants";

export const APP_VERSION = Constants.expoConfig?.version ?? "1.0.1";
export const BUILD_TIME = process.env.EXPO_PUBLIC_BUILD_TIME;

const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string; webUrl?: string };

/** Base URL of the backend (no trailing slash). 10.0.2.2 = host localhost from the Android emulator. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || extra.apiUrl || "http://10.0.2.2:8000").replace(/\/$/, "");

/** Public web app URL — billing is managed there (hosted payment page). */
export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL || extra.webUrl || API_URL).replace(/\/$/, "");
