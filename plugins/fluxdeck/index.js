// Publica em plugins_data/com.ghost.fluxdeck.json os jogos instalados.
// Confere quando o Ghost abre e depois 1 vez por dia. Lista igual: nao grava.
const DAY = 24 * 60 * 60 * 1000

async function check() {
  try {
    const games = await ghost.library.getInstalledGames()
    await ghost.storage.setBatch({ format: 1, games })
  } catch (error) {
    ghost.warn(`Lista nao entregue: ${String(error)}`)
  }
}

// A Biblioteca ainda esta carregando quando os plugins ligam.
setTimeout(check, 15000)
setInterval(check, DAY)
