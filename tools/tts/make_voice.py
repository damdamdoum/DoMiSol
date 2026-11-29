"""Generate the app's voice clips with Chatterbox Multilingual and check each one by transcribing it.

Run (from this folder):
    node phrases.js
    .venv\\Scripts\\python.exe make_voice.py            # all languages, only missing clips
    .venv\\Scripts\\python.exe make_voice.py sv --force  # redo one language
    .venv\\Scripts\\python.exe make_voice.py en --only note0,good

Clips go to ../../voice/<lang>/<id>.mp3 and a report to report.json.
"""
import argparse, difflib, json, os, pathlib, re, sys, unicodedata

HERE = pathlib.Path(__file__).resolve().parent
os.environ.setdefault("HF_HOME", str(HERE / "hf-cache"))

import librosa, numpy as np, soundfile as sf, torch
from chatterbox.mtl_tts import ChatterboxMultilingualTTS
from transformers import pipeline

ap = argparse.ArgumentParser()
ap.add_argument("langs", nargs="*")
ap.add_argument("--force", action="store_true")
ap.add_argument("--only", default="")
ap.add_argument("--tries", type=int, default=8)
ap.add_argument("--seed", type=int, default=0, help="change to get different takes; with --force a take only replaces a clip if it scores higher")
ap.add_argument("--ref", default="", help="optional reference recording to copy the voice from")
args = ap.parse_args()

phrases = json.load(open(HERE / "phrases.json", encoding="utf8"))
out_root = HERE.parent.parent / "voice"
langs = args.langs or list(phrases)
only = set(filter(None, args.only.split(",")))
WHISPER_LANG = {"en": "english", "sv": "swedish", "fr": "french", "it": "italian"}

device = "cuda" if torch.cuda.is_available() else "cpu"
tts = ChatterboxMultilingualTTS.from_pretrained(device=device)
asr = pipeline("automatic-speech-recognition", model="openai/whisper-large-v3-turbo",
               device=0 if device == "cuda" else -1, torch_dtype=torch.float16 if device == "cuda" else torch.float32)


def norm(s):
    s = unicodedata.normalize("NFKD", s.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9 ]+", " ", s).split()


def score(text, heard):
    a, b = norm(text), norm(heard)
    return difflib.SequenceMatcher(None, " ".join(a), " ".join(b)).ratio()


def clean(wav, sr):
    wav, _ = librosa.effects.trim(wav, top_db=38)
    pad = int(sr * 0.04)
    wav = np.concatenate([np.zeros(pad, np.float32), wav.astype(np.float32), np.zeros(pad * 2, np.float32)])
    peak = float(np.abs(wav).max()) or 1.0
    wav = wav / peak * 0.9
    fade = int(sr * 0.02)
    wav[-fade:] *= np.linspace(1, 0, fade)
    return wav


report_path = HERE / "report.json"
report = json.load(open(report_path, encoding="utf8")) if report_path.exists() else {}

for lang in langs:
    (out_root / lang).mkdir(parents=True, exist_ok=True)
    for p in phrases[lang]:
        if only and p["id"] not in only:
            continue
        dest = out_root / lang / (p["id"] + ".mp3")
        if dest.exists() and not args.force:
            continue
        text, best, fails = p["text"], None, 0
        max_len = 0.9 + 0.1 * len(text)
        cfg = 0.5
        for attempt in range(args.tries):
            torch.manual_seed(1000 + args.seed * 7919 + attempt * 77 + len(text))
            # a bare word such as "Up" can make the model fail: add end punctuation and try again
            bare = text.rstrip(".!? ")
            spoken = [text, bare + "!", bare + "."][fails % 3] if fails or text == bare else text
            if text == bare and not fails:
                spoken = bare + "!"
            try:
                wav = tts.generate(spoken, language_id=lang, audio_prompt_path=args.ref or None,
                                   exaggeration=0.5, cfg_weight=cfg, temperature=0.75)
            except Exception as e:
                fails += 1
                print(f"   {lang}/{p['id']} attempt {attempt} failed: {type(e).__name__}", flush=True)
                continue
            wav = clean(wav.squeeze().detach().cpu().numpy(), tts.sr)
            clip16 = {"raw": librosa.resample(wav, orig_sr=tts.sr, target_sr=16000), "sampling_rate": 16000}
            kw = {"language": WHISPER_LANG[lang], "task": "transcribe"}
            try:
                res = asr(dict(clip16), return_timestamps="word", generate_kwargs=kw)
            except Exception:  # word timing can fail on odd clips: fall back to the plain transcript
                res = asr(dict(clip16), generate_kwargs=kw)
            heard = res["text"].strip()
            # cut whatever the model added after the last spoken word (breaths, noises)
            ends = [c["timestamp"][1] for c in res.get("chunks", []) if c.get("timestamp") and c["timestamp"][1]]
            if ends and max(ends) + 0.25 < len(wav) / tts.sr:
                wav = wav[: int((max(ends) + 0.25) * tts.sr)].copy()
                fade = int(tts.sr * 0.08)
                wav[-fade:] *= np.linspace(1, 0, fade)
            dur = len(wav) / tts.sr
            extra = max(0, len(norm(heard)) - len(norm(text)))  # added words such as a trailing "Ah!"
            sc = score(text, heard) - 0.15 * extra - (0.5 if dur > max_len or dur < 0.25 else 0)
            if best is None or sc > best["score"]:
                best = {"score": round(sc, 3), "heard": heard, "dur": round(dur, 2), "wav": wav, "attempt": attempt}
            if sc >= 0.93:
                break
        if best is None:
            print(f"{lang}/{p['id']:<10} FAILED  {text!r}", flush=True)
            continue
        old = report.get(f"{lang}/{p['id']}")
        if dest.exists() and old and old["score"] >= best["score"]:
            print(f"{lang}/{p['id']:<10} kept old take ({old['score']:.2f} >= {best['score']:.2f})", flush=True)
            continue
        sf.write(dest, best.pop("wav"), tts.sr, format="MP3")
        report[f"{lang}/{p['id']}"] = {"text": text, **best}
        print(f"{lang}/{p['id']:<10} {best['score']:.2f} {best['dur']:.1f}s try{best['attempt']}  {text!r} -> {best['heard']!r}", flush=True)
        json.dump(report, open(report_path, "w", encoding="utf8"), ensure_ascii=False, indent=1)

weak = {k: v for k, v in report.items() if v["score"] < 0.8}
print(f"\n{len(report)} clips in report, {len(weak)} with a weak match")
