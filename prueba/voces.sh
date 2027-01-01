C=$1; nproc; mkdir -p salida /tmp/w
pipx install -q uv; UV=~/.local/bin/uv; [ -x $UV ] || UV=/opt/pipx_bin/uv
T='Hola, soy Pedro y autorizo a usar mi voz en los videos. Hoy te cuento por qué tu computador se calienta tanto. Casi siempre es polvo en el ventilador, o la crema térmica que ya se secó. Si lo dejas así, el equipo se pone lento y se apaga solo.'
pipx install -q edge-tts; E=~/.local/bin/edge-tts; [ -x $E ] || E=/opt/pipx_bin/edge-tts
for V in es-CO-GonzaloNeural es-CO-SalomeNeural; do N=${V:6:3}; $E --voice $V --text "$T" --write-media /tmp/w/$N.mp3; ffmpeg -loglevel error -y -i /tmp/w/$N.mp3 -ar 24000 -ac 1 /tmp/w/$N.wav; cp /tmp/w/$N.mp3 salida/$N-original.mp3; done
export T TORCH=https://download.pytorch.org/whl/cpu
$UV venv -q --python 3.11 ~/q; P=~/q/bin/python
$UV pip install -q --python $P torch==2.6.0+cpu torchaudio==2.6.0+cpu --index-url $TORCH
$UV pip install -q --python $P "chatterbox-tts @ git+https://github.com/resemble-ai/chatterbox@cc812d31d4a9b05452a1b906b086f5417a4cbd4a" "setuptools<81" faster-whisper==1.2.1 av==18.1.1 soundfile librosa --extra-index-url $TORCH --index-strategy unsafe-best-match || echo FALLA medir
if [ $C = vox ]; then
  git clone -q --depth 1 https://github.com/tc-mb/llama.cpp-omni.git /tmp/ll; git -C /tmp/ll rev-parse HEAD
  cmake -S /tmp/ll -B /tmp/ll/build -DCMAKE_BUILD_TYPE=Release > /tmp/cm.log 2>&1; cmake --build /tmp/ll/build --target voxcpm2-cli -j4 > /tmp/mk.log 2>&1 || tail -20 /tmp/mk.log
  for f in VoxCPM2-BaseLM-Q8_0.gguf VoxCPM2-Acoustic-F16.gguf; do curl -sLo /tmp/$f https://huggingface.co/DennisHuang648/VoxCPM2-GGUF/resolve/main/$f; done; ls -la /tmp/*.gguf
  /tmp/ll/build/bin/voxcpm2-cli --help 2>&1 | head -40
  G=$P
else
  $UV venv -q --python 3.11 ~/w; G=~/w/bin/python
  $UV pip install -q --python $G torch==2.6.0+cpu torchaudio==2.6.0+cpu --index-url $TORCH
  $UV pip install -q --python $G qwen-tts==0.1.1 soundfile librosa --extra-index-url $TORCH --index-strategy unsafe-best-match
fi
$G prueba/hacer.py $C; $P prueba/medir.py $C
