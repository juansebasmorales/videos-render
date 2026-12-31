# Voz clonada gratis para los videos del Gestor de Órdenes (Chatterbox Multilingual V3, español de Latinoamérica,
# licencia MIT, de Resemble AI). Corre en el computador gratis de GitHub, sin mandar la voz a ninguna empresa.
# Uso: python voz_clonada.py muestra.wav textos.json carpeta_salida
#   textos.json: ["párrafo 1", "párrafo 2", …] → carpeta_salida/0.wav, 1.wav, … (24 kHz) y listo.json con los tiempos.
# El modelo le pone a cada audio una marca de agua que no se oye (dice que es una voz hecha con IA).
import json, os, re, sys, time
from pathlib import Path

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
import torch
import soundfile as sf
from huggingface_hub import hf_hub_download

BASE, LATAM = "ResembleAI/chatterbox", "ResembleAI/Chatterbox-Multilingual-es-mx-latam"

def carpeta_modelo():
    d = Path.home() / "voz-modelo"
    d.mkdir(exist_ok=True)
    for repo, archivo, nombre in [(BASE, "ve.pt", "ve.pt"), (BASE, "Cangjie5_TC.json", "Cangjie5_TC.json"),
                                  (LATAM, "t3_es_mx_latam.safetensors", "t3_es_mx_latam.safetensors"),
                                  (LATAM, "s3gen_v3.pt", "s3gen.pt"),
                                  (LATAM, "grapheme_mtl_merged_expanded_v1.json", "grapheme_mtl_merged_expanded_v1.json")]:
        f = hf_hub_download(repo_id=repo, filename=archivo)
        if not (d / nombre).exists():
            (d / nombre).symlink_to(f)
    return d

def trozos(t, maximo=220):
    # El modelo lee mejor frases cortas: se corta en los puntos y, si hace falta, en las comas.
    out = []
    for frase in re.split(r"(?<=[.!?…])\s+", t.strip()):
        while len(frase) > maximo:
            k = frase.rfind(",", 40, maximo)
            k = k + 1 if k > 0 else frase.rfind(" ", 0, maximo)
            if k <= 0:
                k = maximo
            out.append(frase[:k].strip()); frase = frase[k:].strip()
        if not frase:
            continue
        if out and len(out[-1]) + len(frase) < 90:
            out[-1] += " " + frase
        else:
            out.append(frase)
    return out

def main():
    muestra, textos, salida = sys.argv[1], json.load(open(sys.argv[2], encoding="utf8")), Path(sys.argv[3])
    salida.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(os.cpu_count() or 4)
    t0 = time.time()
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    from chatterbox.models.s3gen import S3Gen
    import librosa
    # El archivo V3 no trae dos tablas fijas del "oído" (se calculan solas al crear el modelo): se aceptan solo esas.
    cargar = S3Gen.load_state_dict
    def cargar_v3(self, estado, strict=True, **k):
        r = cargar(self, estado, strict=False, **k)
        raras = [x for x in r.missing_keys if x not in ("tokenizer._mel_filters", "tokenizer.window")] + list(r.unexpected_keys)
        if raras:
            raise RuntimeError("Modelo de voz incompleto: " + ", ".join(raras[:4]))
        return r
    S3Gen.load_state_dict = cargar_v3
    m = ChatterboxMultilingualTTS.from_local(carpeta_modelo(), "cpu", t3_model="t3_es_mx_latam.safetensors")
    m.prepare_conditionals(muestra, exaggeration=0.55)
    # La "huella" de la voz: sirve para medir cuánto se parece cada toma a la grabación original (1 = igual).
    def huella(w16):
        e = torch.from_numpy(m.ve.embeds_from_wavs([w16], sample_rate=16000)).mean(0)
        return e / e.norm()
    original = huella(librosa.load(muestra, sr=16000)[0])
    carga = time.time() - t0
    print(f"[voz] modelo listo en {carga:.0f} s", flush=True)
    info, parecidos = [], []
    for i, texto in enumerate(textos):
        t1, partes = time.time(), []
        for tr in trozos(texto):
            mejor = None
            for intento in range(3):
                torch.manual_seed(7 + i * 10 + intento)
                w = m.generate(tr, language_id="es", exaggeration=0.55, cfg_weight=0.4, temperature=0.7).squeeze(0)
                seg = w.shape[-1] / m.sr
                # Señal de que se enredó: demasiado largo o demasiado corto para lo que dice.
                esperado = len(tr) / 14.5
                falla = max(seg / esperado, esperado / max(0.1, seg))
                igual = float(huella(librosa.resample(w.numpy(), orig_sr=m.sr, target_sr=16000)) @ original)
                nota = igual - max(0, falla - 1.6) * 0.5
                if mejor is None or nota > mejor[0]:
                    mejor = (nota, w, igual)
                if falla < 1.6 and igual > 0.85:
                    break
            partes += [mejor[1], torch.zeros(int(m.sr * 0.18))]
            parecidos.append(mejor[2])
        w = torch.cat(partes[:-1])
        sf.write(str(salida / f"{i}.wav"), w.numpy(), m.sr)
        info.append({"i": i, "dur": round(w.shape[-1] / m.sr, 2), "tardo": round(time.time() - t1, 1)})
        print(f"[voz] {info[-1]}", flush=True)
    json.dump({"carga": round(carga, 1), "partes": info, "parecido": round(sum(parecidos) / max(1, len(parecidos)), 3)}, open(salida / "listo.json", "w"))

main()
