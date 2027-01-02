# TODO — Ghost Games Launcher

Lista curta do que está pendente. O histórico do que já foi feito fica em [review.md](review.md), [alterações.md](alterações.md) e na seção "Concluídos Recentemente" de [.agents/AGENTS.md](.agents/AGENTS.md).

**Versão atual:** `0.5.10-beta` (02/01/2027)
**Branch de trabalho:** a do dia, no formato `heroic_launcher_WIP/AAAA-MM-DD`, que entra na `main` ao final. Em 05/12/2026 todas as branches datadas já estavam na `main`.

---

## 📋 Pendente

- [ ] **Testar o bug do nome de jogo que volta ao valor antigo** depois de editado na biblioteca. A correção já está no código (`InlineGameSettings.tsx` e `EditGameDialog`), falta validar no app seguindo o roteiro de [verificar_se_esses_bugs_ainda_persistem.md](verificar_se_esses_bugs_ainda_persistem.md).
- [ ] Revisar documentos que ainda falam do Heroic original (ex.: `CONTRIBUTING.md`, `Support.md`, `CODE_OF_CONDUCT.md`, templates em `.github/`).

## 💡 Ideias / Futuro

- [ ] _(adicione aqui)_

---

## 🚀 Como rodar o projeto

```bash
pnpm install
pnpm download-helper-binaries
pnpm start
```

Antes de fechar uma tarefa: `pnpm codecheck` e `pnpm test`, e registre a mudança em `alterações.md` (Regra Canônica 197).
