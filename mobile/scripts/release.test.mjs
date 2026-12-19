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
test("dynamic Expo config preserves application settings", () => {
  const result = config({ config: { name: "Skillio", version: "1.0.1", android: { package: "by.skillio.app" } } });
  assert.equal(result.name, "Skillio");
  assert.equal(result.android.package, "by.skillio.app");
  assert.ok(Number.isInteger(result.android.versionCode));
});
