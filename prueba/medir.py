import glob, re, sys, unicodedata, librosa, numpy as np, torch
from huggingface_hub import hf_hub_download
from chatterbox.models.voice_encoder import VoiceEncoder
from faster_whisper import WhisperModel
src = open("prueba/hacer.py").read(); F = " ".join(re.findall(r'^(?:F = \[|     )"(.+?)"[,\]]', src, re.M))
n = lambda s: re.sub(r"[^a-z0-9ñ ]", "", "".join(c for c in unicodedata.normalize("NFD", s.lower()) if not unicodedata.combining(c))).split()
ve = VoiceEncoder(); ve.load_state_dict(torch.load(hf_hub_download("ResembleAI/chatterbox", "ve.pt"), map_location="cpu", weights_only=True)); ve.eval()
def h(f):
    e = ve.embeds_from_wavs([librosa.load(f, sr=16000)[0]], sample_rate=16000).mean(0); return e / np.linalg.norm(e)
w = WhisperModel("small", device="cpu", compute_type="int8")
def wer(a, b):
    d = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        p, d[0] = d[0], i
        for j, y in enumerate(b, 1): p, d[j] = d[j], min(d[j] + 1, d[j-1] + 1, p + (x != y))
    return d[-1] / max(1, len(a))
for f in sorted(glob.glob("salida/*-%s-*.mp3" % sys.argv[1])):
    k = f.split("/")[1][:3]; y, sr = librosa.load(f, sr=44100); t = " ".join(s.text for s in w.transcribe(librosa.load(f, sr=16000)[0], language="es")[0])
    f0 = librosa.yin(librosa.load(f, sr=16000)[0], fmin=70, fmax=400, sr=16000); S = np.abs(librosa.stft(y)) ** 2; fr = librosa.fft_frequencies(sr=44100)
    print(f"MED {f}: parecido {float(h(f) @ h(f'salida/{k}-original.mp3')):.3f} errores {100*wer(n(F), n(t)):.0f} dur {len(y)/sr:.1f} entonacion {np.std(np.log2(f0))*12:.1f} brillo8k {10*np.log10(S[fr>8000].sum()/S.sum()+1e-9):.0f}", flush=True)
