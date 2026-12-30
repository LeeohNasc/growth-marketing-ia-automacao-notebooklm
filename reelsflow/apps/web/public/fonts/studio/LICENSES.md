# Fontes da biblioteca criativa (textos, legendas e cards)

Todas sob a **SIL Open Font License 1.1** (uso comercial, incorporação e redistribuição permitidos; proibido vender a
fonte isoladamente). O `*-OFL.txt` de cada família fica ao lado dos arquivos e deve acompanhá-los sempre.

## Arquivos originais (sem modificação)
Baixados de `github.com/google/fonts` (`ofl/<família>/`) em 15/12/2026.

| Família | Arquivo | SHA-256 | Nome reservado |
|---|---|---|---|
| Montserrat (variável, 100–900) | Montserrat-wght.ttf | 0f7b311b2f3279e4eef9b2f968bcdbab6e28f4daeb1f049f4f278a902bcd82f7 | não |
| Bebas Neue | BebasNeue-Regular.ttf | 08e4623805102d819f58601e46e345648846075e363b2ceb23313c2d1c83ec73 | não |
| Anton | Anton-Regular.ttf | a4ba3a92350ebb031da0cb47630ac49eb265082ca1bc0450442f4a83ab947cab | não |
| Playfair Display (variável, 400–900) | PlayfairDisplay-wght.ttf | c40f2293766a503bc70cce9e512ef844a4ccb7cbcde792fe2ea31d191917d8d6 | **sim** ("Playfair Display"): servida sem nenhuma modificação |

Inter (`../inter-*.woff2`, OFL 1.1, sem nome reservado, licença em `../Inter-OFL.txt`).

## Subconjunto latino (Creative Library V1.0, 29/12/2026)
Arquivos `woff2` do subconjunto **latin** publicados pelo projeto Fontsource (pacotes npm `@fontsource/<família>` v6,
gerados a partir do Google Fonts). Cobrem todo o português (conferido glifo a glifo: Á À Â Ã É Ê Í Ó Ô Õ Ú Ü Ç ª º €
“ ” – — …). Subconjunto é uma "versão modificada" pela OFL, por isso **só entram famílias sem Nome Reservado**
(Raleway, Lora, Dancing Script e Righteous foram avaliadas e descartadas por terem nome reservado).

| Família | Arquivos | Licença | Nome reservado |
|---|---|---|---|
| oswald | oswald-400.woff2 oswald-700.woff2  | oswald-OFL.txt | não |
| poppins | poppins-400.woff2 poppins-700.woff2 poppins-900.woff2  | poppins-OFL.txt | não |
| nunito | nunito-400.woff2 nunito-700.woff2 nunito-900.woff2  | nunito-OFL.txt | não |
| crimson-pro | crimson-pro-400.woff2 crimson-pro-700.woff2 crimson-pro-900.woff2  | crimson-pro-OFL.txt | não |
| archivo-black | archivo-black-400.woff2  | archivo-black-OFL.txt | não |
| caveat | caveat-400.woff2 caveat-700.woff2  | caveat-OFL.txt | não |
| great-vibes | great-vibes-400.woff2  | great-vibes-OFL.txt | não |
| pacifico | pacifico-400.woff2  | pacifico-OFL.txt | não |
| bangers | bangers-400.woff2  | bangers-OFL.txt | não |
| bungee | bungee-400.woff2  | bungee-OFL.txt | não |

SHA-256:
```
01b6aba2cf7d634ae81c203d7fb94f44743d2c0bedcf8749a84d0f7b796f7537  archivo-black-400.woff2
ecf0ca2ea740926193030cf0026bcb84cf63885d020002653509d3b9d739de00  bangers-400.woff2
a3fec78e48d6e11c9dd4f2e7d60692b334c30a23075a07e473992b1ac1700ecc  bungee-400.woff2
a7518f5bd1b92b320b8f751f4b970ee25da0569efe21d4ad8f85a141a579e5a1  caveat-400.woff2
08894f4b9504bd4bc81a723ca7c4dff87afc4112629d236612c652cd00c847bf  caveat-700.woff2
cc434f60eaff3b6e85b848580a9070a917fd8ba573f362c7f5922fab929742e2  crimson-pro-400.woff2
f74305852c774c89265a77521af7b4c1ff83af6f5b9675f8ea5f79eb25633818  crimson-pro-700.woff2
dbd83440017215e168abf5576596a1dc995c5ae281fc39b3e09f7f0b56fade73  crimson-pro-900.woff2
80702a61a2f7662ad2728f6583a27dc7211d559b6f5d9df6311e4b54ae737ea1  great-vibes-400.woff2
dc158d048abfcf221f59bb44a224680b811e8d1be15c5fb59f9989329482147f  nunito-400.woff2
af0df1cba9792d5305d011b0559f0c22b0fa1ef3b03941b70b32a946b9b0471f  nunito-700.woff2
6ffe79f74681a2fb2eea201e3fbebfac701c3e0f6293a67a1cfcd971711543b8  nunito-900.woff2
5525c12900ef99a8486504348935dc328f55be726304194a26e13b948493bec9  oswald-400.woff2
dc0bbf6674a33993298ae809547f2504eaa8a318070d35cfdd8e10ebc6bcb8af  oswald-700.woff2
6cf14f0b2b9c7d610223883ad0cd50c863c49874b1a3f08c349ad4b291905655  pacifico-400.woff2
cf389bd7676987d73945cc6537a8284a5111ab565414a7e73bf93c7bdfc84092  poppins-400.woff2
7a3e458978c7f2e88f1d5bbaa180bcb8f11090a6bf8983f473e272ec96fa9c1b  poppins-700.woff2
d3ac13c7b995ad0799e046b03cfe82b251df9effd28e74647ab83af3aa1c4712  poppins-900.woff2
```

Regras: não subconjuntar nem converter Playfair Display sem renomear; antes de incluir uma família nova, conferir
"Reserved Font Name" no OFL.txt e a cobertura do português; manter estes avisos junto dos arquivos.
