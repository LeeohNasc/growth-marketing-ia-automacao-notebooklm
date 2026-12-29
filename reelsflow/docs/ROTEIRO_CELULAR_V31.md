# Roteiro — validação em celulares REAIS (Creative Studio V3.1)

Até agora só houve **emulação** no Chromium (390×844, toque, CPU 4× mais lenta). Este roteiro é para aparelhos físicos. Nada aqui foi executado em aparelho real.

## Aparelhos (mínimo)
| # | Aparelho | Navegador | Por quê |
|---|---|---|---|
| 1 | Android de entrada (2–3 GB de RAM, ex.: linha Galaxy A0x / Moto E) | Chrome atualizado | Pior caso de memória e CPU |
| 2 | Android intermediário | Chrome | Caso típico do público |
| 3 | iPhone com iOS 17 ou mais recente | Safari | WebKit: áudio, vídeo e exportação se comportam diferente |
| 4 (opcional) | iPhone antigo (iOS 16) | Safari | Limite inferior de compatibilidade |

Ambiente: **homologação** (criaflow-demo), conta de teste sintética (nunca a conta pessoal do fundador e nunca clientes reais). Use os vídeos sintéticos dos testes ou um vídeo próprio sem dados pessoais.

## Como registrar a evidência
- Grave a tela de cada passo pelo recurso nativo do aparelho.
- Anote: modelo, sistema, navegador e versão, passo, OK/FALHA e observação.
- Para falhas: print + horário (para cruzar com os registros da homologação).

## Passos e critérios de aprovação
| Passo | O que fazer | Aprova se |
|---|---|---|
| 1. Abrir o Studio | Entrar e abrir um projeto com 2 clipes | Abre em até 10 s; sem rolagem lateral |
| 2. Navegação | Usar a barra inferior (Vídeos, Texto, Legendas, Áudio, Exportar) | Todos os botões respondem ao primeiro toque; nada fica coberto pela barra |
| 3. Prévia | Reproduzir e pausar; arrastar o cursor da linha do tempo | Imagem e som juntos; o cursor acompanha o dedo |
| 4. Linha do tempo | Arrastar um efeito sonoro; aparar o fim da música; aparar um texto | O item segue o dedo; Desfazer volta ao estado anterior |
| 5. Transição | Aplicar "Dissolver" entre os clipes e tocar "Ver a transição" | Os dois clipes se movem; sem travar |
| 6. Biblioteca | Buscar "campainha" nos efeitos; favoritar um estilo de legenda | Resultado aparece; o favorito continua lá depois de recarregar |
| 7. Áudio | Ligar a redução da música; silenciar e restaurar cada faixa | O status mostra os trechos; a prévia muda de volume |
| 8. Recuperação | Ativar o modo avião, editar, fechar o navegador, reabrir, desativar o modo avião | Aviso "Encontramos alterações…" aparece; "Recuperar" restaura e salva |
| 9. Exportação | Exportar 720p e baixar | Termina sem fechar a aba; arquivo toca no próprio aparelho com som |
| 10. Outros editores | Abrir Tela Dividida, Card e Auto Clips | Abrem sem erro; os painéis cabem na tela |
| 11. Estabilidade | Repetir 3 e 9 três vezes seguidas | Sem recarregamento forçado da aba (sinal de falta de memória) |

## Interpretação
- Uma falha em 1, 3, 8 ou 9 em qualquer aparelho é **bloqueadora** para produção.
- Falhas só no aparelho 4 (iOS antigo) podem ser aceitas com aviso de compatibilidade, se registradas.
