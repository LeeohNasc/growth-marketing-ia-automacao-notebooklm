"""Simulação do COST_MODEL.md (receita em BRL × custos em USD). Uso: python3 -I scripts/finance/cost_model.py
Parâmetros externos aqui, com origem. Nada é buscado na rede. Margem bruta = (receita líquida de taxa do cartão e
imposto − custo direto com IOF e rateio do fixo) / receita líquida."""
P = dict(
    price_month_brl=99.90, price_year_brl=899.10,
    card_pct=0.0399, card_fixed_brl=0.39,   # Stripe BR cartão nacional — CONFIRMADO em stripe.com/br/pricing (23/12/2026)
    billing_pct=0.007,                      # Stripe Billing (assinaturas) 0,7% do volume — CONFIRMADO em stripe.com/br/pricing (23/12/2026)
    tax_base=0.06, tax_stress=0.155,        # ilustrativo (Simples Nacional): CONFIRMAR COM CONTADOR
    iof=0.035,                              # IOF sobre gasto no cartão em USD: CONFIRMAR
    stt_usd_per_hour=0.04,                  # Groq whisper-large-v3-turbo — MEDIDO no projeto
    ai_avg=0.0007, ai_worst=0.00353,        # US$/crédito — MEDIDO no projeto
    fixed_usd=45.0,                         # Supabase Pro 25 (banco/Auth, necessário em qualquer cenário) + Vercel/worker ~20: CONFIRMAR
    render_usd=0.0,                         # exportação roda no navegador do cliente (sem custo de servidor)
    # Asaas (provedor do Brasil, 24/12/2026, preço padrão publicado; o contrato pode diferir):
    asaas_pix_boleto_brl=1.99,              # Pix/boleto REGULAR (após 3 meses; R$ 0,99 antes) — asaas.com/pix-asaas e /boleto-bancario
    asaas_card_pct=0.0349, asaas_card_fixed_brl=0.49,  # HIPÓTESE de estresse: taxa regular do cartão NÃO é publicada (promo 1,99% + 0,49)
    asaas_mix_card=0.40,                    # HIPÓTESE: 40% cartão / 60% Pix+boleto (sem dado de clientes)
    nfse_brl=0.49,                          # NFS-e por nota — asaas.com/nota-fiscal (exige CNPJ)
)
PAYMENT = os.environ.get("PAYMENT", "stripe") if (os := __import__("os")) else "stripe"
# Preços oficiais consultados em 22/12/2026 (páginas de preço de cada fornecedor).
STORAGE = {
    "Supabase Storage": dict(gb=0.0213, free_gb=100, egress=0.09, free_egress=250, read_op=0.0, write_op=0.0),
    "Cloudflare R2":    dict(gb=0.015, free_gb=10, egress=0.0, free_egress=0, read_op=0.36e-6, write_op=4.50e-6),
    "Backblaze B2":     dict(gb=0.00695, free_gb=10, egress=0.01, free_egress_x=3, read_op=0.0, write_op=0.0),
}
# Zernio: 2 contas grátis por conta Zernio; 3–10 US$ 6; 11–100 US$ 3; 101+ US$ 1 (graduado).
def zernio_total(accounts):
    t, n = 0.0, accounts
    for lo, hi, price in ((1, 2, 0), (3, 10, 6), (11, 100, 3), (101, 10**9, 1)):
        if n >= lo: t += (min(n, hi) - lo + 1) * price
    return t
# zernio_accounts: contas publicadas via Zernio (TikTok/YouTube). Instagram/Facebook usam a Graph API direta (custo US$ 0).
# Rodar com ZERNIO_ALL=1 para o cenário "tudo via Zernio".
PROFILES = {  # por cliente/mês (hipóteses até haver dado real da beta)
    "baixo":  dict(zernio_accounts=1, storage_gb=8,  stt_min=60,  credits=80,  egress_gb=6,   accounts=2, uploads=30,  views_mb=6_000),
    "médio":  dict(zernio_accounts=2, storage_gb=25, stt_min=180, credits=200, egress_gb=30,  accounts=3, uploads=80,  views_mb=30_000),
    "máximo": dict(zernio_accounts=2, storage_gb=50, stt_min=300, credits=300, egress_gb=150, accounts=4, uploads=200, views_mb=100_000, worst=True),
}
def cost_usd(provider, pr, n):
    s = STORAGE[provider]
    st = max(0, pr["storage_gb"] * n - s["free_gb"]) * s["gb"] / n
    free_eg = s.get("free_egress", 0) if "free_egress_x" not in s else pr["storage_gb"] * n * s["free_egress_x"]
    eg = max(0, pr["egress_gb"] * n - free_eg) * s["egress"] / n
    ops = pr["views_mb"] * s["read_op"] + pr["uploads"] * 10 * s["write_op"]  # ~1 leitura/MB entregue; ~10 escritas por envio
    stt = pr["stt_min"] / 60 * P["stt_usd_per_hour"]
    ai = pr["credits"] * (P["ai_worst"] if pr.get("worst") else P["ai_avg"])
    zer = zernio_total(pr["zernio_accounts"] * n) / n
    fixed = P["fixed_usd"] / n
    parts = dict(armazenamento=st, egress=eg, operações=ops, transcrição=stt, ia=ai, publicação_zernio=zer, fixo=fixed)
    return sum(parts.values()), parts
