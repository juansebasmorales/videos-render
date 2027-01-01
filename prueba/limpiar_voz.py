# Limpia una grabación de celular antes de copiar la voz: quita ruido y eco, y reconstruye el brillo que el celular pierde.
# Resemble Enhance (Resemble AI, licencia MIT), en el computador gratis de GitHub. Uso: python limpiar_voz.py entrada.wav salida.wav
import sys, time, types
from pathlib import Path
from unittest.mock import MagicMock

# El paquete trae piezas de entrenamiento que piden "deepspeed" (solo sirve con tarjeta gráfica): aquí no se usan.
for n in ("deepspeed", "deepspeed.accelerator", "deepspeed.runtime", "deepspeed.runtime.engine", "deepspeed.runtime.utils"):
    m = types.ModuleType(n)
    m.__getattr__ = lambda _n: MagicMock()
    sys.modules[n] = m
sys.modules["deepspeed.runtime.engine"].DeepSpeedEngine = type("DeepSpeedEngine", (), {})
for n in ("matplotlib", "matplotlib.pyplot", "pandas", "celluloid", "ptflops", "tabulate"):
    try:
        __import__(n)
    except ImportError:
        sys.modules[n] = MagicMock()

import librosa
import numpy as np
import soundfile as sf
import torch
from huggingface_hub import snapshot_download

def limpiar(entrada, salida, lambd=0.9, tau=0.5, nfe=32):
    from resemble_enhance.enhancer.inference import denoise, enhance
    cual = Path(snapshot_download("ResembleAI/resemble-enhance", allow_patterns=["enhancer_stage2/*"])) / "enhancer_stage2"
    y, sr = librosa.load(entrada, sr=None, mono=True)
    torch.manual_seed(7)
    x = torch.from_numpy(y).float()
    w, sr2 = denoise(x, sr, "cpu", run_dir=cual) if nfe == 0 else enhance(x, sr, "cpu", nfe=nfe, solver="midpoint", lambd=lambd, tau=tau, run_dir=cual)
    w = w.numpy()
    sf.write(salida, w / max(1e-4, np.abs(w).max()) * 0.85, sr2)

if __name__ == "__main__":
    t0 = time.time()
    torch.set_num_threads(4)
    limpiar(sys.argv[1], sys.argv[2])
    print(f"[voz] limpia en {time.time() - t0:.0f} s", flush=True)
