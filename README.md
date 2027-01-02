# <img src="public/logo.png" width="40" height="40" align="center" /> Ghost Games Launcher

[![GitHub release](https://img.shields.io/github/v/release/alazter/GhostGamesLauncher?include_prereleases&style=for-the-badge)](https://github.com/alazter/GhostGamesLauncher/releases/latest)
[![GitHub all releases](https://img.shields.io/github/downloads-pre/alazter/GhostGamesLauncher/total?style=for-the-badge&color=00B000)](https://github.com/alazter/GhostGamesLauncher/releases/)
[![GPLv3 license](https://img.shields.io/github/license/alazter/GhostGamesLauncher?style=for-the-badge&color=blue)](https://github.com/alazter/GhostGamesLauncher/blob/main/COPYING)

O **Ghost Games Launcher** é um launcher de jogos de código aberto para **Windows**, distribuído como **executável portátil** (sem instalador). Ele nasceu como um fork do [Heroic Games Launcher](https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher) e hoje reúne em um só lugar as suas lojas de jogos, fontes externas de download, um calendário de lançamentos com checagem de DRM e uma central de filmes, séries e TV.

**Versão atual:** `0.5.10-beta` (02/01/2027). Veja as [releases](https://github.com/alazter/GhostGamesLauncher/releases) e o [CHANGELOG](CHANGELOG.md).

## Download

Baixe o arquivo `Ghost Games Launcher-<versão>-Portable-x64.exe` na página de [releases](https://github.com/alazter/GhostGamesLauncher/releases/latest) e execute. O próprio launcher avisa quando há uma versão nova e baixa a atualização sem precisar abrir o GitHub.

## Funcionalidades

### Biblioteca e lojas

- Login com contas **Epic Games**, **GOG**, **Amazon Games** e **Steam** (biblioteca, horas jogadas, downloads da Steam acompanhados em tempo real)
- Instalar, desinstalar, atualizar, reparar e mover jogos, inclusive o modal **"Mover Jogo de HD"** com uso de disco por unidade
- Adicionar jogos e programas de fora das lojas (sideload), com scanner automático de jogos locais e limpeza de nomes
- **Lojas personalizadas** (ex.: Softwares, Nintendo Switch) e categorias automáticas por loja
- Filtros por loja, alfabeto (A–Z), HD/unidade, recentes, mais jogados e adicionados recentemente
- Biblioteca virtualizada que aguenta 900+ jogos sem travar
- Desinstalação em massa com cálculo real de espaço e proteção de saves
- Capas automáticas via SteamGridDB, com escolha manual de capa e congelamento de capas animadas quando o Ghost está em segundo plano

### Buscar Jogos (fontes externas por plugins)

- Sistema de **plugins de fontes** em sandbox, instaláveis e compartilháveis em pacotes `.ghost`
- Fontes PC e Switch como SteamRIP, AnkerGames, Online-Fix, GameBounty, ZeiGames, Kryoto, AstralGames, SteamUnderground, NXBrew, NSWGF e RomsLab
- Integração com **TorBox** (torrents, magnets e espelhos web) e downloads diretos segmentados que retomam de onde pararam
- Extração automática com 7-Zip / UnRAR, comparação entre fontes e verificação de updates pela data de LAST UPDATE da fonte
- Motores de coleta **Scrapling** e **Obscura** para sites protegidos, com atualização automática

### Lançamentos

- Calendário de lançamentos (Releases.com) com histórico, trailers e notificações dos jogos do dia
- **Checagem de DRM** (Denuvo, quebras) a partir de várias fontes, como r/CrackWatch, SkidrowReloaded e IsItCracked, com status manual definido pelo usuário
- Busca direta do lançamento nas fontes do "Buscar Jogos" com 1 clique

### Alazterflix e Ghost IPTV

- **Alazterflix**: central de filmes e séries com catálogo, "Continuar Assistindo", player Nuvio e integração com a biblioteca e o calendário do **Stremio**
- **Ghost IPTV**: TV ao vivo com listas M3U e EPG, como addon do Alazterflix

### Saves e backup

- **GhostShield**: detecção e snapshot automático de saves de jogos de fontes externas, com restauração em 1 clique
- Backup completo em arquivo `.GhostBackup` e **backup na nuvem (Google Drive)**, com indicador de status no rodapé da biblioteca

### Visual e uso

- Visual **Cyber Neon** com tela de **Personalização** completa (cores, degradês, opacidades, barra de lojas, espaçamentos) e preview ao vivo
- Navegação por controle (gamepad) e modo console
- Atalhos na Área de Trabalho, Menu Iniciar e Steam
- Interface em **Português (Brasil)** e **Inglês**, entre outros idiomas herdados do Heroic

## Desenvolvimento

Requisitos: Node.js 22 ou mais novo e pnpm 10.

```bash
git clone https://github.com/alazter/GhostGamesLauncher.git
cd GhostGamesLauncher
pnpm install
pnpm download-helper-binaries
pnpm start              # modo de desenvolvimento
```

- Checagem de tipos: `pnpm codecheck`
- Lint: `pnpm lint`
- Testes unitários: `pnpm test`
- Build portátil para Windows: `pnpm dist:win`

O histórico detalhado de cada mudança fica em [review.md](review.md) e [alterações.md](alterações.md).

## Licença e créditos

O Ghost Games Launcher é distribuído sob a licença **GPLv3** (veja [COPYING](COPYING)), a mesma do projeto original.

Este projeto é um fork do **[Heroic Games Launcher](https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher)**, criado por Flávio F. Lima e pela comunidade do Heroic. Boa parte da base (integração com Epic, GOG e Amazon, sistema de IPC, gerenciador de downloads) vem do trabalho deles. Apoie o projeto original!

Feito com a ajuda de **[Claude](https://claude.com/claude-code)** (Anthropic) e **[Antigravity](https://antigravity.google/)** (Google), assistentes de programação com IA usados no desenvolvimento do Ghost.

O Ghost também depende de muitos outros projetos:

- Legendary: https://github.com/derrod/legendary (usamos [um fork mantido pelo Heroic](https://github.com/Heroic-Games-Launcher/legendary))
- GOGdl: https://github.com/Heroic-Games-Launcher/heroic-gogdl
- Nile: https://github.com/imLinguin/nile
- Comet: https://github.com/imLinguin/comet
- Heroic-Epic integration exe: https://github.com/Etaash-mathamsetty/heroic-epic-integration
- SteamGridDB: https://www.steamgriddb.com/
- Releases.com: https://www.releases.com/
- TorBox: https://torbox.app/
- Scrapling: https://github.com/D4Vinci/Scrapling
- Stremio: https://www.stremio.com/
- Plataforma de tradução: https://weblate.org/
- Imagens de botões de controle: https://thoseawesomeguys.com/prompts/

Siga e apoie esses projetos também!
