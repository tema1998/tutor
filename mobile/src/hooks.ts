import { useCallback, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import * as WebBrowser from "expo-web-browser";
import { api } from "./api";
import { WEB_URL } from "./config";

/** GET an API path and refetch every time the screen gains focus (so stats are fresh after training). */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setError(false);
    } catch {
      setError(true);
    }
  }, [path]);
  useFocusEffect(useCallback(() => { reload(); }, [reload]));
  return { data, error, reload };
}

/** Opens a page of the website in an in-app browser tab (shares the browser's session cookies). */
export const openWeb = (path: string, color?: string) =>
  WebBrowser.openBrowserAsync(`${WEB_URL}${path}`, { toolbarColor: color, enableBarCollapsing: true }).catch(() => {});
