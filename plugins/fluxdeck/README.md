# Fluxdeck

Liga o Ghost ao Fluxdeck. Escreve `plugins_data/com.ghost.fluxdeck.json`:

- `format`: versao do formato (1)
- `games`: jogos instalados (`id`, `title`, `runner`, `installPath`, `executable`)

Confere ao abrir o Ghost e depois 1 vez por dia. Se a lista for igual, nao grava.

Nao usa a internet, nao le contas e nao muda nada na Biblioteca. Uma integracao
nova entra como um campo novo neste mesmo arquivo.
