# Pendências técnicas

## Reconciliar o histórico de migrations do Supabase (registrada em 02/12/2026, não iniciada)

**Problema.** As migrations de produção (projeto `mxeazufhstmdvpvhfjhw`) foram aplicadas uma a uma pela API e
registradas em `supabase_migrations.schema_migrations` com **versões geradas na hora da aplicação**, diferentes
dos nomes dos arquivos do repositório. Exemplo: `foundation` está em produção como `20261119205511`, e no
repositório é `20261119000001_foundation.sql`. A produção tem 13 registros; o repositório (main) tem 14
arquivos, e a 19 ainda não foi aplicada.

**Risco.** Um `supabase db push` (ou qualquer ferramenta que compare versões) acharia que **todas** as
migrations do repositório estão pendentes e tentaria reaplicá-las em produção.

**Até ser resolvido:**
- Nunca usar `supabase db push` em produção.
- Aplicar cada migration individualmente, com autorização, e conferir o registro depois.

**Resolução proposta, para uma etapa futura com autorização própria:**
1. Montar a tabela de correspondência versão-de-produção ↔ arquivo do repositório.
2. Escolher uma estratégia: renomear os arquivos para as versões de produção, ou atualizar o registro de
   produção (`supabase migration repair`) para as versões dos arquivos.
3. Validar num banco de homologação antes da produção.
