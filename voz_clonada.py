# Voz clonada gratis para los videos del Gestor de Órdenes. Corre en el computador gratis de GitHub, sin mandar la grabación
# a ninguna empresa. Dos estilos (la persona oye los dos y escoge):
#   colombiana: una voz nativa de Colombia dice el texto y se le cambia el timbre por el de la persona
#               (conversión de voz de Chatterbox, Resemble AI, licencia MIT). Lleva una marca de agua que no se oye.
#   natural:    copia la voz y la forma de hablar con más brillo (VoxCPM2, Apache 2.0, con llama.cpp-omni).
#   imitada:    imita la forma de hablar de la persona, con su propio acento (Qwen3-TTS 0.6B, licencia Apache 2.0).
# Antes de copiarla, "limpiar" quita el ruido y el eco de la grabación del celular y le devuelve el brillo (Resemble Enhance, MIT).
# Uso: python voz_clonada.py grabacion.wav - limpia.wav limpiar
#      python voz_clonada.py muestra.wav textos.json carpeta_salida colombiana|imitada|natural
#   textos.json: ["párrafo 1", …] → carpeta_salida/0.wav, 1.wav, … (24 kHz) y listo.json {parecido, genero}.
import json, os, re, subprocess, sys, time
from pathlib import Path

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
import librosa
import numpy as np
import soundfile as sf
import torch

COLOMBIA = {"hombre": "es-CO-GonzaloNeural", "mujer": "es-CO-SalomeNeural"}

def genero_de(muestra):
    # Por el tono de la grabación: así la voz de base siempre es del mismo tipo, aunque se haya marcado mal en la app.
    y, sr = librosa.load(muestra, sr=16000)
    f0 = librosa.yin(y, fmin=70, fmax=400, sr=sr, frame_length=1024, hop_length=256)
    fuerza = librosa.feature.rms(y=y, frame_length=1024, hop_length=256)[0][: len(f0)]
    tono = float(np.median(f0[: len(fuerza)][fuerza > np.percentile(fuerza, 50)]))
    print(f"[voz] tono medio {tono:.0f} Hz", flush=True)
    return "mujer" if tono > 165 else "hombre"

def colombiana(muestra, textos, salida, genero):
    from huggingface_hub import hf_hub_download
    from chatterbox.models.s3gen import S3GEN_SR, S3Gen
    from chatterbox.models.voice_encoder import VoiceEncoder
    s3 = S3Gen()
    r = s3.load_state_dict(torch.load(hf_hub_download("ResembleAI/chatterbox", "s3gen_v3.pt"), map_location="cpu", weights_only=True), strict=False)
    # El archivo no trae dos tablas fijas (se calculan solas al crear el modelo): se aceptan solo esas.
    raras = [x for x in r.missing_keys if x not in ("tokenizer._mel_filters", "tokenizer.window")] + list(r.unexpected_keys)
    if raras:
        raise RuntimeError("Modelo de voz incompleto: " + ", ".join(raras[:4]))
    s3.eval()
    ve = VoiceEncoder()
    ve.load_state_dict(torch.load(hf_hub_download("ResembleAI/chatterbox", "ve.pt"), map_location="cpu", weights_only=True))
    ve.eval()
    ref, _ = librosa.load(muestra, sr=S3GEN_SR)
    # 10 segundos del centro: al principio casi siempre la voz está fría o hay un ruido.
    ini = min(int(6 * S3GEN_SR), max(0, len(ref) - 10 * S3GEN_SR))
    with torch.inference_mode():
        timbre = s3.embed_ref(ref[ini: ini + 10 * S3GEN_SR], S3GEN_SR, device="cpu")
        for i, texto in enumerate(textos):
            base = salida / f"base{i}.mp3"
            for k in range(4):
                p = subprocess.run([sys.executable, "-m", "edge_tts", "--voice", COLOMBIA[genero], "--rate=+4%", "--text", texto, "--write-media", str(base)], capture_output=True, text=True)
                if p.returncode == 0 and base.exists() and base.stat().st_size > 1000:
                    break
                time.sleep(4 * (k + 1))
            else:
                raise RuntimeError("La voz colombiana de base no respondió: " + p.stderr[-200:])
            a, _ = librosa.load(str(base), sr=16000)
            a, _ = librosa.effects.trim(a, top_db=45)
            fichas, _ = s3.tokenizer(torch.from_numpy(a).float()[None])
            w, _ = s3.inference(speech_tokens=fichas, ref_dict=timbre)
            sf.write(str(salida / f"{i}.wav"), w.squeeze(0).cpu().numpy(), S3GEN_SR)
    return ve

def trozo_de(muestra):
    from faster_whisper import WhisperModel
    # Necesita saber qué dice la grabación: se toma un trozo de hasta 16 s que termine en una frase completa.
    segs = [s for s in WhisperModel("small", device="cpu", compute_type="int8").transcribe(librosa.load(muestra, sr=16000)[0], language="es")[0]]
    if not segs:
        raise RuntimeError("No se entendió la grabación.")
    k = 1 if len(segs) > 2 else 0  # la primera frase (la autorización) se salta si hay más
    ini, fin, dicho = segs[k].start, segs[k].end, segs[k].text.strip()
    for s in segs[k + 1:]:
        if s.end - ini > 16:
            break
        fin, dicho = s.end, dicho + " " + s.text.strip()
    y, sr = librosa.load(muestra, sr=24000)
    return (y[int(max(0, ini - 0.1) * sr): int((fin + 0.15) * sr)], sr), dicho

