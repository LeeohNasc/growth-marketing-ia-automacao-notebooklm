# Execução privada e avaliação da RC2

Use os pré-requisitos e a custódia descritos em [Desbloqueio RC2](DESBLOQUEIO_RC2.md) e no [procedimento de recuperação](RECUPERACAO_EXECUCAO_LOCAL.md).

Com o volume privado já montado e os perfis S3 autorizados por projeto, entre em `reelsflow/`, configure as variáveis `AGE_RECIPIENT` e `AGE_IDENTITY_FILE` no executor e rode:

```sh
bash scripts/backup/capture-both-private.sh /volume/execucao-nova perfil-prod-leitura perfil-hom-leitura
```

O comando solicita duas URLs PostgreSQL sem eco, confere a origem, executa a captura e o ensaio local já existentes, protege cada pacote com age e valida o SHA-256 e a leitura de cada arquivo recuperado. Os diretórios intermediários contêm dados em claro e ficam no volume privado. Se falhar após a captura da primeira origem, preserve a evidência produzida e use os comandos individuais do runbook para retomar. Não reenvie dumps ao GitHub, CI, preview ou chat.

Depois, restaure os dumps extraídos e os arquivos em infraestrutura descartável privada. Faça nova leitura via serviço Storage e compare os hashes com o manifesto. Execute a reconciliação das migrations até 27 apenas na cópia, compare esquema/histórico e verifique rollback e reaplicação. O utilitário não executa essas etapas finais.

Se o preview hospedado não estiver disponível, use `bash scripts/ux/ambiente-ux.sh` em um checkout da RC2 com Docker, com dados fictícios e acesso loopback. Para avaliar a interface de Conexões sem aprová-la para a RC2, faça checkout separado do [PR #32](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/pull/32). Encerre cada ambiente com `bash scripts/ux/ambiente-ux.sh parar`. As [capturas da homologação funcional da RC1](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47477287520) são evidências da Fase 1, não uma validação visual da RC2.
