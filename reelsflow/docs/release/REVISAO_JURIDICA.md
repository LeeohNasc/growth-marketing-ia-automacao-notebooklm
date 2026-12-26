# Revisão dos textos jurídicos (26/12/2026) — para a assessoria jurídica

Escopo: `apps/web/app/terms/page.tsx` e `apps/web/app/privacy/page.tsx` (homologação = mesmo texto). Não é parecer
jurídico; aponta lacunas e divergências entre o texto e o produto. Nenhum dado empresarial foi inventado.

## A. Informações empresariais pendentes (só o proprietário pode fornecer)
| # | Dado | Onde entra |
|---|---|---|
| A1 | Razão social, CNPJ e endereço do controlador | Privacidade (abertura), Termos (identificação do fornecedor — CDC/Decreto 7.962/2013) |
| A2 | Nome e e-mail do encarregado (DPO) | Privacidade (abertura) |
| A3 | E-mail (e/ou canal) de contato e de atendimento | Privacidade §9, Termos (atendimento) |
| A4 | Foro e legislação aplicável; limitação de responsabilidade | Termos §6 |
| A5 | Política de reembolso e cancelamento (incl. arrependimento de 7 dias em contratação online — art. 49 CDC) | Termos §5 |
| A6 | Domínio oficial e data de vigência dos textos | ambos |

## B. Divergências do texto com o produto atual (fatos verificados no código)
| # | Texto atual | Produto | Ajuste sugerido |
|---|---|---|---|
| B1 | Termos §1: serviço = organizar e publicar vídeos | também edição (Studio Pro, Tela Dividida, Auto Clips), armazenamento, IA e transcrição | descrever o escopo completo |
| B2 | Termos §5: "Nenhuma cobrança é realizada nesta versão" | assinatura Pro R$ 99,90/mês ou R$ 899,10/ano via Asaas (Pix, boleto, cartão), renovação automática | preço, periodicidade, renovação, inadimplência (bloqueio/suspensão), reajuste, cancelamento, reembolso |
| B3 | Privacidade §4: "Não enviamos … arquivos de vídeo" à Groq | a **transcrição envia o arquivo de áudio/vídeo** à Groq (`app/api/studio/transcribe/route.ts`, Whisper) | informar o envio do áudio para transcrição e a retenção do provedor |
| B4 | Privacidade §1: dados de cadastro | o checkout coleta **nome e CPF/CNPJ** e os envia ao Asaas (não ficam no banco da Zellon) | incluir dados de pagamento e o Asaas como operador |
| B5 | Privacidade §4: subprocessadores "a definir" | em uso: Supabase (banco, autenticação, arquivos), Vercel (hospedagem), Groq (IA e transcrição), Asaas (pagamentos), Meta (publicação), Zernio (publicação TikTok/YouTube); previstos: Resend (e-mail), Cloudflare R2 (arquivos), Stripe (internacional) | lista com país/transferência internacional |
| B6 | Retenção | registros de cobrança/fiscais têm prazo legal próprio | incluir prazo de dados fiscais |
| B7 | Termos: limites do plano | cotas por plano (armazenamento, tráfego, IA, transcrição) e bloqueio ao atingir, sem cobrança de excedente | descrever limites e o que acontece ao atingir |
| B8 | Cookies | o app usa cookies de sessão do Supabase Auth | menção a cookies estritamente necessários |

## C. Marcadores ainda presentes (devem sumir antes da venda)
Termos: §5 e §6. Privacidade: controlador, DPO, subprocessadores, validação Groq, prazos de retenção, contato.
Critério de pronto: nenhum "[…]" em `/terms` e `/privacy` (eu verifico automaticamente) e texto aprovado pela assessoria.

## D. Situação após a correção de 26/12/2026 (`dpl_BZxZ65TCLBXN7RnCLpfTe7BddTUb`)
B1–B8 corrigidos no texto (escopo completo; cobrança mensal R$ 99,90 pela Asaas, renovação, limites sem excedente,
inadimplência com 7 dias, estorno, cancelamento até o fim do período pago, arrependimento do art. 49; envio do áudio à
Groq na transcrição e do texto nos cortes automáticos; nome, CPF/CNPJ e e-mail à Asaas; lista de operadores; retenção
fiscal; cookies necessários; removida a menção a "monitoramento de erros", que não existe). A oferta anual não aparece
nos termos porque está suspensa. Os dois textos trazem "Versão preliminar, sujeita à revisão jurídica".
Marcadores que permanecem (só o proprietário/assessoria preenchem): fornecedor/controlador (razão social, CNPJ,
endereço), atendimento/contato, encarregado, procedimento de reembolso, reajuste e aviso prévio, limitação de
responsabilidade e foro, transferência internacional/contratos com operadores, retenção pela Groq, prazo fiscal.
Trava automática: `supabase/tests/src/legal-texts.test.ts`.