def natural(muestra, textos, salida):
    casa = Path.home() / ".cache" / "vox"
    ref, dicho = trozo_de(muestra)
    guia = salida / "guia.wav"
    sf.write(str(guia), ref[0], ref[1])
    for i, texto in enumerate(textos):
        esperado, mejor = len(texto) / 14.5, None
        for intento in range(3):
            f = salida / f"toma{i}-{intento}.wav"
            p = subprocess.run([str(casa / "voxcpm2-cli"), "-t", texto, "--prompt-wav", str(guia), "--prompt-text", dicho, "--seed", str(7 + i * 10 + intento), "-o", str(f),
                                str(casa / "VoxCPM2-BaseLM-Q8_0.gguf"), str(casa / "VoxCPM2-Acoustic-F16.gguf")], capture_output=True, text=True, timeout=600)
            if p.returncode or not f.exists():
                continue
            y, sr = librosa.load(str(f), sr=None)
            y, _ = librosa.effects.trim(y, top_db=45)
            seg = len(y) / sr
            falla = max(seg / esperado, esperado / max(0.1, seg))
            if mejor is None or falla < mejor[0]:
                mejor = (falla, y, sr)
            if falla < 1.6:
                break
        if mejor is None:
            raise RuntimeError("La voz natural no salió.")
        sf.write(str(salida / f"{i}.wav"), mejor[1], mejor[2])

def imitada(muestra, textos, salida):
    from qwen_tts import Qwen3TTSModel
    ref, dicho = trozo_de(muestra)
    m = Qwen3TTSModel.from_pretrained("Qwen/Qwen3-TTS-12Hz-0.6B-Base", device_map="cpu", dtype=torch.float32)
    guia = m.create_voice_clone_prompt(ref_audio=ref, ref_text=dicho)
    for i, texto in enumerate(textos):
        esperado, mejor = len(texto) / 14.5, None
        for intento in range(2):
            torch.manual_seed(7 + i * 10 + intento)
            o, sr = m.generate_voice_clone(text=texto, language="Spanish", voice_clone_prompt=guia, max_new_tokens=int(esperado * 12.5 * 2.2) + 40)
            seg = len(o[0]) / sr
            falla = max(seg / esperado, esperado / max(0.1, seg))  # muy largo o muy corto = se enredó
            if mejor is None or falla < mejor[0]:
                mejor = (falla, o[0])
            if falla < 1.7:
                break
        sf.write(str(salida / f"{i}.wav"), mejor[1], sr)

def limpiar(entrada, salida):
    # El paquete trae piezas de entrenamiento que piden "deepspeed" (solo sirve con tarjeta gráfica): aquí no se usan.
    import types
    from unittest.mock import MagicMock
    for n in ("deepspeed", "deepspeed.accelerator", "deepspeed.runtime", "deepspeed.runtime.engine", "deepspeed.runtime.utils"):
        m = types.ModuleType(n)
        m.__getattr__ = lambda _n: MagicMock()
        sys.modules[n] = m
    sys.modules["deepspeed.runtime.engine"].DeepSpeedEngine = type("DeepSpeedEngine", (), {})
    for n in ("celluloid", "ptflops", "tabulate"):
        sys.modules.setdefault(n, MagicMock())
    from huggingface_hub import snapshot_download
    from resemble_enhance.enhancer.inference import enhance
    t0 = time.time()
    modelo = Path(snapshot_download("ResembleAI/resemble-enhance", allow_patterns=["enhancer_stage2/*"])) / "enhancer_stage2"
    y, sr = librosa.load(entrada, sr=None, mono=True)
    torch.manual_seed(7)
    w, sr = enhance(torch.from_numpy(y).float(), sr, "cpu", nfe=32, solver="midpoint", lambd=0.5, tau=0.5, run_dir=modelo)
    w = w.numpy()
    sf.write(salida, w / max(1e-4, np.abs(w).max()) * 0.85, sr)
    print(f"[voz] grabación limpia en {time.time() - t0:.0f} s", flush=True)

def main():
    if sys.argv[4] == "limpiar":
        torch.set_num_threads(os.cpu_count() or 4)
        return limpiar(sys.argv[1], sys.argv[3])
    muestra, textos, salida, estilo = sys.argv[1], json.load(open(sys.argv[2], encoding="utf8")), Path(sys.argv[3]), sys.argv[4]
    salida.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(os.cpu_count() or 4)
    t0, genero, listo = time.time(), genero_de(muestra), {}
    if estilo in ("imitada", "natural"):
        (imitada if estilo == "imitada" else natural)(muestra, textos, salida)
    else:
        ve = colombiana(muestra, textos, salida, genero)
        # La "huella" de la voz: qué tanto se parece a la grabación original (1 = igual).
        def huella(f):
            e = ve.embeds_from_wavs([librosa.load(str(f), sr=16000)[0]], sample_rate=16000).mean(0)
            return e / np.linalg.norm(e)
        o = huella(muestra)
        listo["parecido"] = round(float(np.mean([huella(salida / f"{i}.wav") @ o for i in range(len(textos))])), 3)
    listo.update(genero=genero, tardo=round(time.time() - t0, 1))
    json.dump(listo, open(salida / "listo.json", "w"))
    print(f"[voz] {estilo} {listo}", flush=True)

main()
