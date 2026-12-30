#!/usr/bin/env python3
"""
Zellon AI — efeitos sonoros ORIGINAIS da Creative Library V2.

Cada efeito é sintetizado do zero (osciladores, ruído e envelopes) por este script, com semente fixa:
o resultado é determinístico e não contém nenhuma amostra de terceiros. Licença: CC0 1.0 (domínio público),
de autoria da operação Zellon AI. Saída: WAV PCM 16 bits, mono, 48 kHz (mesma taxa da mistura do Studio).

Uso:  python3 scripts/creative/generate_sfx.py apps/web/public/sfx
"""
import json
import sys
import wave
from pathlib import Path

import numpy as np

SR = 48_000
rng = np.random.default_rng(20261229)


def t(d):
    return np.arange(int(SR * d)) / SR


def env(n, a=0.005, r=0.1, curve=4.0):
    """ataque linear + decaimento exponencial até o fim"""
    x = np.arange(n) / SR
    att = np.clip(x / max(a, 1e-4), 0, 1)
    dec = np.exp(-curve * np.clip(x - a, 0, None) / max(r, 1e-4))
    return att * dec


def fade_tail(y, ms=8):
    k = min(len(y), int(SR * ms / 1000))
    y[-k:] *= np.linspace(1, 0, k)
    return y


def noise(n):
    return rng.standard_normal(n)


def lowpass(x, cutoff):
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i, v in enumerate(x):
        acc = (1 - a) * v + a * acc
        y[i] = acc
    return y


def highpass(x, cutoff):
    return x - lowpass(x, cutoff)


def sweep(f0, f1, d, shape="exp"):
    tt = t(d)
    f = f0 * (f1 / f0) ** (tt / d) if shape == "exp" else f0 + (f1 - f0) * tt / d
    return np.sin(2 * np.pi * np.cumsum(f) / SR)


def tone(f, d, harm=(1.0,)):
    tt = t(d)
    return sum(a * np.sin(2 * np.pi * f * (k + 1) * tt) for k, a in enumerate(harm))


def mix(*parts):
    n = max(len(p) for p in parts)
    out = np.zeros(n)
    for p in parts:
        out[: len(p)] += p
    return out


def at(y, s):
    return np.concatenate([np.zeros(int(SR * s)), y])


def norm(y, peak=0.89):
    m = np.max(np.abs(y)) or 1
    return fade_tail(y / m * peak)


def _click_v2():
    d = 0.06
    return norm(highpass(noise(int(SR * d)), 2000) * env(int(SR * d), 0.0005, 0.012) + tone(2400, d) * env(int(SR * d), 0.0005, 0.01) * 0.5)


def soft_transition():
    d = 0.9
    n = int(SR * d)
    sh = np.sin(np.pi * np.arange(n) / n) ** 2
    return norm(lowpass(noise(n), 1800) * sh * 0.8 + sweep(300, 900, d) * sh * 0.15, 0.6)


def impact():
    d = 0.9
    n = int(SR * d)
    body = sweep(120, 38, d) * env(n, 0.002, 0.35)
    hit = lowpass(noise(n), 3000) * env(n, 0.0005, 0.05)
    return norm(np.tanh(2.5 * (body + 0.6 * hit)))


def pop():
    d = 0.12
    n = int(SR * d)
    return norm(sweep(900, 220, d) * env(n, 0.001, 0.05))


def notification():
    a = tone(880, 0.18, (1, 0.3, 0.1)) * env(int(SR * 0.18), 0.003, 0.09)
    b = tone(1318.5, 0.32, (1, 0.3, 0.1)) * env(int(SR * 0.32), 0.003, 0.16)
    return norm(mix(a, at(b, 0.11)), 0.75)


def whoosh():
    d = 0.7
    n = int(SR * d)
    sh = np.sin(np.pi * (np.arange(n) / n) ** 0.8) ** 3
    x = noise(n)
    lo = lowpass(x, 600)
    hi = highpass(lowpass(x, 5000), 900)
    ramp = np.arange(n) / n
    return norm((lo * (1 - ramp) + hi * ramp) * sh, 0.8)


def _typing_v2():
    out = np.zeros(int(SR * 1.2))
    times = np.cumsum(rng.uniform(0.07, 0.15, 10))
    for s in times:
        if s > 1.1:
            break
        n = int(SR * 0.03)
        k = highpass(noise(n), 1500) * env(n, 0.0003, 0.008) * rng.uniform(0.6, 1)
        i = int(SR * s)
        out[i : i + n] += k
    return norm(out, 0.7)


