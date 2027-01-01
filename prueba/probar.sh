set -x
pipx install -q uv; UV=~/.local/bin/uv; [ -x $UV ] || UV=/opt/pipx_bin/uv
$UV venv -q --python 3.11 ~/c; P=~/c/bin/python; C=https://download.pytorch.org/whl/cpu
$UV pip install -q --python $P torch==2.6.0+cpu torchaudio==2.6.0+cpu --index-url $C
$UV pip install -q --python $P "chatterbox-tts @ git+https://github.com/resemble-ai/chatterbox@cc812d31d4a9b05452a1b906b086f5417a4cbd4a" soundfile "setuptools<81" edge-tts resampy rich matplotlib pandas omegaconf scipy tqdm --extra-index-url $C --index-strategy unsafe-best-match
$UV pip install -q --no-deps --python $P resemble-enhance==0.0.1 || echo FALLO_INSTALAR
set +x
T='Hola, soy Pedro y autorizo a usar mi voz en los videos. Hoy te cuento por qué tu computador se calienta tanto. Casi siempre es polvo en el ventilador, o la crema térmica que ya se secó. Si lo dejas así, el equipo se pone lento, se apaga solo y se puede dañar la tarjeta madre. ¿Cada cuánto hay que limpiarlo? Yo recomiendo una vez al año. Tráelo, lo revisamos y te decimos la verdad de lo que tiene. ¡Te esperamos!'
mkdir -p salida /tmp/w
for V in es-VE-SebastianNeural es-PE-CamilaNeural; do
  N=${V:6:3}
  $P -m edge_tts --voice $V --text "$T" --write-media /tmp/w/$N.mp3
  ffmpeg -loglevel error -y -i /tmp/w/$N.mp3 -ar 48000 -ac 1 /tmp/w/$N-limpio.wav
  ffmpeg -loglevel error -y -i /tmp/w/$N-limpio.wav -f lavfi -i "anoisesrc=color=brown:r=48000:a=0.05" -filter_complex "[0:a]aecho=0.8:0.6:23|41|67:0.35|0.25|0.18,acompressor=threshold=0.05:ratio=8:attack=5:release=60:makeup=4,lowpass=f=6500[v];[v][1:a]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.9" -c:a libopus -b:a 24k /tmp/w/$N-cel.webm
  ffmpeg -loglevel error -y -i /tmp/w/$N-cel.webm -ar 48000 /tmp/w/$N-cel.wav
  ffmpeg -loglevel error -y -i /tmp/w/$N-cel.webm -af highpass=f=70,afftdn=nf=-28,silenceremove=start_periods=1:start_threshold=-42dB,loudnorm=I=-18:TP=-2:LRA=9 -ar 24000 -ac 1 /tmp/w/$N-hoy.wav
done
$P prueba/medir.py
