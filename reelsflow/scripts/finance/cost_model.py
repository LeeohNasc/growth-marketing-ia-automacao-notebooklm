"""Simulação do COST_MODEL.md (receita em BRL × custos em USD). Uso: python3 scripts/finance/cost_model.py
Todos os parâmetros externos estão aqui, com a origem. Mude e rode de novo; nada é buscado na rede."""
P = dict(
    price_month_brl=99.90, price_year_brl=899.10,
    card_pct=0.0399, card_fixed_brl=0.39,        # Stripe BR cartão nacional — fonte de terceiros citando a página da Stripe: CONFIRMAR
    tax_base=0.06, tax_stress=0.155,             # Simples Nacional: faixa ilustrativa, depende do regime/anexo: CONFIRMAR COM CONTADOR
    iof=0.035,                                   # IOF sobre gasto em moeda estrangeira no cartão: CONFIRMAR alíquota vigente
    stt_usd_per_hour=0.04,                       # Groq whisper-large-v3-turbo, custo medido no projeto (ZELLON_5_x)
    ai_usd_per_credit_avg=0.0007, ai_usd_per_credit_worst=0.00353,   # medido no projeto (RC1 M5)
    storage_usd_per_gb=0.0213,                   # Supabase Pro, excedente acima de 100 GB (página de preços)
    egress_usd_per_gb=0.09,                      # Supabase Pro, excedente não-cacheado acima de 250 GB
    fixed_usd=45.0,                              # Supabase Pro US$ 25 + Vercel/worker estimado US$ 20: CONFIRMAR plano Vercel/hospedagem do worker
    included_storage_gb=100, included_egress_gb=250,
)
PROFILES = {  # por cliente/mês
    "típico":   dict(storage_gb=8,  stt_min=60,  credits=80,  egress_gb=6),
    "intenso":  dict(storage_gb=25, stt_min=180, credits=200, egress_gb=30),
    "máximo":   dict(storage_gb=50, stt_min=300, credits=300, egress_gb=100, worst_ai=True),
}
def per_client_usd(pr, n):
    """Custo variável médio por cliente com n clientes no mesmo perfil (franquias do plano Pro rateadas)."""
    st = max(0, pr["storage_gb"] * n - P["included_storage_gb"]) * P["storage_usd_per_gb"] / n
    eg = max(0, pr["egress_gb"] * n - P["included_egress_gb"]) * P["egress_usd_per_gb"] / n
    stt = pr["stt_min"] / 60 * P["stt_usd_per_hour"]
    ai = pr["credits"] * (P["ai_usd_per_credit_worst"] if pr.get("worst_ai") else P["ai_usd_per_credit_avg"])
    return st + eg + stt + ai, dict(storage=st, egress=eg, stt=stt, ai=ai)
def net_brl(monthly, tax):
    gross = P["price_month_brl"] if monthly else P["price_year_brl"] / 12
    fee = (P["price_month_brl"] * P["card_pct"] + P["card_fixed_brl"]) if monthly else (P["price_year_brl"] * P["card_pct"] + P["card_fixed_brl"]) / 12
    return gross - fee - gross * tax
rows = []
for name, pr in PROFILES.items():
    for n in (10, 50, 100):
        var, parts = per_client_usd(pr, n)
        for fx in (5.0, 5.5, 6.0, 7.0):
            usd = (var + P["fixed_usd"] / n) * (1 + P["iof"])
            cost = usd * fx
            for plan in ("mensal", "anual"):
                for taxname, tax in (("base", P["tax_base"]), ("estresse", P["tax_stress"])):
                    net = net_brl(plan == "mensal", tax)
                    rows.append((name, n, fx, plan, taxname, net, cost, net - cost, (net - cost) / net))
def md():
    out = ["| Perfil | Clientes | Câmbio | Plano | Imposto | Receita líquida R$/mês | Custo R$/mês | Margem R$ | Margem % |", "|---|---|---|---|---|---|---|---|---|"]
    for r in rows:
        if r[2] in (5.5, 7.0) and r[4] == ("estresse" if r[3] == "anual" else "base") or (r[0] == "máximo" and r[2] == 7.0):
            out.append(f"| {r[0]} | {r[1]} | {r[2]:.1f} | {r[3]} | {r[4]} | {r[5]:.2f} | {r[6]:.2f} | {r[7]:.2f} | {r[8]*100:.0f}% |")
    return "\n".join(dict.fromkeys(out))
if __name__ == "__main__":
    print(md())
    worst = min(rows, key=lambda r: r[8]); print("\npior caso:", worst)
    for name, pr in PROFILES.items():
        v, parts = per_client_usd(pr, 100); print(name, "US$/cliente (100 clientes):", round(v, 2), {k: round(x, 2) for k, x in parts.items()})
