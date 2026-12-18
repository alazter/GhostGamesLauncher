import { existsSync, readFileSync } from 'graceful-fs'
import { basename, isAbsolute, join, relative } from 'path'

/**
 * Recomps que chegam como "kit de instalação" (o RecompLauncher marca com setup_required): o zip traz só um
 * Setup.exe, que escolhe a ROM, baixa as ferramentas e compila o jogo no PC do usuário (ex.: HWDER Setup.exe).
 * O executável do jogo só existe depois desse setup, e às vezes fora da pasta do recomp. Sem isto a instalação
 * falhava com "Não encontrei o executável do recomp": agora o setup vira o programa do card até o jogo existir.
 */

/** Desinstaladores, redistribuíveis, crash handlers e atualizadores nunca são o programa do recomp. */
const NOT_PROGRAM = /unins|redist|vc_?redist|dxsetup|crash|updater/i

/** .exe que é instalador/launcher do kit (Setup, Installer, Launcher, Configuration). */
export function isSetupProgram(file: string): boolean {
  const name = basename(file)
  if (!/\.exe$/i.test(name) || NOT_PROGRAM.test(name)) return false
  return /setup|install|launcher|config(?:uration|urator)?\b/i.test(name)
}

/**
 * Quando a pasta não tem o .exe do jogo, o instalador do kit é o programa: launcher > configuração > setup >
 * instalador, o mais raso primeiro.
 */
export function pickSetupProgram(
  directory: string,
  exes: string[]
): string | undefined {
  const rank = (name: string) =>
    /launcher/i.test(name)
      ? 0
      : /config(?:uration|urator)?\b/i.test(name)
        ? 1
        : /setup/i.test(name)
          ? 2
          : 3
  return exes
    .filter(isSetupProgram)
    .map((exe) => ({
      exe,
      rank: rank(basename(exe)),
      depth: relative(directory, exe).split(/[\\/]/).length
    }))
    .sort((a, b) => a.rank - b.rank || a.depth - b.depth)[0]?.exe
}

interface SetupKitRecipe {
  /** Pasta de dados padrão do setup (em %LOCALAPPDATA%). */
  localFolder: string
  /** Arquivo, na pasta padrão, onde o setup lembra uma pasta de dados escolhida pelo usuário, e o campo. */
  prefs?: { file: string; key: string }
  /** Executável do jogo compilado, relativo à pasta de dados. */
  game: string
  /** Versão do kit, relativa à pasta instalada do recomp. */
  kitVersion?: string
  /** Versão que compilou o jogo (relativa à pasta de dados) e o campo. */
  builtVersion?: { file: string; key: string }
}

/** Kits conhecidos (o próprio projeto documenta onde o jogo compilado fica). */
const SETUP_KITS: Record<string, SetupKitRecipe> = {
  // github.com/blocker-3/HWDER, docs/windows-setup.md e tools/setup_bridge.py: Data folder padrão
  // %LOCALAPPDATA%\HWDER (outra escolhida fica em setup-prefs.json "data"), jogo em play\hwder.exe e a versão
  // que o compilou em setup-inputs.json "built_version" (o kit traz source\version.txt).
  hwder: {
    localFolder: 'HWDER',
    prefs: { file: 'setup-prefs.json', key: 'data' },
    game: join('play', 'hwder.exe'),
    kitVersion: join('source', 'version.txt'),
    builtVersion: { file: 'setup-inputs.json', key: 'built_version' }
  }
}

function readJsonField(file: string, key: string): string | undefined {
  try {
    const value = (
      JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    )[key]
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
  } catch {
    return undefined
  }
}

/**
 * Jogo já compilado pelo setup de um kit conhecido, só quando foi compilado pela mesma versão do kit instalado
 * (depois de uma atualização o setup precisa rodar de novo, então o Ghost continua abrindo o setup).
 */
export function setupKitGame(
  id: string,
  installDirectory: string,
  localAppData = process.env.LOCALAPPDATA
): string | undefined {
  const recipe = SETUP_KITS[id]
  if (!recipe || !localAppData) return undefined
  const base = join(localAppData, recipe.localFolder)
  const chosen = recipe.prefs
    ? readJsonField(join(base, recipe.prefs.file), recipe.prefs.key)
    : undefined
  const folders = [chosen, base].filter(
    (folder): folder is string => !!folder && isAbsolute(folder)
  )
  let kit: string | undefined
  if (recipe.kitVersion)
    try {
      kit =
        readFileSync(join(installDirectory, recipe.kitVersion), 'utf8')
          .split(/\r?\n/)[0]
          .trim() || undefined
    } catch {
      kit = undefined
    }
  for (const folder of folders) {
    const game = join(folder, recipe.game)
    if (!existsSync(game)) continue
    if (kit && recipe.builtVersion) {
      const built = readJsonField(
        join(folder, recipe.builtVersion.file),
        recipe.builtVersion.key
      )
      if (built !== kit) continue
    }
    return game
  }
  return undefined
}
