# Ghost Games Launcher — Instruções para assistentes de código

## Visão geral

O Ghost Games Launcher é um app Electron (TypeScript, React, electron-vite) para **Windows**, distribuído como **executável portátil** (`electron-builder --win portable`). É um fork do Heroic Games Launcher (GPLv3): a base de lojas, IPC e downloads vem do Heroic, e o Ghost acrescenta Steam, plugins de fontes externas, Lançamentos com DRM, Alazterflix, Ghost IPTV, GhostShield e o visual Cyber Neon.

Ainda existem no código partes herdadas do Heroic para Linux e macOS (Wine/Proton, Flatpak, scripts `dist:linux`/`dist:mac`), mas o alvo do projeto é Windows. Não invista em caminhos exclusivos de Linux/macOS sem pedido explícito.

O código tem quatro camadas. Nunca importe entre elas fora da ponte de IPC:

| Camada       | Caminho         | Roda em                                                    |
| ------------ | --------------- | ---------------------------------------------------------- |
| **Backend**  | `src/backend/`  | Processo principal (Node.js)                               |
| **Preload**  | `src/preload/`  | Scripts de preload, ponte main ↔ renderer                  |
| **Frontend** | `src/frontend/` | Processo de renderização (React)                           |
| **Common**   | `src/common/`   | Tipos e utilitários compartilhados, sem código de processo |

## Regras do projeto (leia antes de mexer)

- **Regra Canônica 62**: nunca altere tamanho, largura, altura ou proporção (`aspect-ratio: 173/275`) das capas da Biblioteca sem pedido explícito e confirmação do usuário.
- **Regra Canônica 197**: toda alteração de código é registrada em `alterações.md` com data e hora (`[DD/MM/AAAA às HH:MM]`), motivação, o que foi feito, arquivos e impacto. Consulte o arquivo antes de programar para reaproveitar padrões.
- **Regra Canônica 199 ("boa noite" = Aprovação, Commit, Merge e Push)**: quando o usuário enviar **"boa noite"**, tudo deve ser automaticamente validado/aprovado (`pnpm run codecheck` com 0 erros + testes Jest afetados), documentado (`review.md` e `alterações.md`, sem bytes NUL) e enviado ao GitHub sem pedir confirmação extra: sincronizar `origin/main`, criar/atualizar `heroic_launcher_WIP/AAAA-MM-DD`, `commit`, `push`, fazer `merge` na `main`, `push` na `main` e confirmar árvore limpa.
- O resumo diário das mudanças fica em `review.md`. Regras de release e de agentes ficam em `.agents/AGENTS.md`.
- Nada de diálogos nativos brancos do Windows (`dialog.showMessageBox`) em fluxos novos: use os modais Cyber Neon do app.
- Brilho neon em ícones/botões nunca usa `filter: drop-shadow` (vira um quadrado escuro dentro de painéis com `backdrop-filter`): use `<NeonIcon />` (camadas de traço no formato do ícone) ou contorno por `stroke` + `paint-order: stroke`. Ver a Regra do Neon no Formato do Ícone em `.agents/AGENTS.md`.
- Textos de interface, documentação e commits de docs são em **português (pt-BR)**.

## Comunicação por IPC (padrão crítico)

Toda comunicação frontend↔backend passa por um sistema de **IPC tipado**. Importar `ipcMain`/`ipcRenderer` diretamente é **proibido pelo ESLint**.

1. **Defina o canal** em `src/common/types/ipc.ts`: `SyncIPCFunctions` (sem resposta), `AsyncIPCFunctions` (pedido/resposta) ou `FrontendMessages` (backend → frontend)
2. **Registre o handler** em `src/backend/` com `addHandler()`, `addListener()` ou `sendFrontendMessage()` de `src/backend/ipc.ts`
3. **Exponha ao frontend** em `src/preload/api/` com `makeHandlerInvoker()`, `makeListenerCaller()` ou `frontendListenerSlot()` de `src/preload/ipc.ts`
4. **Chame no frontend** via `window.api.suaFuncao()`

## Lojas (Store Managers)

As lojas são abstraídas por duas interfaces em `src/common/types/`: `GameManager` (instalar, abrir, atualizar, reparar etc.) e `LibraryManager` (informações da biblioteca, updates).

Cada runner tem sua pasta em `src/backend/storeManagers/` e é agregado em `gameManagerMap` e `libraryManagerMap` (`src/backend/storeManagers/index.ts`):

- `legendary` (Epic), `gog`, `nile` (Amazon), `sideload` (jogos e programas adicionados manualmente), `steam` (conta Steam, downloads monitorados por `queueWatcher`/`processWatcher`) e `zoom` (experimental, herdado do Heroic, atrás de feature flag).
- `connectedAccounts/` guarda integrações de contas extras, como o cache local do Ubisoft Connect.

