# 🏛️ Padrões e Convenções do Projeto — Ghost Games Launcher

Este documento resume as regras e convenções deste repositório: o que o projeto já adota e as práticas legadas que não devem ser propagadas. As regras completas e o histórico ficam em `.agents/AGENTS.md`, `alterações.md` e na pasta de skills do projeto.

---

## 1. Stack Tecnológica & Versões Vigentes

- **Plataforma alvo**: Windows x64, executável portátil (`electron-builder --win portable`)
- **Linguagem Principal**: TypeScript 5.x
- **Framework Principal**: Electron 43 + electron-vite, React 18 no frontend, Node.js 22+ no backend
- **UI**: CSS/SCSS simples, MUI 5 e FontAwesome, visual Cyber Neon
- **Estado no frontend**: Zustand 4 (`GlobalStateV2.ts`) e o Context legado (`GlobalState.tsx`)
- **Persistência**: `electron-store` 8 (arquivos JSON no `userData`) e `localStorage` para preferências visuais. Não há banco de dados SQL.
- **Testes**: Jest 29 (backend) e Playwright (E2E)
- **Gerenciador de Pacotes**: pnpm 10
- **Motores auxiliares**: Python (Scrapling) e Obscura para coleta em sites protegidos

---

## 2. Convenções Atuais (O que o projeto JÁ adota)

| Elemento                           | Convenção Vigente                                                           | Exemplo                                                             |
| :--------------------------------- | :-------------------------------------------------------------------------- | :------------------------------------------------------------------ |
| **Camadas**                        | `backend` / `preload` / `frontend` / `common`, sem import cruzado           | `src/backend/plugins/`                                              |
| **Comunicação front ↔ back**       | IPC tipado definido em `src/common/types/ipc.ts`                            | `window.api.getGameInfo()`                                          |
| **Imports entre camadas**          | Aliases de caminho                                                          | `import { logInfo } from 'backend/logger'`                          |
| **Componentes React**              | Uma pasta por componente com `index.tsx` + `index.css`/`.scss`              | `components/UI/BulkUninstallModal/`                                 |
| **Lojas (runners)**                | Funções exportadas por módulo, agregadas em `storeManagers/index.ts`        | `'legendary' \| 'gog' \| 'nile' \| 'sideload' \| 'steam' \| 'zoom'` |
| **Chaves de preferências visuais** | `localStorage` com prefixo `heroic_` em `snake_case`                        | `heroic_store_bar_layout`                                           |
| **Pacotes de plugins**             | Pasta em `plugins/<nome>/` e pacote `<nome>-vX.Y.Z.ghost`                   | `plugins/alazterflix-v1.3.3.ghost`                                  |
| **Logs**                           | `logInfo` / `logWarning` / `logError` com `LogPrefix`                       | `logError(err, LogPrefix.Backend)`                                  |
| **Testes**                         | Pasta `__tests__/` ao lado do código                                        | `src/backend/plugins/__tests__/`                                    |
| **Branches**                       | Trabalho diário em `heroic_launcher_WIP/AAAA-MM-DD`, depois merge na `main` | `heroic_launcher_WIP/2026-12-04`                                    |
| **Releases**                       | Título `👻 Ghost vX.Y.Z-beta`, changelog conciso + gaveta `<details>`       | `👻 Ghost v0.4.7-beta`                                              |
| **Idioma**                         | Interface, docs e registros em português (pt-BR)                            | `review.md`, `alterações.md`                                        |

---

## 3. Escudo Anti-Legado (Zonas Proibidas e Dívidas Conhecidas)

> [!WARNING]
> A IA **NUNCA** deve usar estas práticas, mesmo que as encontre em arquivos antigos do projeto.

### 🚫 Práticas Proibidas

- **NÃO USE** `ipcMain` / `ipcRenderer` diretamente (o ESLint bloqueia).
  👉 **USE EM VEZ DISSO**: `addHandler()` / `addListener()` no backend e `window.api` no frontend.
- **NÃO USE** imports do Electron no frontend.
  👉 **USE EM VEZ DISSO**: uma função exposta pelo preload em `src/preload/api/`.
- **NÃO USE** `dialog.showMessageBox`, `window.confirm()` ou `window.alert()` em fluxos novos.
  👉 **USE EM VEZ DISSO**: modais Cyber Neon do próprio app.
- **NÃO CRIE** estado novo no `GlobalState.tsx` legado.
  👉 **USE EM VEZ DISSO**: slices Zustand em `GlobalStateV2.ts`.
- **NÃO USE** `filter: drop-shadow` para brilho neon em ícones/botões (o Electron desenha um quadrado escuro dentro de painéis com `backdrop-filter`).
  👉 **USE EM VEZ DISSO**: `<NeonIcon />` (camadas de traço) para ícones de linha e contorno por `stroke` + `paint-order: stroke` nos ícones preenchidos. Detalhes em `.agents/AGENTS.md` (Regra do Neon no Formato do Ícone).
- **NÃO USE** `querySelectorAll('*')` na sidebar da tela de Lançamentos.
  👉 **USE EM VEZ DISSO**: os seletores de `docs/RELEASES_SIDEBAR_GUIDE.md`.

### 🚫 Zonas Restritas

- **Capas da Biblioteca (Regra Canônica 62)**: não altere tamanho nem proporção (`aspect-ratio: 173/275`) sem pedido explícito e confirmação do usuário.
- **Código herdado só para Linux/macOS** (`src/backend/wine/`, `flatpak/`, `flathub/`): não invista nesses caminhos sem pedido explícito; o alvo é Windows.

### 📝 Dívidas Conhecidas

- Convivência entre `GlobalState.tsx` (Context) e Zustand.
- Nomes herdados do Heroic no código (ex.: prefixo `heroic_`, `com.heroicgameslauncher.hgl` no Flatpak). Mantidos por compatibilidade com dados já salvos.

---

## 4. Tratamento de Erros e Registro

1. **Erros**: lance `Error` com mensagem clara (nunca `throw "string"`) e registre com o logger e o `LogPrefix` certo.
2. **Arquivos**: grave de forma atômica (`.tmp` + `rename`) e evite gravações repetidas para proteger o SSD.
3. **Rede**: requisições externas passam pelas proteções do app (`networkGuard.ts`, `secureDns.ts`), com timeout e limite de tamanho.
4. **Registro de mudanças**: toda alteração de código entra em `alterações.md` com data e hora (Regra Canônica 197). Antes de concluir, rode `pnpm codecheck` e `pnpm test`.