def beat():
    d = 0.45
    n = int(SR * d)
    kick = sweep(150, 45, 0.12)
    kick = np.concatenate([kick, np.zeros(n - len(kick))]) * env(n, 0.001, 0.25)
    return norm(np.tanh(2 * kick))


def _applause_v2():
    d = 2.2
    out = np.zeros(int(SR * d))
    for _ in range(900):
        s = rng.uniform(0, d - 0.03)
        n = int(SR * 0.012)
        c = lowpass(highpass(noise(n), 700), 6000) * env(n, 0.0004, 0.004)
        i = int(SR * s)
        out[i : i + n] += c * rng.uniform(0.3, 1)
    n = len(out)
    sh = np.minimum(1, np.arange(n) / (0.25 * SR)) * np.minimum(1, (n - np.arange(n)) / (0.6 * SR))
    return norm(out * sh, 0.7)


def suspense():
    d = 2.0
    n = int(SR * d)
    tt = t(d)
    drone = np.sin(2 * np.pi * 55 * tt) + 0.5 * np.sin(2 * np.pi * 58.3 * tt) + 0.25 * np.sin(2 * np.pi * 110.2 * tt)
    swell = np.minimum(1, tt / 1.2) * np.minimum(1, (d - tt) / 0.3)
    return norm(drone * swell + 0.1 * lowpass(noise(n), 400) * swell, 0.75)


def laugh():
    # risada estilizada (sintética, sem voz real): sílabas "ha" com formantes simples e vibrato descendente
    out = np.zeros(int(SR * 1.3))
    for k in range(6):
        s = 0.05 + k * 0.19
        d = 0.14
        n = int(SR * d)
        f0 = 260 - k * 12
        tt = t(d)
        src = np.sign(np.sin(2 * np.pi * f0 * tt)) * 0.5 + 0.3 * noise(n)
        form = lowpass(highpass(src, 500), 1400)
        y = form * np.sin(np.pi * np.arange(n) / n) ** 1.5
        i = int(SR * s)
        out[i : i + n] += y * (1 - k * 0.08)
    return norm(out, 0.65)


def success():
    notes = [523.25, 659.25, 783.99, 1046.5]
    parts = [at(tone(f, 0.4, (1, 0.35, 0.12)) * env(int(SR * 0.4), 0.004, 0.18), i * 0.09) for i, f in enumerate(notes)]
    return norm(mix(*parts), 0.75)


def sparkle():
    out = np.zeros(int(SR * 1.0))
    for i in range(9):
        f = rng.uniform(2500, 6000)
        s = i * 0.07 + rng.uniform(0, 0.03)
        y = tone(f, 0.25) * env(int(SR * 0.25), 0.001, 0.08)
        j = int(SR * s)
        out[j : j + len(y)] += y * rng.uniform(0.4, 1)
    return norm(out, 0.6)


def percussion():
    out = np.zeros(int(SR * 1.0))
    for s, kind in [(0, "lo"), (0.25, "hi"), (0.375, "hi"), (0.5, "lo"), (0.75, "hi")]:
        n = int(SR * 0.2)
        if kind == "lo":
            y = sweep(220, 90, 0.2) * env(n, 0.001, 0.09)
        else:
            y = (tone(420, 0.2) * 0.6 + highpass(noise(n), 2000) * 0.4) * env(n, 0.001, 0.05)
        i = int(SR * s)
        out[i : i + n] += y
    return norm(out, 0.8)


def digital():
    d = 0.5
    n = int(SR * d)
    tt = t(d)
    f = 400 + 900 * (np.floor(tt * 24) % 5) / 4
    sq = np.sign(np.sin(2 * np.pi * np.cumsum(f) / SR))
    crushed = np.round(sq * env(n, 0.002, 0.3) * 6) / 6
    return norm(lowpass(crushed, 6000), 0.55)


def slide():
    d = 0.45
    n = int(SR * d)
    sh = np.sin(np.pi * np.arange(n) / n) ** 2
    return norm(highpass(lowpass(noise(n), 3500), 500) * sh * 0.8 + sweep(600, 1400, d) * sh * 0.1, 0.6)


def reveal():
    d = 1.4
    n = int(SR * d)
    tt = t(d)
    rise = sweep(200, 1600, 1.2)
    rise = np.concatenate([rise, np.zeros(n - len(rise))]) * np.minimum(1, tt / 1.1) * (tt < 1.2)
    chord = mix(*[tone(f, 0.5) * env(int(SR * 0.5), 0.003, 0.25) for f in (523.25, 659.25, 783.99)])
    return norm(mix(0.35 * rise + 0.25 * lowpass(noise(n), 2500) * np.minimum(1, tt / 1.2) * (tt < 1.2), at(chord, 1.2)), 0.75)


