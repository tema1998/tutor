import test from "node:test";
import assert from "node:assert/strict";
import { publicUrl, resolveUrls } from "./release.mjs";
import config from "../app.config.js";

test("accepts HTTP origins and normalizes trailing slash", () => {
  assert.equal(publicUrl("http://10.0.2.2:8000/"), "http://10.0.2.2:8000");
  assert.equal(publicUrl("https://localhost/"), "https://localhost");
});
test("rejects credentials, paths, query parameters and unsupported protocols", () => {
  for (const url of ["https://user:pass@localhost", "https://localhost/api", "https://localhost?token=1", "https://localhost/#app", "file:///tmp", "javascript:alert(1)", "invalid"]) assert.throws(() => publicUrl(url));
});
test("defaults to the fixed public address without environment setup or ngrok API", () => {
  const url = "https://nondiscretionary-nonportentously-celine.ngrok-free.dev";
  assert.deepEqual(resolveUrls([]), { apiUrl: url, webUrl: url });
});
test("supports explicit emulator URLs for local builds", () => {
  assert.deepEqual(resolveUrls(["http://10.0.2.2:8000", "http://10.0.2.2:5173"]), { apiUrl: "http://10.0.2.2:8000", webUrl: "http://10.0.2.2:5173" });
});
test("a single explicit URL is used for API and web", () => {
  assert.deepEqual(resolveUrls(["http://localhost:8000"]), { apiUrl: "http://localhost:8000", webUrl: "http://localhost:8000" });
});
test("NGROK uses an independent package, name and URL scheme", () => {
  const result = config({ config: { name: "Skillio", scheme: "skillio", android: { package: "by.skillio.app" }, extra: { apiUrl: "https://test.ngrok-free.dev", webUrl: "https://test.ngrok-free.dev" } } }, {});
  assert.equal(result.name, "Skillio NGROK");
  assert.equal(result.android.package, "by.skillio.app.ngrok");
  assert.equal(result.scheme, "skillio-ngrok");
  assert.equal(result.extra.channel, "ngrok");
});
test("explicit production URLs override NGROK defaults", () => {
  const result = config({ config: { name: "Skillio", scheme: "skillio", android: { package: "by.skillio.app" }, extra: { apiUrl: "https://test.ngrok-free.dev", webUrl: "https://test.ngrok-free.dev" } } }, { EXPO_PUBLIC_API_URL: "https://skillio.vol-test.ru", EXPO_PUBLIC_WEB_URL: "https://skillio.vol-test.ru" });
  assert.equal(result.name, "Skillio");
  assert.equal(result.android.package, "by.skillio.app");
  assert.equal(result.scheme, "skillio");
  assert.equal(result.extra.channel, "production");
  assert.equal(result.extra.apiUrl, "https://skillio.vol-test.ru");
});
test("mixed production and NGROK endpoints are rejected", () => {
  assert.throws(() => config({ config: { extra: { apiUrl: "https://test.ngrok-free.dev", webUrl: "https://skillio.vol-test.ru" } } }, {}));
});
test("switching release channels removes stale native URL schemes", async () => {
  for (const [url, kept, removed] of [["https://test.ngrok-free.dev", ["skillio-ngrok", "by.skillio.app.ngrok"], ["skillio", "by.skillio.app"]], ["https://skillio.vol-test.ru", ["skillio", "by.skillio.app"], ["skillio-ngrok", "by.skillio.app.ngrok"]]]) {
    const result = config({ config: { extra: { apiUrl: url, webUrl: url } } }, {});
    const mod = result.plugins.at(-1)(result);
    const data = [...kept, ...removed, "other-auth"].map(scheme => ({ $: { "android:scheme": scheme } }));
    const native = await mod.mods.android.manifest({ ...mod, modRequest: {}, modResults: { manifest: { application: [{ activity: [{ "intent-filter": [{ data }] }] }] } } });
    assert.deepEqual(native.modResults.manifest.application[0].activity[0]["intent-filter"][0].data.map(item => item.$["android:scheme"]), [...kept, "other-auth"]);
  }
});
test("dynamic Expo config preserves application settings", () => {
  const result = config({ config: { name: "Skillio", version: "1.0.1", android: { package: "by.skillio.app" } } });
  assert.equal(result.name, "Skillio");
  assert.equal(result.android.package, "by.skillio.app");
  assert.ok(Number.isInteger(result.android.versionCode));
});
