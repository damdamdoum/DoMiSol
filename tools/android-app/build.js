// Builds the Android app (a thin Capacitor wrapper around the web app) and optionally installs it on a phone over USB.
//   node tools/android-app/build.js            -> builds android/app/build/outputs/apk/debug/app-debug.apk
//   node tools/android-app/build.js --install  -> also installs it on the connected phone (USB debugging must be allowed)
// Needs the Java and Android tools in tools/android (jdk, sdk).
const fs = require("fs"), path = require("path"), { execSync } = require("child_process");
const here = __dirname, root = path.join(here, "..", ".."), tools = path.join(root, "tools", "android");
const env = { ...process.env, JAVA_HOME: path.join(tools, "jdk"), ANDROID_HOME: path.join(tools, "sdk"), ANDROID_SDK_ROOT: path.join(tools, "sdk") };
const oldPath = process.env.Path || process.env.PATH;
for (const k of Object.keys(env)) if (k.toLowerCase() === "path") delete env[k];
env.Path = path.join(env.JAVA_HOME, "bin") + ";" + oldPath;
const run = (cmd, cwd = here) => { console.log("\n> " + cmd); execSync(cmd, { cwd, env, stdio: "inherit" }); };

// 1. the web app's own files -> www
const www = path.join(here, "www");
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www);
fs.copyFileSync(path.join(root, "index.html"), path.join(www, "index.html"));
for (const d of ["fonts", "icons", "piano", "voice"]) fs.cpSync(path.join(root, d), path.join(www, d), { recursive: true });

// 2. wrapper project
if (!fs.existsSync(path.join(here, "node_modules"))) run("npm install --no-audit --no-fund");
if (!fs.existsSync(path.join(here, "android"))) run("npx cap add android");
run("npx cap sync android");

// 2b. the microphone (the app listens to a real piano)
const manifest = path.join(here, "android", "app", "src", "main", "AndroidManifest.xml");
let mf = fs.readFileSync(manifest, "utf8");
for (const p of ["RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS"])
  if (!mf.includes("android.permission." + p)) mf = mf.replace("</manifest>", '    <uses-permission android:name="android.permission.' + p + '" />\n</manifest>');
fs.writeFileSync(manifest, mf);

// 3. launcher icon and its background colour
const res = path.join(here, "android", "app", "src", "main", "res");
run(`node "${path.join(root, "tools", "pwa", "build.js")}" --android-res "${res}"`, root);
fs.writeFileSync(path.join(res, "values", "ic_launcher_background.xml"),
  '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFD23F</color>\n</resources>\n');
fs.writeFileSync(path.join(here, "android", "local.properties"), "sdk.dir=" + env.ANDROID_HOME.replace(/\\/g, "\\\\") + "\n");

// 4. build
run(".\\gradlew.bat assembleDebug --console=plain -q", path.join(here, "android"));
const apk = path.join(here, "android", "app", "build", "outputs", "apk", "debug", "app-debug.apk");
console.log("\nBuilt " + apk + " (" + (fs.statSync(apk).size / 1048576).toFixed(1) + " MB)");

// 5. install
if (process.argv.includes("--install")) run(`"${path.join(env.ANDROID_HOME, "platform-tools", "adb.exe")}" install -r "${apk}"`);