def bell():
    d = 1.6
    n = int(SR * d)
    partials = [(1, 1.0), (2.76, 0.5), (5.4, 0.25), (8.93, 0.12)]
    y = sum(a * np.sin(2 * np.pi * 660 * r * t(d)) * env(n, 0.002, 0.5 / r**0.3) for r, a in partials)
    return norm(y, 0.7)


def tick_tock():
    out = np.zeros(int(SR * 2.0))
    for i in range(4):
        f = 2000 if i % 2 == 0 else 1500
        n = int(SR * 0.04)
        y = (tone(f, 0.04) * 0.6 + highpass(noise(n), 3000) * 0.4) * env(n, 0.0003, 0.01)
        j = int(SR * i * 0.5)
        out[j : j + n] += y
    return norm(out, 0.7)


def cinematic_impact():
    d = 2.2
    n = int(SR * d)
    boom = sweep(90, 30, d) * env(n, 0.003, 0.9, 3)
    hit = lowpass(noise(n), 2500) * env(n, 0.001, 0.12)
    tail = lowpass(noise(n), 300) * env(n, 0.05, 1.2, 3) * 0.4
    return norm(np.tanh(2.2 * (boom + 0.7 * hit + tail)), 0.9)


# ------------------------------------------------------------------ V3.1: clique, digitação e aplausos
# Auditoria V3: os três tinham energia forte acima de 10–16 kHz (ruído com só um passa-altas, ou passa-baixas de
# 1 polo, que quase não corta) e soavam ásperos. Continuam 100% sintetizados aqui (mesma procedência, CC0).
# As versões V2 seguem acima e são executadas e descartadas só para consumir o gerador aleatório compartilhado
# na mesma quantidade: assim os outros 17 efeitos continuam idênticos byte a byte.
local = np.random.default_rng(20261231)


def lp(x, cutoff, order=2):
    for _ in range(order):
        x = lowpass(x, cutoff)
    return x


def band(x, lo, hi, order=2):
    return lp(highpass(x, lo), hi, order)


def reso(f, d, decay):
    """modo ressonante amortecido (corpo da tecla, do plástico ou das mãos)"""
    n = int(SR * d)
    return np.sin(2 * np.pi * f * np.arange(n) / SR) * np.exp(-np.arange(n) / (SR * decay))


def room(y, seconds=0.22, wet=0.18):
    """ambiência curta: convolução por FFT com cauda de ruído filtrado (sem bibliotecas externas)"""
    n = int(SR * seconds)
    ir = lp(local.standard_normal(n), 3500, 2) * np.exp(-np.arange(n) / (SR * seconds / 5))
    ir /= np.sqrt(np.sum(ir ** 2)) or 1
    m = len(y) + n - 1
    k = 1 << (m - 1).bit_length()
    w = np.fft.irfft(np.fft.rfft(y, k) * np.fft.rfft(ir, k), k)[: len(y)]
    return y + wet * w


def click():
    _click_v2()
    d = 0.07
    n = int(SR * d)
    press = band(local.standard_normal(n), 1200, 5500) * env(n, 0.0004, 0.006) + reso(1700, d, 0.006) * 0.5 + reso(420, d, 0.012) * 0.35
    release = band(local.standard_normal(n), 1500, 6000) * env(n, 0.0004, 0.004) * 0.45 + reso(2100, d, 0.004) * 0.25
    return norm(mix(press, at(release, 0.028))[: int(SR * 0.09)])


def typing():
    _typing_v2()
    out = np.zeros(int(SR * 1.25))
    s = 0.02
    while s < 1.1:
        n = int(SR * 0.05)
        f = local.uniform(260, 380)
        hit = band(local.standard_normal(n), 1100, 7000) * env(n, 0.0003, 0.008) * 1.4 + reso(f, 0.05, 0.008) * 0.25 + reso(f * 6.1, 0.05, 0.003) * 0.2
        rel = band(local.standard_normal(n), 1400, 7000) * env(n, 0.0003, 0.004) * 0.5
        k = mix(hit, at(rel, local.uniform(0.045, 0.07))) * local.uniform(0.55, 1)
        i = int(SR * s)
        out[i : i + len(k)] += k[: len(out) - i]
        s += local.uniform(0.07, 0.16) * (2.2 if local.random() < 0.12 else 1)  # pausas ocasionais, como quem digita
    return norm(room(out, 0.12, 0.12), 0.7)


