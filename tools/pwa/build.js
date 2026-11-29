// Makes the files that let the app be installed and used offline:
//   icons/icon-*.png, manifest.webmanifest and sw.js (the offline cache list).
// Run from anywhere after changing index.html, piano/ or voice/:   node tools/pwa/build.js
const fs = require("fs"), path = require("path"), zlib = require("zlib"), crypto = require("crypto");
const root = path.join(__dirname, "..", "..");

/* ---------- icons: a note on three staff lines, drawn pixel by pixel ---------- */
const SUN = [255, 210, 63], INK = [35, 32, 70], CORAL = [255, 93, 93];
function drawIcon(n, zoom = 1) {
  const ss = 4, N = n * ss, px = new Uint8Array(N * N * 3);
  const head = { cx: 0.43, cy: 0.56, rx: 0.125, ry: 0.09, rot: -20 * Math.PI / 180 };
  const inEllipse = (x, y, grow) => {
    const dx = x - head.cx, dy = y - head.cy, c = Math.cos(head.rot), s = Math.sin(head.rot);
    const u = (dx * c + dy * s) / (head.rx + grow), v = (-dx * s + dy * c) / (head.ry + grow);
    return u * u + v * v <= 1;
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = 0.5 + ((i + 0.5) / N - 0.5) / zoom, y = 0.5 + ((j + 0.5) / N - 0.5) / zoom;
    let col = SUN;
    if (x > 0.17 && x < 0.83 && [0.44, 0.56, 0.68].some(l => Math.abs(y - l) < 0.011)) col = INK;      // staff lines
    if (x > 0.535 && x < 0.567 && y > 0.2 && y < 0.55) col = INK;                                      // stem
    if (inEllipse(x, y, 0.022)) col = INK;                                                             // note outline
    if (inEllipse(x, y, 0)) col = CORAL;                                                               // note head
    px.set(col, (j * N + i) * 3);
  }
  const raw = Buffer.alloc(n * (1 + n * 3));
  for (let j = 0; j < n; j++) {
    raw[j * (1 + n * 3)] = 0;
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let b = 0; b < ss; b++) for (let a = 0; a < ss; a++) sum += px[((j * ss + b) * N + i * ss + a) * 3 + c];
      raw[j * (1 + n * 3) + 1 + i * 3 + c] = Math.round(sum / (ss * ss));
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]), crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
fs.mkdirSync(path.join(root, "icons"), { recursive: true });
for (const n of [180, 192, 512]) fs.writeFileSync(path.join(root, "icons", `icon-${n}.png`), drawIcon(n));

// Optional: also write Android launcher icons.   node tools/pwa/build.js --android-res <path to android/app/src/main/res>
const ai = process.argv.indexOf("--android-res");
if (ai > 0) {
  const res = process.argv[ai + 1];
  for (const [d, s] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]]) {
    const dir = path.join(res, "mipmap-" + d);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "ic_launcher.png"), drawIcon(s));
    fs.writeFileSync(path.join(dir, "ic_launcher_round.png"), drawIcon(s));
    fs.writeFileSync(path.join(dir, "ic_launcher_foreground.png"), drawIcon(Math.round(s * 108 / 48), 0.72)); // smaller drawing: launchers crop the edges
  }
}

/* ---------- manifest ---------- */
fs.writeFileSync(path.join(root, "manifest.webmanifest"), JSON.stringify({
  name: "Do Mi Sol Play", short_name: "Do Mi Sol", description: "Music games for young children: rhythm, note reading and first piano steps.",
  start_url: "./", scope: "./", display: "standalone", background_color: "#ffd23f", theme_color: "#ffd23f",
  icons: [
    { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
    { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
}, null, 1));

/* ---------- offline cache list ---------- */
const list = ["./", "index.html", "manifest.webmanifest"];
for (const dir of ["icons", "fonts", "piano", "voice"]) {
  const walk = d => fs.readdirSync(path.join(root, d), { withFileTypes: true }).forEach(e =>
    e.isDirectory() ? walk(d + "/" + e.name) : /\.(mp3|png|woff2)$/.test(e.name) && list.push(d + "/" + e.name));
  if (fs.existsSync(path.join(root, dir))) walk(dir);
}
const hash = crypto.createHash("sha1");
list.slice(1).forEach(f => hash.update(f).update(fs.readFileSync(path.join(root, f))));
const version = hash.digest("hex").slice(0, 10);
fs.writeFileSync(path.join(root, "sw.js"), `// Written by tools/pwa/build.js. Keeps a copy of the whole app on the device so it works offline.
const CACHE = "domisol-${version}";
const FILES = ${JSON.stringify(list)};
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== "domisol-fonts").map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (/fonts\\.(googleapis|gstatic)\\.com$/.test(url.hostname)) {   // fonts: keep the first copy we get
    e.respondWith(caches.open("domisol-fonts").then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => { c.put(e.request, r.clone()); return r; }))));
    return;
  }
  if (url.origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
`);
console.log(`icons, manifest and sw.js written: ${list.length} files in the offline list, version ${version}`);
