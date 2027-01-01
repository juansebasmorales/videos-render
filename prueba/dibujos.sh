nproc; free -g | head -2; lscpu | grep -E "Model name|avx512" | cut -c1-80
mkdir -p /tmp/m /tmp/sd salida; cd /tmp/sd
U=$(curl -s https://api.github.com/repos/leejet/stable-diffusion.cpp/releases/latest | grep -oE 'https://[^"]*[Ll]inux[^"]*x86_64[^"]*\.zip' | grep -viE 'vulkan|rocm|cuda' | head -1); echo "BIN $U"
curl -sLo s.zip "$U"; unzip -qo s.zip; SD=$(find . -name 'sd-cli' | head -1); chmod +x $SD; export LD_LIBRARY_PATH=$(dirname $(realpath $SD))
H=https://huggingface.co/manishdashsharma/flux2-klein-4b-gguf/resolve/main; cd /tmp/m; S=$SECONDS
for f in flux-2-klein-4b-q4_0.gguf Qwen3-4B-Q4_K_S.gguf flux2-vae.safetensors; do curl -sLO $H/$f; done; ls -la; echo "BAJAR $((SECONDS-S)) s"
cd /tmp/sd; O=$GITHUB_WORKSPACE/salida; M="--diffusion-model /tmp/m/flux-2-klein-4b-q4_0.gguf --llm /tmp/m/Qwen3-4B-Q4_K_S.gguf --vae /tmp/m/flux2-vae.safetensors --cfg-scale 1.0 --steps 4 --diffusion-fa -t $(nproc)"
E1="Modern clean 2D cartoon illustration, flat vivid colors, bold smooth outlines, soft shading, professional explainer video style, no text."
P="a friendly young computer repair technician, dark blue uniform polo shirt and cap, short black hair, smiling"
f() { S=$SECONDS; timeout 900 $SD $M "${@:2}" -o $O/$1.png > /tmp/$1.log 2>&1; echo "$1: $((SECONDS-S)) s, sale $?"; grep -iE "error|sampling completed|generate_image completed|unknown" /tmp/$1.log | tail -4; }
f a -W 576 -H 1024 -s 7 -p "$E1 Medium shot: $P, cleaning thick grey dust from the fan of an open laptop with a small brush on a workbench. Clean empty background at the top."
f b -W 448 -H 800 -s 7 -p "$E1 Medium shot: $P, cleaning thick grey dust from the fan of an open laptop with a small brush on a workbench. Clean empty background at the top."
f c -W 448 -H 800 -s 8 -r $O/b.png -p "$E1 Keep the same character and drawing style. New scene: the same technician full body, standing beside a giant alarm clock, worried, pointing at a turtle carrying a hard drive on its shell."
f d -W 448 -H 800 -s 9 -p "Ilustración vertical, estilo dibujo animado 2D moderno y limpio, colores vivos, contornos suaves. Un portátil muy caliente que echa humo y llamas, con cara triste, sobre un escritorio de oficina. Sin letras ni números."
f e -W 448 -H 800 -s 10 -p "$E1 Close up of a laptop motherboard with a burned chip glowing red, a magnifying glass over it, tweezers. No people."
