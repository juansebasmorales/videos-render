import os, subprocess, sys, time
C, T = sys.argv[1], os.environ["T"]
F = ["¿Sabías que el polvo puede quemar la tarjeta madre de tu computador? Pero ojo, eso no es lo peor.",
     "La semana pasada llegó un portátil que se apagaba cada cinco minutos. ¡Parecía una plancha! Lo abrimos, lo limpiamos y quedó trabajando a la mitad de la temperatura.",
     "Si el tuyo suena como un avión, no lo dejes para después. Escríbenos y te lo revisamos hoy mismo."]
if C != "vox":
    import torch, soundfile as sf
    from qwen_tts import Qwen3TTSModel
    torch.set_num_threads(4); t = time.time()
    m = Qwen3TTSModel.from_pretrained("Qwen/Qwen3-TTS-12Hz-%s-Base" % ("0.6B" if C == "qwen06" else "1.7B"), device_map="cpu", dtype=torch.float32)
    print("CARGA %.0f s" % (time.time() - t), flush=True)
for n in ("Gon", "Sal"):
    ref = f"/tmp/w/{n}.wav"
    if C != "vox": g = m.create_voice_clone_prompt(ref_audio=ref, ref_text=T)
    for modo in (["ref", "todo"] if C == "vox" else ["todo"]):
        t = time.time(); partes = []
        for i, f in enumerate(F):
            o = f"/tmp/w/{C}-{modo}-{n}-{i}.wav"
            if C == "vox":
                r = ["--prompt-wav", ref, "--prompt-text", T] if modo == "todo" else ["-r", ref]
                x = subprocess.run(["/tmp/ll/build/bin/voxcpm2-cli", "-t", f, *r, "--seed", "7", "-o", o, "/tmp/VoxCPM2-BaseLM-Q8_0.gguf", "/tmp/VoxCPM2-Acoustic-F16.gguf"], capture_output=True, text=True, timeout=1500)
                if x.returncode or not os.path.exists(o): print("FALLA", modo, x.returncode, (x.stderr or x.stdout)[-700:], flush=True); break
            else:
                torch.manual_seed(7 + i); a, sr = m.generate_voice_clone(text=f, language="Spanish", voice_clone_prompt=g, max_new_tokens=int(len(f) / 14.5 * 27) + 40); sf.write(o, a[0], sr)
            partes.append(o)
        print(f"HECHO {C} {modo} {n} {time.time()-t:.0f} s", flush=True)
        if len(partes) == 3:
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *sum([["-i", p] for p in partes], []), "-filter_complex", "".join(f"[{i}:a]aresample=48000,apad=pad_dur=0.4[a{i}];" for i in range(3)) + "[a0][a1][a2]concat=n=3:v=0:a=1,loudnorm=I=-16:TP=-1.5", "-ar", "48000", "-b:a", "160k", f"salida/{n}-{C}-{modo}.mp3"], check=True)
