import Constants from "expo-constants";

const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string; webUrl?: string };

/** Base URL of the backend (no trailing slash). 10.0.2.2 = host localhost from the Android emulator. */
export const API_URL = (extra.apiUrl ?? "http://10.0.2.2:8000").replace(/\/$/, "");

/** Public web app URL — billing is managed there (hosted payment page). */
export const WEB_URL = (extra.webUrl ?? API_URL).replace(/\/$/, "");
