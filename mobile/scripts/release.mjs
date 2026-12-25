import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, copyFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execSync, execFileSync } from "node:child_process";
import expoConfig from "../app.config.js";

const mobile = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(mobile, "../frontend/public/downloads");
const excluded = new Set(["node_modules", ".git", ".gradle", ".expo", ".cxx", ".kotlin", "build", "dist", "dist-web"]);
function fingerprint() {
  const hash = createHash("sha256");
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (excluded.has(entry.name) || entry.name === "local.properties" || /\.(apk|log)$/.test(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) hash.update(path.slice(mobile.length)).update(readFileSync(path));
    }
  }
  walk(mobile);
  return hash.digest("hex");
}
export function publicUrl(value) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("Use an HTTP(S) origin without a path or credentials");
  return url.origin;
}
export function resolveUrls(args = process.argv.slice(3)) {
  const { extra } = JSON.parse(readFileSync(join(mobile, "app.json"), "utf8")).expo;
  return { apiUrl: publicUrl(args[0] || extra.apiUrl), webUrl: publicUrl(args[1] || args[0] || extra.webUrl) };
}
function build() {
  const isWin = process.platform === "win32";
  const { apiUrl, webUrl } = resolveUrls();
  const started = new Date();
  const versionCode = Math.floor(started.getTime() / 1000) - 1700000000;
  const base = JSON.parse(readFileSync(join(mobile, "app.json"), "utf8")).expo;
  const version = base.version;
  const env = { ...process.env, EXPO_PUBLIC_API_URL: apiUrl, EXPO_PUBLIC_WEB_URL: webUrl, EXPO_PUBLIC_BUILD_TIME: started.toISOString(), SKILLIO_VERSION_CODE: String(versionCode) };
  if (isWin) {
    env.ANDROID_HOME ||= join(process.env.LOCALAPPDATA, "Android/Sdk");
    env.ANDROID_SDK_ROOT = env.ANDROID_HOME;
    env.JAVA_HOME ||= join(process.env.LOCALAPPDATA, "Programs/Microsoft/jdk-17.0.10.7-hotspot");
    env.PATH = `${join(env.JAVA_HOME, "bin")};${env.PATH}`;
  } else {
    env.ANDROID_SDK_ROOT ||= env.ANDROID_HOME;
    if (!env.ANDROID_HOME) throw new Error("Set ANDROID_HOME to the Android SDK location");
  }
  const run = (command, cwd) => execSync(command, { cwd, env, stdio: "inherit", shell: isWin ? process.env.ComSpec || "cmd.exe" : "/bin/sh" });
  run("npx expo prebuild -p android --no-install", mobile);
  const sourceHash = fingerprint();
  const gradleCache = process.env.USERPROFILE ? ` --project-cache-dir "${join(process.env.USERPROFILE, ".skillio-gradle")}"` : "";
  if (!isWin) run("chmod +x gradlew", join(mobile, "android"));
  run(`${isWin ? "gradlew.bat" : "./gradlew"} assembleRelease --rerun-tasks${gradleCache}`, join(mobile, "android"));
  if (fingerprint() !== sourceHash) throw new Error("Sources changed during build; APK not published. Run the build again.");
  const identity = expoConfig({ config: base }, env);
  const sourceApk = join(mobile, "android/app/build/outputs/apk/release/app-release.apk");
  const tools = join(env.ANDROID_SDK_ROOT, "build-tools", "35.0.0");
  run(`"${join(tools, isWin ? "apksigner.bat" : "apksigner")}" verify --verbose "${sourceApk}"`, mobile);
  run(`"${join(tools, isWin ? "zipalign.exe" : "zipalign")}" -c -P 16 4 "${sourceApk}"`, mobile);
  const badging = execFileSync(join(tools, isWin ? "aapt.exe" : "aapt"), ["dump", "badging", sourceApk], { env, encoding: "utf8" });
  if (!badging.includes(`package: name='${identity.android.package}' versionCode='${versionCode}'`) || !badging.includes(`application-label:'${identity.name}'`)) throw new Error("APK identity does not match the release channel; APK not published");
  mkdirSync(output, { recursive: true });
  const filename = `Skillio-${identity.extra.channel === "ngrok" ? "NGROK-" : ""}${version}-${versionCode}.apk`;
  const apk = join(output, filename);
  copyFileSync(sourceApk, `${apk}.tmp`);
  renameSync(`${apk}.tmp`, apk);
  const manifest = { version, versionCode, channel: identity.extra.channel, package: identity.android.package, name: identity.name, apiUrl, webUrl, builtAt: started.toISOString(), sourceHash, url: `/downloads/${filename}`, size: statSync(apk).size, sha256: createHash("sha256").update(readFileSync(apk)).digest("hex") };
  const manifestName = identity.extra.channel === "ngrok" ? "latest-ngrok.json" : "latest.json";
  writeFileSync(join(output, `${manifestName}.tmp`), JSON.stringify(manifest, null, 2));
  renameSync(join(output, `${manifestName}.tmp`), join(output, manifestName));
  const desktop = process.env.USERPROFILE ? join(process.env.USERPROFILE, "Desktop") : null;
  if (desktop && existsSync(desktop)) copyFileSync(apk, join(desktop, `${identity.name}.apk`));
  console.log(`Published ${filename}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { build(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