def payment_fee(charge_brl):
    """Taxa por cobrança. stripe: cartão + Billing. asaas: mistura cartão (hipótese regular) e Pix/boleto (regular) + NFS-e."""
    if PAYMENT == "asaas":
        card = charge_brl * P["asaas_card_pct"] + P["asaas_card_fixed_brl"]
        return P["asaas_mix_card"] * card + (1 - P["asaas_mix_card"]) * P["asaas_pix_boleto_brl"] + P["nfse_brl"]
    return charge_brl * P["card_pct"] + P["card_fixed_brl"] + charge_brl * P["billing_pct"]
def net_brl(monthly, tax):
    gross = P["price_month_brl"] if monthly else P["price_year_brl"] / 12
    fee = payment_fee(P["price_month_brl"]) if monthly else payment_fee(P["price_year_brl"]) / 12
    return gross - fee - gross * tax
def margin(provider, prof, n, fx, monthly, tax):
    c, _ = cost_usd(provider, PROFILES[prof], n)
    net = net_brl(monthly, tax)
    return (net - c * (1 + P["iof"]) * fx) / net
import os
if os.environ.get("ZERNIO_ALL"):
    for _p in PROFILES.values(): _p["zernio_accounts"] = _p["accounts"]
def scenarios():
    """10/30/100/500/1000 clientes, perfil médio e máximo, armazenamento atual (Supabase) × candidato (R2)."""
    print("## Cenários — margem bruta e resultado bruto mensal (R$), câmbio 5,5 · imposto base\n")
    print("| Clientes | Armazenamento | Perfil | Margem mensal | Margem anual | Resultado/mês (todos mensais) | Resultado/mês (todos anuais) |\n|---|---|---|---|---|---|---|")
    for n in (10, 30, 100, 500, 1000):
        for prov in ("Supabase Storage", "Cloudflare R2"):
            for prof in ("médio", "máximo"):
                c, _ = cost_usd(prov, PROFILES[prof], n)
                cost_brl = c * (1 + P["iof"]) * 5.5
                res = [(net_brl(m, P["tax_base"]) - cost_brl) * n for m in (True, False)]
                mg = [margin(prov, prof, n, 5.5, m, P["tax_base"]) for m in (True, False)]
                print(f"| {n} | {prov} | {prof} | {mg[0]*100:.0f}% | {mg[1]*100:.0f}% | {res[0]:,.0f} | {res[1]:,.0f} |".replace(",", "."))
    print("\n## Sensibilidade cambial (R2, perfil médio, mensal, imposto base)\n")
    print("| Clientes | 5,0 | 5,5 | 6,5 | 7,5 |\n|---|---|---|---|---|")
    for n in (10, 100, 1000):
        print(f"| {n} | " + " | ".join(f"{margin('Cloudflare R2', 'médio', n, fx, True, P['tax_base'])*100:.0f}%" for fx in (5.0, 5.5, 6.5, 7.5)) + " |")
def asaas_vs_stripe():
    """Margem bruta: Stripe (referência) × Asaas (taxas regulares + hipótese de cartão + NFS-e), câmbio 5,5, imposto base."""
    global PAYMENT
    print("| Clientes | Armazenamento | Perfil | Stripe mensal | Asaas mensal | Stripe anual | Asaas anual |\n|---|---|---|---|---|---|---|")
    for n in (10, 100, 1000):
        for prov in ("Supabase Storage", "Cloudflare R2"):
            for prof in ("médio", "máximo"):
                cells = []
                for m in (True, False):
                    for pay in ("stripe", "asaas"):
                        PAYMENT = pay; cells.append(margin(prov, prof, n, 5.5, m, P["tax_base"]))
                PAYMENT = "stripe"
                print(f"| {n} | {prov} | {prof} | " + " | ".join(f"{c*100:.0f}%" for c in cells) + " |")
    for pay in ("stripe", "asaas"):
        PAYMENT = pay; print(f"taxa/cobrança {pay}: mensal R$ {payment_fee(P['price_month_brl']):.2f} · anual R$ {payment_fee(P['price_year_brl']):.2f}")
    PAYMENT = "stripe"
import sys
if __name__ == "__main__" and "asaas" in sys.argv:
    asaas_vs_stripe(); raise SystemExit
if __name__ == "__main__" and "cenarios" in sys.argv:
    scenarios(); raise SystemExit
if __name__ == "__main__":
    print("## Custo por cliente (US$/mês, 100 clientes no mesmo perfil)\n")
    print("| Fornecedor | Perfil | Total | Armaz. | Egress | Operações | Transcrição | IA | Zernio | Fixo |\n|---|---|---|---|---|---|---|---|---|---|")
    for prov in STORAGE:
        for prof in PROFILES:
            t, p = cost_usd(prov, PROFILES[prof], 100)
            print(f"| {prov} | {prof} | {t:.2f} | " + " | ".join(f"{v:.2f}" for v in p.values()) + " |")
    for n in (1000, 100, 10):
        print(f"\n## Margem bruta — {n} clientes (mensal / anual), câmbio 5,5 imposto base | câmbio 7,0 imposto estresse\n")
        print("| Fornecedor | Perfil | Mensal 5,5 base | Anual 5,5 base | Mensal 7,0 estresse | Anual 7,0 estresse |\n|---|---|---|---|---|---|")
        for prov in STORAGE:
            for prof in PROFILES:
                cells = [margin(prov, prof, n, fx, m, tx) for fx, tx in ((5.5, P["tax_base"]), (7.0, P["tax_stress"])) for m in (True, False)]
                print(f"| {prov} | {prof} | " + " | ".join(f"{c*100:.0f}%" for c in (cells[0], cells[1], cells[2], cells[3])) + " |")
    print("\nZernio total:", {a: zernio_total(a) for a in (40, 100, 400)})
