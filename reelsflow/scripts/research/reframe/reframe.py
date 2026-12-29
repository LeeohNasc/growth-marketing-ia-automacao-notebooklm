"""
PROTÓTIPO ISOLADO (V4 2.5) — detecção e acompanhamento de rostos para reenquadramento 16:9 → 9:16.
NÃO integrado ao produto. Roda só localmente, fora do app, sem rede e sem custo.

Uso:  python reframe.py VIDEO --model yunet.onnx [--fps 5] [--json saida.json]
Saída: caminho do recorte (x central normalizado por tempo), métricas de desempenho e memória.

Pipeline:
 1. amostra quadros a --fps (padrão 5/s) reduzidos a 320 px de largura (custo ∝ pixels);
 2. detecta rostos (YuNet via OpenCV, ~230 KB);
 3. escolhe o alvo: rosto mais próximo do alvo anterior (continuidade), senão o maior;
 4. suaviza (zona morta + limite de velocidade) para não "tremer";
 5. sem rosto por > hold_s: volta devagar ao centro (fallback seguro = recorte central atual do produto).
"""
from __future__ import annotations

import argparse
import json
import resource
import sys
import time
from dataclasses import dataclass, field


@dataclass
class Smooth:
    """Suavização do centro do recorte (frações 0..1 da largura do quadro de origem)."""
    dead_zone: float = 0.04      # ignora deslocamentos menores (rosto que mexe pouco)
    max_speed: float = 0.35      # fração da largura por segundo (pan máximo)
    hold_s: float = 1.0          # mantém a última posição sem rosto por este tempo
    x: float = 0.5
    last_seen: float = -1e9
    path: list = field(default_factory=list)

    def step(self, t: float, dt: float, target: float | None) -> float:
        if target is None:
            target = self.x if t - self.last_seen <= self.hold_s else 0.5
        else:
            self.last_seen = t
        if not self.path:
            self.x = target  # primeiro quadro: começa já no alvo (sem pan inicial vindo do centro)
            self.path.append((round(t, 3), round(self.x, 4)))
            return self.x
        d = target - self.x
        if abs(d) > self.dead_zone:
            lim = self.max_speed * dt
            self.x += max(-lim, min(lim, d))
        self.path.append((round(t, 3), round(self.x, 4)))
        return self.x


def pick_target(faces: list[tuple[float, float, float, float, float]], prev: float | None) -> float | None:
    """faces: (cx, cy, w, h, score) normalizados. Continuidade > tamanho."""
    if not faces:
        return None
    if prev is not None:
        near = min(faces, key=lambda f: abs(f[0] - prev))
        if abs(near[0] - prev) < 0.15:
            return near[0]
    return max(faces, key=lambda f: f[2] * f[3])[0]


def crop_bounds(cx: float, src_w: int, src_h: int, out_aspect: float = 9 / 16) -> tuple[int, int]:
    """Janela 9:16 de altura total; x limitado às bordas (nunca sai do quadro)."""
    w = min(src_w, round(src_h * out_aspect))
    x0 = round(cx * src_w - w / 2)
    return max(0, min(src_w - w, x0)), w


def run(video: str, model: str, fps: float, score: float = 0.7) -> dict:
    import cv2  # noqa: PLC0415 — dependência só do protótipo

    cap = cv2.VideoCapture(video)
    if not cap.isOpened():
        raise SystemExit(f"não abriu {video}")
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 30
    W = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    H = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    step = max(1, round(src_fps / fps))
    sw = 320
    sh = max(1, round(H * sw / W))
    det = cv2.FaceDetectorYN.create(model, "", (sw, sh), score, 0.3, 50)
    sm = Smooth()
    prev = None
    det_ms: list[float] = []
    frames_with_face = 0
    i = 0
    t_prev = 0.0
    t0 = time.perf_counter()
    while True:
        ok = cap.grab()
        if not ok:
            break
        if i % step == 0:
            ok, frame = cap.retrieve()
            if not ok:
                break
            t = i / src_fps
            small = cv2.resize(frame, (sw, sh), interpolation=cv2.INTER_AREA)
            a = time.perf_counter()
            _, out = det.detect(small)
            det_ms.append((time.perf_counter() - a) * 1000)
            faces = [] if out is None else [((f[0] + f[2] / 2) / sw, (f[1] + f[3] / 2) / sh, f[2] / sw, f[3] / sh, float(f[14])) for f in out]
            if faces:
                frames_with_face += 1
            tgt = pick_target(faces, prev)
            prev = tgt if tgt is not None else prev
            sm.step(t, t - t_prev if sm.path else 0.0, tgt)
            t_prev = t
        i += 1
    wall = time.perf_counter() - t0
    det_ms.sort()
    k = len(det_ms)
    return {
        "video": {"w": W, "h": H, "fps": round(src_fps, 2), "frames": n, "duration_s": round(n / src_fps, 2)},
        "sample_fps": fps,
        "samples": k,
        "frames_with_face": frames_with_face,
        "detect_ms": {"p50": round(det_ms[k // 2], 2), "p95": round(det_ms[min(k - 1, int(k * 0.95))], 2), "max": round(det_ms[-1], 2)} if k else None,
        "wall_s": round(wall, 2),
        "realtime_factor": round((n / src_fps) / wall, 1) if wall else None,
        "max_rss_mb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1),
        "crop_w": crop_bounds(0.5, W, H)[1],
        "path": sm.path,
    }


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--model", required=True)
    ap.add_argument("--fps", type=float, default=5)
    ap.add_argument("--json")
    a = ap.parse_args()
    r = run(a.video, a.model, a.fps)
    s = json.dumps(r, ensure_ascii=False)
    if a.json:
        open(a.json, "w").write(s)
    print(json.dumps({k: v for k, v in r.items() if k != "path"}, ensure_ascii=False, indent=1))
    sys.exit(0)
