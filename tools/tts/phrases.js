// Reads the word tables out of ../../index.html and writes phrases.json:
// every sentence the app can speak, per language, with the clip name the app looks for.
// Run:  node phrases.js
const fs = require("fs"), path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "..", "index.html"), "utf8");
const a = html.indexOf("const NOTE_NAMES="), b = html.indexOf("const GAMES=");
if (a < 0 || b < 0) throw new Error("word tables not found in index.html");
const tables = new Function(html.slice(a, b) + "; return {L, NOTE_SPOKEN, VOICE_KEYS};")();
const { L, NOTE_SPOKEN, VOICE_KEYS } = tables;

// How the note names are written for the speech model (the app's own spellings are tuned for device voices).
const NOTE_TTS = {
  en: ["Doh", "Ray", "Mee", "Fah", "Sol", "Lah", "See"],
  sv: ["do", "re", "mi", "fa", "sol", "la", "si"],
  fr: ["do", "ré", "mi", "fa", "sol", "la", "si"],
  it: ["do", "re", "mi", "fa", "sol", "la", "si"],
};

const out = {};
for (const lang of Object.keys(L)) {
  const t = L[lang], list = [];
  VOICE_KEYS.forEach(k => list.push({ id: k, text: t[k] }));
  list.push({ id: "doneNew", text: t.done + " " + t.newLevel });
  NOTE_SPOKEN[lang].forEach((_, i) => {
    const n = NOTE_TTS[lang][i];
    ["pPlace", "pKeys", "thatIs"].forEach(k => list.push({ id: k + "_" + i, text: t[k].replace("{n}", n) }));
  });
  out[lang] = list;
}
fs.writeFileSync(path.join(__dirname, "phrases.json"), JSON.stringify(out, null, 1));
console.log(Object.entries(out).map(([k, v]) => k + ": " + v.length).join(", "));