## Áreas próprias do Ghost

- **Plugins e fontes externas** (`src/backend/plugins/`, pacotes em `plugins/`): sandbox de plugins (`pluginManager.ts`, `pluginHost.ts`, `networkGuard.ts`), fontes PC e Switch (`pcSources.ts`, `romSources.ts`), TorBox (`torboxClient.ts`), downloads segmentados (`rangedDownload.ts`), Online-Fix, extração (`archiveTools.ts`), saves GhostShield (`piratasSaveKnowledge.ts`) e motores Scrapling/Obscura (`sourceEngines.ts`). Plugins são empacotados em `.ghost` (`pluginPacker.ts`).
- **Lançamentos** (`src/backend/releases/`, tela `src/frontend/screens/Releases/`): coleta do Releases.com, arquivo local (`archive.ts`) e checagem de DRM (`drm*.ts`). Ao mexer na sidebar, siga `docs/RELEASES_SIDEBAR_GUIDE.md`.
- **Alazterflix / Ghost IPTV / Stremio**: tela `src/frontend/screens/Alazterflix/`, servidor IPTV em `ghostIptvServer.ts`, Stremio em `stremioLibraryService.ts`.
- **Backup**: `src/backend/backup/` (arquivo `.GhostBackup` e backup em nuvem no Google Drive).
- Documentação de cada subsistema fica em `docs/` (ex.: `EXTERNAL_GAMES.md`, `SOURCE_ENGINES.md`, `PLUGIN_SHARING.md`).

## Convenções do frontend

- **Componentes** em `src/frontend/components/UI/`, cada um na sua pasta com `index.tsx` + `index.css`/`index.scss`.
- **Telas** em `src/frontend/screens/` (Library, Game, Settings, Personalization, ExternalGames, Releases, Plugins, Alazterflix, DownloadManager etc.).
- **Estado**: `GlobalState.tsx` (Context legado) convive com slices **Zustand** em `GlobalStateV2.ts`. Prefira Zustand para estado novo.
- **Estilo**: CSS/SCSS simples (sem CSS Modules), seguindo a paleta Cyber Neon (ciano `#00ffff`, fundo `#131a20`) e as variáveis do sistema de design (`doc/frontend_design_system.md`). Muitas preferências visuais ficam no `localStorage` com prefixo `heroic_` e são editadas na tela de Personalização.
- **Aliases**: importe como `'backend/...'`, `'frontend/...'`, `'common/...'`, nunca com caminhos relativos longos entre camadas.

## Logs

Use o logger de `backend/logger`:

```ts
import { logInfo, logWarning, logError, LogPrefix } from 'backend/logger'
```

O primeiro argumento é string ou array; o segundo é um `LogPrefix`.

## Fluxo de desenvolvimento

```bash
pnpm install
pnpm download-helper-binaries
pnpm start                 # modo dev com HMR
```

- **Tipos**: `pnpm codecheck` (`tsc --noEmit`)
- **Lint**: `pnpm lint`
- **Testes unitários**: `pnpm test` (Jest). Testes ficam em `__tests__/` ao lado do código.
- **E2E**: `pnpm test:e2e` (Playwright, pasta `e2e/`)
- **Build portátil Windows**: `pnpm dist:win`; release publicada: `pnpm release:win`
- **Branches**: o trabalho do dia vai em `heroic_launcher_WIP/AAAA-MM-DD` e depois entra na `main` (gatilho automático ao receber **"boa noite"** — Regra Canônica 199: validar, commitar, mesclar na `main` e dar `push`). Releases seguem `.agents/AGENTS.md` (título `👻 Ghost vX.Y.Z`).

## Testes

- Testes do backend usam `jest.clearAllMocks()` no `beforeEach`.
- O Jest está configurado só para o backend (`projects: ['<rootDir>/src/backend']`). Se criar testes de frontend, faça mock de `window.api` para os testes não travarem em promises sem resposta.
- E2E usa `CI=e2e` para habilitar stubs de IPC de teste (`addTestOnlyListener`).

## Convenções gerais

- **Runner**: `'legendary' | 'gog' | 'sideload' | 'nile' | 'zoom' | 'steam'`. Use sempre esse tipo e os mapas de managers, sem lógica de loja espalhada.
- **Persistência**: `electron-store` com wrappers tipados (`TypeCheckedStoreBackend`/`TypeCheckedStoreFrontend`). O schema é a interface `StoreStructure` em `src/common/types/electron_store.ts`. Evite gravações repetidas (o app protege o SSD com dirty-check e escrita em lote).
- **i18n**: `i18next`, com locales em `public/locales/`. Os idiomas principais do Ghost são `pt_BR` e `en`.
- **Sem imports diretos do Electron no frontend**: tudo passa por `window.api` (regra `no-restricted-imports` do ESLint).
