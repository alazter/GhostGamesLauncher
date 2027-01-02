# Changelog — Ghost Games Launcher

Resumo das versões do Ghost Games Launcher. As notas completas de cada versão ficam nas [releases do GitHub](https://github.com/alazter/GhostGamesLauncher/releases), e o detalhamento técnico fica em [review.md](review.md) e [alterações.md](alterações.md).

> O histórico do Heroic Games Launcher (versões 1.x e 2.x), de onde este projeto foi derivado, está no [repositório original](https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher/releases).

## 0.5.10-beta — 02/01/2027

- 🧹 **Liberação Automática de Memória RAM na Bandeja / Minimizado & Streaming de Capas Grandes/Animadas**: esvazia a cache de capas em RAM (`clearImageMemoryCache`) e devolve memória ao Windows via GC do V8 quando o Ghost fica na bandeja ou minimizado (mantendo todas as capas em disco), além de transmitir capas grandes/animadas (até 40 MB) diretamente em streaming sem duplicar buffers na RAM do processo principal.
- ⚡ **Cache de Leitura JSON do `localStorage` na Biblioteca (`storedJson.ts`)**: evita reinterpretar megabytes de `heroic_custom_stores` e `heroic_game_assignments` a cada card desenhado na Biblioteca, eliminando centenas de MB de lixo na memória e segundos de CPU durante a navegação.
- 🚀 **Varredura de Pastas Recomp ~10x Mais Rápida (`listFolderRecursive`)**: substitui listagens recursivas custosas por `readdir(..., { recursive: true, withFileTypes: true })`, reduzindo a varredura de bibliotecas extensas de ROMs de ~13 s para ~1,2 s de CPU.
- 📅 **Backup Consolidado no Scanner de Lançamentos**: consolida o salvamento de preferências em uma única cópia ao fim da verificação de lançamentos do dia em vez de reenviar vários MB a cada 3 jogos.

## 0.5.9-beta — 01/01/2027

- 🔐 **Cofre Seguro & Backup Criptografado de Contas (TorBox, AnkerGames e TMDB)**: nova seção **"Contas no backup"** protegida por senha dedicada (mín. 12 caracteres) para levar/restaurar credenciais sempre criptografadas no backup local e na nuvem (nunca em texto aberto), persistência automática do login AnkerGames no cofre do sistema (`safeStorage`) entre sessões e criptografia transparente do token TMDB em disco.
- 🔄 **Atualizador do Ghost Resiliente a Rate-Limit da API do GitHub & Verificação Periódica**: plano B automático pelo feed Atom e páginas públicas do GitHub quando a API REST atinge o limite de 60 consultas/hora (`403`), checagem periódica automática enquanto o Ghost fica na bandeja, preservação do aviso em falhas momentâneas e exibição real de erros na busca manual.
- 📌 **Autocura de Atalhos do Windows (Menu Iniciar, Barra de Tarefas e Início Automático)**: garante que atalhos do Menu Iniciar, pinos da Barra de Tarefas e inicialização automática sempre apontem para o executável portátil mais recente (evitando pastas temporárias, `dist\win-unpacked` ou versões antigas).
- 🌐 **Recuperação Automática de Hosters com Falha de Rede/TLS/DNS no Download Direto**: detecta quedas de conexão do servidor de hospedagem (além de HTTP `5xx`/`404`/`410`/`429`) sem confundir com cancelamento ou queda de internet do usuário, avançando para o próximo espelho ou reabrindo a página do jogo com aviso claro.

## 0.5.8-beta — 31/12/2026

- 🔌 **Nova permissão `library:read` para plugins e integração oficial com o Fluxdeck (`com.ghost.fluxdeck` v1.0.0)**: plugins autorizados agora podem ler a lista de jogos instalados (`ghost.library.getInstalledGames()`) e receber avisos de mudanças (`ghost.library.onChanged()`) em modo somente leitura, sem acesso a contas nem à rede, permitindo que o novo plugin Fluxdeck mantenha `plugins_data/com.ghost.fluxdeck.json` atualizado apenas quando a biblioteca muda.
- 🎮 **Hooks de ciclo de vida de jogo (`onGameLaunched` e `onGameExited`) ativados para plugins**: eventos de abertura e fechamento de jogos agora são disparados de verdade para plugins com a permissão `game-lifecycle`, trazendo `id`, `appName` e `runner`.

## 0.5.7-beta — 25/12/2026

- 🔍 **Novo Menu Interativo da Bandeja do Sistema (Windows)**: busque e inicie jogos instalados diretamente pelo clique direito no ícone da bandeja (aceita iniciais e ignora acentos), com seções **"Jogados Recentemente"**, **"Jogos Favoritos"** (até 5 com estrela) e **"Horas Jogadas"** — janelinha criada sob demanda e destruída ao fechar, sessão 100% em memória sem cache em disco nem desgaste de SSD/NVMe.
- ⚡ **Sincronização Inteligente de Lojas & Detecção de Novos Jogos Sem Timers em Segundo Plano**: serialização exclusiva por loja (`runExclusive`) impedindo colisões entre comandos CLI concorrentes (ex.: `legendary cleanup` × `legendary list`), detecção automática de jogos comprados/resgatados ao fechar páginas de lojas abertas no Ghost (com cota diária leve) e pulo inteligente de listagens redundantes.
- 💾 **Migração do Backup de Preferências Para Fora do `config.json` & Otimizações de Cache**: move `localStorageBackup` para `store/preferences-backup` com verificação pós-escrita e adiciona `fileSignature()` para evitar releituras desnecessárias em disco.

## 0.5.6-beta — 24/12/2026

- 🎬 **Servidor de torrent integrado no Alazterflix / Nuvio (`nuvio-engine` v0.1.45-beta)**: reproduza streams de torrent (Stremio / `infoHash`) diretamente no Ghost sem precisar do Stremio instalado — liga sob demanda em processo isolado, roda apenas em memória (sem gravar no disco e sem upload), serve o vídeo exclusivamente em `127.0.0.1` com token único, traz overlay de conexão com botão **Cancelar** e atualiza junto com o Nuvio Addon com verificação SHA-256.
- 🛡️ **Correção de `ENOENT` no backup de saves com apenas logs/cache ao concluir instalações/atualizações**: garante criação da pasta antes de gravar `.ghost-save-manifest.json` no ramo vazio de `copySaveSnapshot()` e padroniza `saveFiles()` em todo o ciclo de substituição e restauração de jogos externos.

## 0.5.5-beta — 20/12/2026

- ⚡ **Fim do congelamento de ~20s ao encerrar jogos e Recomps (`killPatternsAsync`)**: todos os executáveis do jogo são finalizados em uma única chamada assíncrona de `taskkill` com timeout de segurança de 15s (Sideload/Recomps e Epic/Legendary), mantendo a interface 100% responsiva ao fechar pelo gamepad ou botão Parar.
- 🎮 **Refinamento completo do atalho de saída no gamepad**: desativado por padrão em jogos não configurados (evitando fechamentos acidentais), nova chave **Global ligado / Global desligado** nas Configurações Gerais (`globalGamepadExitEnabled`), preenchimento automático com `Select + Start` ao escolher *Por jogo* e recarga ao vivo com o jogo aberto (trocar ou desativar o atalho vale imediatamente sem precisar reiniciar o jogo).

## 0.5.4-beta — 20/12/2026

- 🚀 **Downloads GOG ultra-rápidos sem travar em `0.00 MiB/s`**: atualização do `gogdl` (`v1.3.0` → `v1.4.1`), novo túnel local multi-DNS + Stall-Guard de CDN (`gogCdnProxy`) que bane edges estrangulados automaticamente e bloqueio de falsas instalações concluídas de 0 B.
- ⚙️ **Auto-updater seguro & empacotamento sincronizado dos 4 motores oficiais (`gogdl`, `legendary`, `nile`, `comet`)**: gerenciamento direto em **Plugins → Motores** com verificação SHA-256, smoke test `--version`, trava de compatibilidade `major`, rollback instantâneo e empacotamento garantido em cada build.
- 🕹️ **Catálogo Recomp completo (38 plataformas / 3.443 entradas) & caminhos não-ASCII**: busca inteligente romano ↔ arábico (`IV` ↔ `4`), inclusão de projetos `pc`/`mobile`/`other`, logos vetoriais para todas as 38 plataformas do RecompLauncher e compatibilidade automática no Windows para ROMs/pastas com `™`, `®` ou acentos.
- 🛡️ **GhostShield com base PCGamingWiki offline, autocura de atualizações externas e recuperação de hosters HTTP `5xx`/`404`/`410`/`429`**: base semanal PCGamingWiki/Ludusavi de saves, autocura segura de `.ghost-install.json` e atualização na mesma loja para jogos com ID sintético, salto automático de hosters quebrados sem abrir janelas pretas vazias e banner sem sobreposição.
- ⬇️ **Fila unificada de atualizações & UX**: novos `UpdateQueueCard` com botões neon em *Downloads*, diálogo de troca de origem do jogo (`GameOriginDialog`) e ciclo de logo Recomp/Console (`RecompLogoCycle`).

## 0.5.3-beta — 17/12/2026

- 🎮 **Atalho configurável no gamepad (2 ou 3 botões) para fechar jogos**: suporte global e por jogo (`Global` / `Por jogo` / `Desativado`), motor duplo (helper nativo XInput oficial sem botão fantasma `Guide` + WinMM + monitor WGI em segundo plano com `120ms`), gravação ao vivo e atalhos rápidos (`Select + Start`, `L3 + R3`, `LB + RB + Start`).
- 🕹️ **Evolução em Recomps**: normalização automática da flag `NoCrypto` em ROMs 3DS descriptografadas em cópia isolada, ícones da plataforma Git (GitHub/GitLab/Codeberg/Forgejo) + link abrindo direto "Detalhes do Jogo" do Recomp, cards coloridos (azul suave para Recomps, violeta suave para ROMs), `setupKit`, suporte a arquivos Wii U, destino automático `<HD>\Alazter Games\Recomps\<jogo>` ao mover jogos Recomp e preservação da loja escolhida na Edição em Massa.
- 🌐 **Catálogo completo do Kryoto & 2 novas fontes retrô**: busca e catálogo completo do **Kryoto** (~4.806 jogos via API JSON `/api/games/cards`), novas fontes **RetroVault** e **Vimm's Lair**, atribuição padrão em **Piratas** com realocação livre e logos oficiais locais (sem ícones quebrados) no card **Versão / Loja** das Configurações do Jogo.
- ⬇️ **Navegação direta Downloads ↔ Painel do Jogo**: clicar em qualquer card de *Downloads* abre diretamente o painel/configurações do jogo com o novo botão circular **"Voltar para Downloads"** ao lado (ou no lugar) do Play.
- 📅 **Lançamentos & Desempenho**: melhorias na persistência/navegação do catálogo de Lançamentos, cache de tamanho em disco na Biblioteca e refinamentos na Sidebar.

## 0.5.2-beta — 15/12/2026

- ⚡ **Inicialização muito mais rápida e executável portátil muito mais leve**: limpeza automática de chunks obsoletos em `build/assets`, remoção de binários Linux/macOS e cópias duplicadas de motores do `app.asar`, sourcemap separado do `main.js`, cache de leitura no `electron_store` e eliminação do congelamento ao buscar jogos ou mover a janela entre monitores.
- 🎮 **4 novas fontes de consoles & addon Wii U Downloader**: DLPSGame, OrbisPatches (PS4), Wii U Downloader (com card dedicado em Plugins) e Ziperto.
- 🕹️ **Avanços em Recomps**: expansão automática de 35 projetos multi-jogos (147 títulos individuais), tag "Baseado em `<Console>`" com logo oficial, fila manual ("Aguardar ROM Compatível" / "Baixar Mais Tarde"), extras/notas (DLSS, módulos PS4, bundle Switch, verificação de hash), isolamento `recompdata` e filtro de lixo em backups de saves.
- 🏷️ **Tags personalizadas nas capas da Biblioteca (`CoverTag`)** com editor, chips e fitas preservando integralmente o tamanho e proporção das capas.
- 🌐 **Correções definitivas de download direto**: liberação do relay `tunnel5.dlproxy.uk` do DataNodes para SteamUnderground e fontes nativas, download direto automático no AstralGames (`*.zeppla.online`, `mocha.my`, `pearcrypt.lol`) e seleção exata do ZeiLink real no ZeiGames (bloqueando `/files/` e Online Fix).

## 0.5.1-beta — 12/12/2026

- 🎮 Grande evolução nos **Recomps**: extrator nativo de jogos de Switch (`prod.keys` e updates preenchidos automaticamente), pré-validação nativa de `.nup` (TOC/Title ID/Build ID) e verificação direta de Title ID em `.nsp`/`.nsz`/`.xci`/`.xcz` sem `prod.keys`, compilação automática headless do *Super Mario 3D Land Recompiled*, equivalência `.cci`↔`.3ds` (NCSD/NCCH), indicação copiável da **ROM compatível** e reconciliação de capas em recomps homônimos.
- 🕹️ Novo card **"Plataforma e Recomp"** na aba Geral das Configurações do Jogo com 35 logos vetoriais oficiais de consoles, nome oficial e link direto para o projeto, além da distribuição por coluna (`1 5 / 2 6 / 3 7 / 4 8`) e numeração em *Organizar Seções*.
- ✏️ Edição instantânea de nomes de jogos sem travamentos nem explosão de logs, agora com suporte a nomes longos de até 64 caracteres em no máximo 2 linhas no `HeroPanel`, configurações e fallback de capa.
- ⚡ Descoberta paralela de chunks na busca do **AstralGames** com cancelamento imediato (`AbortSignal.any`) e padronização de cards Recomp em *Downloads* / *Concluídos* + correção de ícones neon no spinner.

## 0.5.0-beta — 10/12/2026

- 🎮 Ecossistema completo de **Recomps** (`RecompLauncher`) na Busca, Biblioteca, Plugins e Downloads: associação automática de ROMs, fila numerada, selo antivírus "Seguro", avaliações de jogadores, preparo direto pela Biblioteca e remoção do logo duplicado nas capas Recomp.
- 📦 Novo sistema de **Backup em `.zip` em streaming sem limite de tamanho** (`GhostBackup.zip`) com envio incremental na nuvem, pacotes de capas/plugins/configurações, aplicação direta dos saves nas pastas dos jogos na restauração e resiliência no encerramento (`abortGrace` + `pendingUpload`).
- ✨ Redesign visual com neon no formato exato do ícone (sem `drop-shadow`), sidebar mais nítida no hover/seleção e Configurações do Jogo mais compactas com card Versão + Loja em uma linha.
- 🛡️ Fim do loop de verificação Cloudflare na tela de Lançamentos (`Releases.com`) com janela isolada e botão "Confirmar verificação".
- 🔧 Auto-cura de `syncpoint` corrompido na Amazon Games (Nile) com aviso claro de sessão expirada.
- 🧹 Limpeza geral de ESLint/Prettier/i18n e suíte E2E reabilitada no Windows e Linux CI.

## 0.4.9-beta — 05/12/2026

- 🔄 Correção definitiva na abertura automática da nova versão após o auto-update (`setLaunchAfterExit`), iniciando o novo executável somente depois do encerramento limpo da instância anterior (sem disputa de instância única ou pasta de dados).
- 🛡️ Remoção imediata do ícone da bandeja (`destroyTrayIcon`) e proteção contra o erro bloqueante `"Object has been destroyed"` durante o encerramento do launcher.

## 0.4.8-beta — 05/12/2026

- 📐 Painel de detalhes em Buscar Jogos mais compacto e ergonômico, com barra de busca fixa (`sticky`) ao rolar.
- 💾 Correção no debounce do backup de `localStorage` (`syncLocalStorageToBackend`), evitando travamentos no backup automático e destravando o CI dos motores (Scrapling 0.5.2).
- 📚 Documentação oficial (`README`, `CHANGELOG`, `TODO`, padrões e instruções) totalmente atualizada para o Ghost Games Launcher.
- 🧪 Ajuste no workflow E2E do GitHub Actions usando `github.workspace`.

## 0.4.7-beta — 04/12/2026

- 🎮 5 novas fontes PC: GameBounty, ZeiGames, Kryoto, AstralGames e SteamUnderground.
- ☁️ Download de espelhos pelo TorBox Web.
- ⏬ Download segmentado mais resistente a quedas, com retomada.
- 🗂️ Agrupamento das fontes pela build mais recente e títulos mais limpos.
- 💾 Recuperação automática do `archive.json` de Lançamentos quando ele é corrompido após desligamento abrupto.
- 🎨 Rodapé da tela de Lançamentos harmonizado com o resto da tela.

## 0.4.4-beta a 0.4.6-beta — 22/11 a 28/11/2026

- 🛡️ Auditoria geral com 51 correções de segurança, desempenho, uso de SSD e estabilidade.
- 📺 Ecossistema Stremio no Alazterflix: biblioteca com progresso, calendário de séries e mídias locais.
- 🔍 Novos leitores de DRM (SkidrowReloaded, IsItCracked, CrackWatch) e CI mais robusto.
- 📡 Backup das fontes e listas M3U do Ghost IPTV junto com o backup do Ghost.
- 🖼️ Capas animadas congelam quando outra janela está em foco.
- 🗑️ "Deletar do Computador" e "Remover da Biblioteca" corrigidos, filtro por HD/unidade e desinstalação em massa.

## 0.4.0-beta a 0.4.3-beta — 06/11 a 16/11/2026

- 📡 Ghost IPTV oficial como addon do Alazterflix, com sincronização real.
- 🔄 Atualização automática dos motores Scrapling e Obscura.
- 🌐 Desbloqueio do Releases.com (Turnstile) e proxy de imagens com sessão.
- ⚡ Menos uso de CPU e GPU (fim de repaints e janelas ocultas desnecessárias).
- 🔑 Correções de login da Amazon (Nile) e troca de conta na Epic.
- ▶️ Correção do erro 153 nos trailers do YouTube em Lançamentos.

## 0.3.9-beta — 21/10/2026

- 💽 Modal "Mover Jogo de HD".
- 🧾 Novo painel de detalhes em Buscar Jogos, com fontes lado a lado.
- 🖼️ Prioridade de capas: AnkerGames, Google Imagens e SteamGridDB.
- 📦 Extração com 7-Zip / UnRAR e retomada no TorBox.

_Entre a 0.3.9 e a 0.4.0 entraram também o player Nuvio, a integração com Stremio e o suporte a links do IMDb no Alazterflix._

## 0.3.4-beta a 0.3.8-beta — 16/10 a 18/10/2026

- 🔧 Seletor de motores de coleta de Lançamentos (Electron, Scrapling, Obscura).
- 🧲 Torrent do Online-Fix baixado em segundo plano, sem janela.
- 🧰 Vínculo de executáveis da loja "Softwares" nos scripts antes/depois do jogo.
- 🩹 Auto-cura de executáveis portáteis renomeados e leitor do r/CrackWatch.
- 🏷️ Editor manual de status de DRM e updates pela data de LAST UPDATE.
- 🔀 Seletor de lojas na janela de download e compartilhamento de plugins `.ghost`.

## 0.3.0-beta a 0.3.3-beta — 26/09 a 15/10/2026

- 🔒 Trava de versão, manifesto físico `.ghost-manifest.json` e selo GhostShield.
- 🧲 Resolução de torrents do Online-Fix e desbloqueio do MegaDB no SteamRIP.
- 🛍️ Vitrine dinâmica em Buscar Jogos com Scrapling e Obscura.
- 🪟 Redesign Cyber Neon da janela de escolha de download e cache local do Ubisoft Connect.

## Até a 0.2.9-beta — até 25/09/2026

Primeiras versões alpha e beta do Ghost. Os principais marcos foram:

- Atualizador interno que baixa e abre a nova versão portátil.
- Scanner de jogos locais e busca de capas em paralelo.
- Backup e restauração, inclusive na nuvem, com widget de status.
- Tela de Lançamentos, AdBlocker de rede / DoH e seletor de idioma PT-BR / EN.
- Suporte completo à conta Steam, com downloader nativo.
- Sistema de plugins de fontes, GhostShield e gerenciador de downloads Cyber Neon.
- Tela de Personalização e visual Cyber Neon.

Os detalhes estão nas seções 1 a 39 do [review.md](review.md).
