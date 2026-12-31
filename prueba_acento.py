# Prueba temporal: compara maneras gratis de clonar conservando el acento. Solo voces sintéticas.
import subprocess, time, sys, json
from pathlib import Path
import numpy as np, torch, librosa, soundfile as sf
P = sys.executable; Path('sal').mkdir(exist_ok=True)
REF = 'Hola, soy técnico de computadores en Cali. Llevo varios años reparando portátiles, consolas y tarjetas madre. Hoy les voy a contar cómo cuidar su equipo para que dure mucho más tiempo, sin gastar de más.'
TXT = ['¿Tu portátil se calienta y se apaga solo? Ojo, casi siempre es polvo en el ventilador.', 'Lo abrimos, lo limpiamos y le cambiamos la pasta térmica. Queda como nuevo.']
def edge(t, voz, f):
    subprocess.run([P, '-m', 'edge_tts', '--voice', voz, '--text', t, '--write-media', f + '.mp3'], check=True)
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', f + '.mp3', '-ar', '24000', '-ac', '1', f + '.wav'], check=True); return f + '.wav'
ref = edge(REF, 'es-VE-SebastianNeural', 'sal/ref')
torch.set_num_threads(4); info = {}
modo = sys.argv[1]
if modo == 'chatter':
    from huggingface_hub import hf_hub_download
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    from chatterbox.models.s3gen import S3Gen
    c = S3Gen.load_state_dict
    S3Gen.load_state_dict = lambda self, e, strict=True, **k: c(self, e, strict=False, **k)
    B, L = 'ResembleAI/chatterbox', 'ResembleAI/Chatterbox-Multilingual-es-mx-latam'
    d = Path.home() / 'mod'; d.mkdir(exist_ok=True)
    from huggingface_hub import list_repo_files
    fs = list_repo_files(B); print('archivos', [f for f in fs if f.endswith(('.pt', '.safetensors', '.json'))])
    v3 = next(f for f in fs if 'v3' in f and f.startswith('t3') )
    for repo, a, n in [(B, 've.pt', 've.pt'), (B, 'Cangjie5_TC.json', 'Cangjie5_TC.json'), (B, v3, v3), (L, 's3gen_v3.pt', 's3gen.pt'), (L, 'grapheme_mtl_merged_expanded_v1.json', 'grapheme_mtl_merged_expanded_v1.json')]:
        (d / n).unlink(missing_ok=True); (d / n).symlink_to(hf_hub_download(repo, a))
    m = ChatterboxMultilingualTTS.from_local(d, 'cpu', t3_model=v3)
    m.prepare_conditionals(ref, exaggeration=0.5)
    for cfg in (0.5, 0.8):
        t = time.time(); w = [m.generate(x, language_id='es', cfg_weight=cfg, temperature=0.7).squeeze(0).numpy() for x in TXT]
        sf.write(f'sal/v3_cfg{cfg}.wav', np.concatenate(w), m.sr); print('v3', cfg, round(time.time() - t, 1), flush=True)
    for i, x in enumerate(TXT): edge(x, 'es-CO-GonzaloNeural', f'sal/co{i}')
    t = time.time(); w = []
    with torch.inference_mode():
        for i in range(2):
            a = torch.from_numpy(librosa.load(f'sal/co{i}.wav', sr=16000)[0]).float()[None]
            tk, _ = m.s3gen.tokenizer(a)
            o, _ = m.s3gen.inference(speech_tokens=tk, ref_dict=m.conds.gen); w.append(o.squeeze(0).numpy())
    sf.write('sal/conversion.wav', np.concatenate(w), m.sr); print('conversion', round(time.time() - t, 1), flush=True)
    from chatterbox.models.voice_encoder import VoiceEncoder
    e = lambda f: (lambda v: v / np.linalg.norm(v))(m.ve.embeds_from_wavs([librosa.load(f, sr=16000)[0]], sample_rate=16000).mean(0))
    r = e('sal/ref.wav')
    from faster_whisper import WhisperModel
    wm = WhisperModel('small', device='cpu', compute_type='int8')
    for f in sorted(Path('sal').glob('*.wav')): print('MEDIDA', f.name, 'parecido', round(float(e(f) @ r), 3), '|', ' '.join(s.text for s in wm.transcribe(str(f), language='es')[0])[:200], flush=True)
else:
    from qwen_tts import Qwen3TTSModel
    t = time.time(); m = Qwen3TTSModel.from_pretrained('Qwen/Qwen3-TTS-12Hz-0.6B-Base', device_map='cpu', dtype=torch.float32); print('qwen carga', round(time.time() - t, 1), flush=True)
    t = time.time(); w = []
    for x in TXT:
        o, sr = m.generate_voice_clone(text=x, language='Spanish', ref_audio=ref, ref_text=REF); w.append(o[0])
    sf.write('sal/qwen.wav', np.concatenate(w), sr); print('qwen', round(time.time() - t, 1), 'dur', round(sum(len(x) for x in w) / sr, 1), flush=True)
