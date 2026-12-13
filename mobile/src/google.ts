import { Platform } from "react-native";
import { API_URL } from "./config";

type Lib = typeof import("@react-native-google-signin/google-signin");

/** The native module exists only in dev/release builds (not in Expo Go or on web) — load it lazily. */
let lib: Lib | null | undefined;
function getLib(): Lib | null {
  if (lib === undefined) {
    try {
      lib = Platform.OS === "web" ? null : (require("@react-native-google-signin/google-signin") as Lib);
    } catch {
      lib = null;
    }
  }
  return lib;
}

let clientId: Promise<string> | null = null;
/** Web OAuth client ID from the backend (`GOOGLE_CLIENT_ID`); the ID token's audience must match it. */
function webClientId(): Promise<string> {
  clientId ??= fetch(`${API_URL}/api/config`)
    .then((r) => r.json())
    .then((c: { google_client_id?: string }) => c.google_client_id ?? "")
    .catch(() => { clientId = null; return ""; });
  return clientId;
}

/** True when Google sign-in can be offered: native module present and the backend has a client ID. */
export async function googleAvailable(): Promise<boolean> {
  return !!getLib() && !!(await webClientId());
}

export class GoogleError extends Error {
  constructor(public code: "play_services" | "failed") { super(code); }
}

/** Shows the Google account picker and returns an ID token for `POST /api/auth/google`, or null if the user cancelled. */
export async function googleIdToken(): Promise<string | null> {
  const g = getLib();
  const id = await webClientId();
  if (!g || !id) throw new GoogleError("failed");
  const { GoogleSignin, isErrorWithCode, statusCodes } = g;
  GoogleSignin.configure({ webClientId: id });
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // always show the account picker instead of silently reusing the last account
    await GoogleSignin.signOut().catch(() => {});
    const r = await GoogleSignin.signIn();
    if (r.type !== "success") return null;
    if (!r.data.idToken) throw new GoogleError("failed");
    return r.data.idToken;
  } catch (e) {
    if (e instanceof GoogleError) throw e;
    if (isErrorWithCode(e)) {
      if (e.code === statusCodes.SIGN_IN_CANCELLED || e.code === statusCodes.IN_PROGRESS) return null;
      if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw new GoogleError("play_services");
    }
    throw new GoogleError("failed");
  }
}

export async function googleSignOut() {
  await getLib()?.GoogleSignin.signOut().catch(() => {});
}
