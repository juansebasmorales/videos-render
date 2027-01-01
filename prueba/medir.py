import sys, time, subprocess, json
sys.path.insert(0, "prueba")
import limpiar_voz as L, librosa, numpy as np, torch, shutil
torch.set_num_threads(4)
from huggingface_hub import hf_hub_download
from chatterbox.models.voice_encoder import VoiceEncoder
ve = VoiceEncoder(); ve.load_state_dict(torch.load(hf_hub_download("ResembleAI/chatterbox", "ve.pt"), map_location="cpu", weights_only=True)); ve.eval()
def h(f):
    e = ve.embeds_from_wavs([librosa.load(f, sr=16000)[0]], sample_rate=16000).mean(0); return e / np.linalg.norm(e)
def ver(nombre, f, o):
    y, sr = librosa.load(f, sr=44100); S = np.abs(librosa.stft(y, n_fft=2048)) ** 2; e = S.sum(0); v = e > np.percentile(e, 60); q = e <= np.percentile(e, 8)
    fr = librosa.fft_frequencies(sr=44100, n_fft=2048); b = lambda a, c: 10 * np.log10(S[(fr >= a) & (fr < c)][:, v].sum() / S[:, v].sum() + 1e-9)
    print(f"MED {nombre}: parecido {float(h(f) @ o):.3f} brillo4-8k {b(4000,8000):.1f} 8-14k {b(8000,14000):.1f} ruido {10*np.log10(e[q].mean()/e[v].mean()+1e-9):.1f} dur {len(y)/sr:.1f}", flush=True)
for n in ("Seb", "Cam"):
    d = f"/tmp/w/{n}"; o = h(d + "-limpio.wav")
    for k in ("limpio", "cel", "hoy"): ver(f"{n} {k}", f"{d}-{k}.wav", o)
    for k, a in {"ruido": dict(nfe=0), "r5": dict(lambd=0.5), "r9": dict(lambd=0.9), "r1": dict(lambd=0.1)}.items():
        t = time.time()
        try: L.limpiar(d + "-cel.wav", f"{d}-{k}.wav", **a); ver(f"{n} {k} ({time.time()-t:.0f}s)", f"{d}-{k}.wav", o)
        except Exception as e: import traceback; traceback.print_exc(); print("FALLA", k, repr(e)[:300], flush=True)
    json.dump(["¿Tu computador se calienta, se apaga solo o está muy lento? Tráelo y lo revisamos hoy mismo."], open("/tmp/t.json", "w"))
    for k in ("limpio", "hoy", "r9", "r5", "r1", "ruido"):
        try:
            subprocess.run([sys.executable, "prueba/voz_clonada.py", f"{d}-{k}.wav", "/tmp/t.json", f"/tmp/c{n}{k}", "colombiana"], check=True, capture_output=True); ver(f"{n} CLON desde {k}", f"/tmp/c{n}{k}/0.wav", o)
        except subprocess.CalledProcessError as e: print("FALLA clon", k, e.stderr[-300:])