def applause():
    _applause_v2()
    d = 2.4
    out = np.zeros(int(SR * d))
    for _ in range(1100):
        s = local.uniform(0, d - 0.04)
        n = int(SR * 0.02)
        fc = local.uniform(900, 2600)  # cada par de mãos tem um "tom" diferente
        c = band(local.standard_normal(n), fc * 0.5, fc * 2.2) * env(n, 0.0005, 0.005) + reso(fc, 0.02, 0.003) * 0.3
        i = int(SR * s)
        out[i : i + n] += c * local.uniform(0.25, 1)
    n = len(out)
    sh = np.minimum(1, np.arange(n) / (0.3 * SR)) * np.minimum(1, (n - np.arange(n)) / (0.7 * SR))
    return norm(lp(room(out * sh, 0.35, 0.3), 9000, 1), 0.7)


# id, rótulo (pt-BR), categoria, função
EFFECTS = [
    ("click", "Clique", "interface", click),
    ("soft_transition", "Transição suave", "transição", soft_transition),
    ("impact", "Impacto", "impacto", impact),
    ("pop", "Pop", "interface", pop),
    ("notification", "Notificação", "interface", notification),
    ("whoosh", "Whoosh", "transição", whoosh),
    ("typing", "Digitação", "ambiente", typing),
    ("beat", "Batida", "ritmo", beat),
    ("applause", "Aplausos (sintético)", "reação", applause),
    ("suspense", "Suspense", "clima", suspense),
    ("laugh", "Risada (sintética)", "reação", laugh),
    ("success", "Sucesso", "interface", success),
    ("sparkle", "Brilho", "clima", sparkle),
    ("percussion", "Percussão", "ritmo", percussion),
    ("digital", "Efeito digital", "interface", digital),
    ("slide", "Deslize", "transição", slide),
    ("reveal", "Revelação", "clima", reveal),
    ("bell", "Campainha", "interface", bell),
    ("tick_tock", "Tic-tac", "ritmo", tick_tock),
    ("cinematic_impact", "Impacto cinematográfico", "impacto", cinematic_impact),
]


# ------------------------------------------------------------------ masterização (V3)
# Auditoria V3: o volume percebido variava ~27 dB entre efeitos (impacto cinematográfico muito alto, digitação e
# relógio quase inaudíveis), havia componente contínuo/subgrave (batida) e alguns finais curtos. Etapa final comum:
#   1) passa-altas de 25 Hz (remove DC e subgrave inaudível que só consome margem);
#   2) volume de curto prazo (maior RMS em 100 ms) levado a -16 dBFS, com reforço máximo de +10 dB;
#   3) limitador suave com teto de -1 dBFS (só age acima de -4,4 dBFS); 4) entrada de 1 ms e saída de 8 ms.
TARGET_ST_DB = -16.0
CEIL = 10 ** (-1 / 20)
KNEE = 10 ** (-4.4 / 20)
MAX_BOOST_DB = 10.0


def short_term_db(y):
    hop = SR // 10
    if len(y) <= hop:
        return 20 * np.log10(np.sqrt(np.mean(y ** 2)) + 1e-12)
    st = max(np.sqrt(np.mean(y[i:i + hop] ** 2)) for i in range(0, len(y) - hop, hop // 2))
    return 20 * np.log10(st + 1e-12)


def soft_limit(y):
    a = np.abs(y)
    over = a > KNEE
    out = y.copy()
    out[over] = np.sign(y[over]) * (KNEE + (CEIL - KNEE) * np.tanh((a[over] - KNEE) / (CEIL - KNEE)))
    return out


def master(y):
    y = highpass(highpass(y, 25), 25)
    gain_db = min(TARGET_ST_DB - short_term_db(y), MAX_BOOST_DB + 20 * np.log10(CEIL / (np.max(np.abs(y)) or 1)))
    y = soft_limit(y * 10 ** (gain_db / 20))
    k = min(len(y), int(SR * 0.001))
    y[:k] *= np.linspace(0, 1, k)
    return fade_tail(y)


def write(path: Path, y: np.ndarray):
    pcm = (np.clip(y, -1, 1) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "apps/web/public/sfx")
    out.mkdir(parents=True, exist_ok=True)
    manifest = []
    for sid, label, cat, fn in EFFECTS:
        y = master(fn().astype(np.float64))
        write(out / f"{sid}.wav", y)
        manifest.append({"id": sid, "label": label, "category": cat, "durationS": round(len(y) / SR, 3), "peak": round(float(np.max(np.abs(y))), 3), "shortTermDb": round(float(short_term_db(y)), 1)})
    (out / "manifest.json").write_text(json.dumps({"license": "CC0-1.0", "author": "Zellon AI (sintetizado por scripts/creative/generate_sfx.py)", "sampleRate": SR, "effects": manifest}, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(manifest, ensure_ascii=False))


if __name__ == "__main__":
    main()
