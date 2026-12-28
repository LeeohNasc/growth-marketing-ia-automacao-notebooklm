"""Modelo financeiro 2027 da arquitetura A (Supabase Pro + Vercel Pro + Cloudflare R2 + Resend + Asaas PJ).
Uso: python3 -I scripts/finance/infra_2027.py   — nada é buscado na rede; preços lidos nas páginas oficiais em 28/12/2026.
Margem bruta = (receita − taxa de cobrança − imposto − custo de fornecedores com IOF) / receita."""
PRICE = 99.90                      # plano mensal (anual suspenso)
FX = {"base": 5.5, "estresse": 7.0}          # câmbio R$/US$: HIPÓTESE (sem cotação ao vivo)
TAX = {"base": 0.06, "estresse": 0.155}      # Simples Nacional anexo III (Fator R) × anexo V: CONFIRMAR COM CONTADOR
IOF = 0.035                                  # IOF em compra internacional no cartão PJ: CONFIRMAR
# --- fornecedores (fonte e data: docs/CUSTOS_2027.md) ---
R2_GB = 0.0185          # Standard a partir de 01/01/2027 para assinaturas novas (era 0,015); 10 GB grátis; egress US$ 0
R2_A, R2_B = 4.50e-6, 0.36e-6
STT_H = 0.04            # Groq whisper-large-v3-turbo US$/hora (mínimo 10 s por pedido)
AI_AVG, AI_WORST = 0.0007, 0.00353   # US$/crédito MEDIDO no projeto (gpt-oss-20b/120b: 0,17/0,36 e 0,33/0,71 por 1M tokens)
def zernio(n):          # US$/mês graduado por conta conectada (TikTok/YouTube); Instagram/Facebook pela Graph API direta
    t = 0.0
    for lo, hi, p in ((1, 2, 0), (3, 10, 6), (11, 100, 3), (101, 10**9, 1)):
        if n >= lo: t += (min(n, hi) - lo + 1) * p
    return t
def asaas_fee(card_pct, pix=1.99, mix_card=0.40, nfse=0.49):
    card = PRICE * card_pct + 0.49
    return mix_card * card + (1 - mix_card) * pix + nfse
# Fixo por fase (US$/mês). Supabase Pro 25 inclui 10 de compute (Micro). Homologação fica na organização Free (US$ 0).
PHASES = {
    10:     dict(supabase=25, vercel=20, resend=0,  compute_extra=0,   label="Fase 1: Pro + Micro; Resend Free (100/dia)"),
    100:    dict(supabase=25, vercel=20, resend=0,  compute_extra=0,   label="Fase 1: mesma infraestrutura"),
    1000:   dict(supabase=25, vercel=40, resend=20, compute_extra=50,  label="Fase 2: compute Medium (+50), Resend Pro, ~US$ 20 de uso Vercel"),
    10000:  dict(supabase=25, vercel=150, resend=90, compute_extra=400, label="Fase 3: compute XL (estimativa), réplica/IOPS a avaliar"),
}
PROFILES = {   # por cliente/mês — HIPÓTESES até haver dado real
    "baixo":  dict(gb=2,  stt_min=60,  credits=80,  zernio=1, uploads=30,  reads_m=0.006),
    "médio":  dict(gb=8,  stt_min=180, credits=200, zernio=2, uploads=80,  reads_m=0.03),
    "máximo": dict(gb=50, stt_min=300, credits=300, zernio=2, uploads=200, reads_m=0.1, worst=True),
}
def var_cost(pr, n):
    r2 = max(0, pr["gb"] * n - 10) * R2_GB / n + pr["uploads"] * 10 * R2_A + pr["reads_m"] * 1e6 * R2_B
    stt = pr["stt_min"] / 60 * STT_H
    ai = pr["credits"] * (AI_WORST if pr.get("worst") else AI_AVG)
    zer = zernio(pr["zernio"] * n) / n
    return dict(r2=r2, transcricao=stt, ia=ai, zernio=zer)
def fixed(n):
    f = PHASES[n]; return f["supabase"] + f["compute_extra"] + f["vercel"] + f["resend"]
def margin(prof, n, fx, tax, card_pct):
    v = sum(var_cost(PROFILES[prof], n).values()) + fixed(n) / n
    net = PRICE - asaas_fee(card_pct) - PRICE * tax
    return (net - v * (1 + IOF) * FX[fx]) / PRICE, v
if __name__ == "__main__":
    print("## Fixo mensal por fase (US$)\n\n| Clientes | Supabase | Compute extra | Vercel | Resend | Total | Por cliente | Observação |\n|---|---|---|---|---|---|---|---|")
    for n, f in PHASES.items():
        print(f"| {n} | {f['supabase']} | {f['compute_extra']} | {f['vercel']} | {f['resend']} | {fixed(n)} | {fixed(n)/n:.2f} | {f['label']} |")
    print("\n## Custo variável por cliente (US$/mês, 100 clientes)\n\n| Perfil | R2 | Transcrição | IA | Zernio | Total |\n|---|---|---|---|---|---|")
    for p, pr in PROFILES.items():
        c = var_cost(pr, 100); print(f"| {p} | " + " | ".join(f"{x:.2f}" for x in c.values()) + f" | {sum(c.values()):.2f} |")
    print(f"\nTaxa Asaas por cobrança de R$ {PRICE:.2f} (40% cartão / 60% Pix-boleto + NFS-e): "
          f"promo 3 meses R$ {asaas_fee(0.0199, pix=0.99):.2f} · regular hipótese R$ {asaas_fee(0.0349):.2f}")
    print("\n## Margem bruta (taxa Asaas regular-hipótese)\n\n| Clientes | Perfil | Câmbio 5,5 + imposto 6% | Câmbio 7,0 + imposto 15,5% | Resultado mensal base (R$) |\n|---|---|---|---|---|")
    for n in PHASES:
        for p in PROFILES:
            mb, _ = margin(p, n, "base", TAX["base"], 0.0349); ms, _ = margin(p, n, "estresse", TAX["estresse"], 0.0349)
            print(f"| {n} | {p} | {mb*100:.0f}% | {ms*100:.0f}% | {mb*PRICE*n:,.0f} |")
    # ponto de equilíbrio do fixo da fase 1 (perfil médio)
    for prof in ("médio", "máximo"):
        for n in range(1, 200):
            PHASES[n] = PHASES[10]
            if margin(prof, n, "estresse", TAX["estresse"], 0.0349)[0] > 0: print(f"\nEquilíbrio (fase 1, perfil {prof}, câmbio 7,0, imposto 15,5%): {n} clientes"); break
