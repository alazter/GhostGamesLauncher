/**
 * Recomps (ports nativos de jogos de console) vindos do catálogo público do
 * RecompLauncher (https://github.com/elripalda/RecompLauncher, GPL-3.0).
 * O Ghost lê só o catálogo; download, ROM e instalação seguem as pastas
 * definidas pelo usuário no Ghost.
 */

export type RecompRomHow = 'flag' | 'folder' | 'self' | 'args' | 'none'

/** Avaliações dos jogadores no RecompLauncher (API pública dele), para a janela de detalhes. */
export type RecompScan = 'green' | 'yellow' | 'pending' | 'red'

export interface RecompFeedback {
  /** Nota (0 a 100) da versão atual e de todas as versões. */
  score?: number
  allScore?: number
  /** Total de avaliações e quantas em cada veredito. */
  total: number
  verdicts: { runs: number; issues: number; broken: number }
  current?: { version: string; score: number; total: number }
  /** Nota por sistema (windows, linux, deck, macos, android). */
  systems: Array<{ id: string; score: number; total: number }>
  /** Relatos mais recentes: veredito, sistema, versão, máquina e quando. */
  reports: Array<{
    verdict: 'runs' | 'issues' | 'broken'
    system: string
    version: string
    specs: string
    note?: string
    when: string
  }>
  /** Pessoas que adicionaram o recomp à biblioteca do RecompLauncher. */
  interest?: number
}

export interface RecompEntry {
  id: string
  name: string
  /** Sistemas em que o recomp roda (windows, linux, macos, android). */
  systems?: string[]
  /** Jogo original (ex.: The Legend of Zelda: Majora's Mask). */
  game: string
  origin: string
  originName: string
  repo: string
  /** Onde o projeto publica as releases (o RecompLauncher aceita GitHub, GitLab e Forgejo). */
  host?: 'github' | 'gitlab' | 'forgejo'
  /** Página do projeto (GitHub, GitLab ou o servidor Forgejo do desenvolvedor). */
  repoUrl?: string
  /** Nome do site do projeto, para os rótulos ("GitHub", "GitLab", "git.magicbean.dev"). */
  hostName?: string
  tag: string
  version: string
  releasedAt?: string
  size?: string
  blurb?: string
  needs?: string
  author?: string
  license?: string
  cover?: string
  hero?: string
  icon?: string
  logo?: string
  stars?: number
  downloads?: number
  tags?: string[]
  /** Projeto arquivado (sem novas versões), como o RecompLauncher marca. */
  archived?: boolean
  /** Quando o recomp faz parte de um pacote multi-jogos (ex.: Country-Box), id do projeto-pai no catálogo. */
  packageId?: string
  /** Nome do pacote multi-jogos ao qual este jogo pertence (ex.: "Country-Box"). */
  packageName?: string
  /** Identificador deste jogo dentro do pacote multi-jogos (ex.: "dkctf"). */
  packageGameId?: string
  /** Quantidade total de jogos no mesmo pacote multi-jogos. */
  packageGameCount?: number
  /** Recomp que o RecompLauncher recomenda para este jogo (o mais bem avaliado). */
  recommended?: boolean
  /** Primeira release do projeto (AAAA-MM-DD). */
  firstReleasedAt?: string
  releaseCount?: number
  issues?: number
  /** Jogadores que usam o recomp pelo RecompLauncher. */
  players?: number
  /** Aprovação dos jogadores no RecompLauncher (0–100), quando ele é o recomp recomendado do jogo. */
  playersApproval?: number
  /** Destaques do RecompLauncher: Easy Setup, Settings in the launcher, Most downloaded. */
  highlights?: string[]
  handheld?: { ok: boolean; devices: string[]; reports?: number }
  features?: string[]
  /** Texto longo do projeto (quando o desenvolvedor escreveu além do resumo). */
  description?: string
  /** O que o recomp acrescenta ao jogo original e quem fez. */
  adds?: string
  credits?: string
  /** Links do projeto (Discord, site, wiki…). */
  links?: Array<{ url: string; host: string }>
  /** Passos extras que o RecompLauncher mostra (instaladores, programa do jogo…). */
  setupSteps?: string[]
  /** Ficha do jogo original (IGDB, via RecompLauncher). `rating` vai de 0 a 100. */
  about?: {
    released?: string
    developer?: string
    publisher?: string
    genres?: string[]
    modes?: string[]
    series?: string
    rating?: number
    summary?: string
    url?: string
  }
  /** Nome do arquivo Windows desta tag, quando o catálogo já o conhece. */
  assetName?: string
  /** Padrão do arquivo Windows (ex.: Zelda64Recompiled-*-Windows.zip). */
  assetPattern?: string
  sha256?: string
  /** Checagem antivírus do RecompLauncher no arquivo Windows: green = "Seguro". */
  scan?: RecompScan
  /** Como o recomp recebe a ROM. */
  romHow: RecompRomHow
  romFlag?: string
  romFolder?: string
  romName?: string
  romLabel?: string
  /**
   * Outros nomes do jogo, para achar a ROM quando o nome do recomp é outro ("Wondershot" é o recomp de "Super
   * Mario Bros. Wonder – Nintendo Switch 2 Edition"): o que vem entre parênteses no nome e o citado no texto.
   */
  romTitles?: string[]
  romExtensions: string[]
  romAcceptsFolder: boolean
  romIds?: string[]
  /** Build IDs de `exefs/main` exigidos pelo `check.nup_build_id` do recomplauncher.json (ex.: `ec47e6f8`). */
  romNupBuildIds?: string[]
  romDumps?: Array<{ name?: string; size?: number; crc32?: string }>
  /**
   * O recomp só aceita a pasta do jogo de Switch já extraída (exefs/ e romfs/). O Ghost monta essa pasta a
   * partir do .nsp/.xci do usuário (cópia própria, o original não é tocado). `buildIds`: build ID do
   * exefs/main exigido pelo projeto (`check.nup_build_id`), para escolher entre o jogo base e o atualizado.
   */
  romSwitchFs?: {
    buildIds: string[]
    /** O recomp lê as DLCs em pastas aoc1, aoc2… ao lado de exefs/romfs (Savage Wind): o Ghost monta essas pastas. */
    dlcFolders?: boolean
  }
  /** Programas candidatos dentro da pasta do recomp (o primeiro que existir). */
  programs: string[]
  args: string[]
  env: Record<string, string>
  prepare?: {
    programs: string[]
    args: string[]
    env: Record<string, string>
    label?: string
    done?: string[]
  }
  /**
   * Entradas extras que o Ghost preenche sozinho: o prod.keys do usuário (`switch-keys`) e a atualização do
   * jogo de Switch na pasta de ROMs (`switch-update`, só nas versões aceitas, quando o texto as cita).
   */
  autoInputs?: Array<{
    id: string
    /**
     * switch-keys: prod.keys dos emuladores. switch-update: atualização na pasta de ROMs. switch-firmware: pasta
     * de firmware do emulador. bios: BIOS na pasta bios do RetroBat. rom: outro disco/jogo/arquivo, achado na
     * pasta de ROMs como o jogo principal (ID, dump, nome), sem repetir arquivo. switch-dlc: DLC do jogo de
     * Switch/Switch 2 na pasta de ROMs (pelo ID do título); sempre opcional, nunca trava a instalação.
     */
    kind:
      | 'switch-keys'
      | 'switch-update'
      | 'switch-dlc'
      | 'switch-firmware'
      | 'bios'
      | 'rom'
    label?: string
    versions?: string[]
    extensions?: string[]
    acceptsFolder?: boolean
    ids?: string[]
    dumps?: Array<{ name?: string; size?: number; crc32?: string }>
    /** Disco N de um jogo em vários discos. */
    disc?: number
    /** Nome do jogo tirado do texto da entrada ("Your Sneak King disc image." → "Sneak King"). */
    name?: string
    /** Nome exato de arquivo citado no texto (ex.: o .pkg da atualização). */
    fileName?: string
    /** Atualização: só vale arquivo com cara de atualização (nome ou tipo do pacote). */
    update?: boolean
    /** Entrada opcional: sem arquivo, o argumento que a cita é omitido. */
    optional?: boolean
  }>
  /**
   * O que o recomp aceita ou pede além do jogo base: a versão do jogo, a atualização e as DLCs. A tela do recomp
   * usa para dizer o que falta para uma instalação completa.
   */
  contentNeeds?: RecompContentNeed[]
  /** Outros arquivos obrigatórios (chaves, discos extras...) que o Ghost não preenche sozinho. */
  extraInputs: string[]
  supported: boolean
  unsupportedReason?: string
}

export interface RecompContentNeed {
  /**
   * game: o jogo base (ID e versão pedidos). game-version: versão exigida do jogo. update/dlc: atualização e DLC.
   * keys: prod.keys/title.keys. other: entrada do recomplauncher.json que o Ghost não preenche sozinho (mostrada
   * como "não conferida", nunca descartada).
   */
  kind: 'game' | 'game-version' | 'update' | 'dlc' | 'keys' | 'other'
  /** Entrada do recomplauncher.json (ou 'aoc' para as pastas de DLC montadas pelo Ghost). */
  id?: string
  /** Texto do recomp, em inglês, como veio no recomplauncher.json. */
  label?: string
  /** Versões aceitas (x.y.z) citadas no texto. */
  versions?: string[]
  /** Nome da DLC citado no texto ("Happy Home Paradise"). */
  name?: string
  /** ID do título (jogo, atualização terminada em 800) ou o começo do ID das DLCs ("01006F8002327…"). */
  titleId?: string
  /** Extensões aceitas (nsp, xci, nup…). */
  extensions?: string[]
  /** Aceita pasta extraída (exefs/romfs). */
  acceptsFolder?: boolean
  /** Sem ela o jogo roda, só fica incompleto. */
  optional: boolean
}

/** DLC achada na pasta de ROMs pela reavaliação dos recomps instalados. */
export interface RecompFoundDlc {
  path: string
  titleId: string
  name: string
}

/** Reavaliação de um recomp instalado: DLCs na pasta de ROMs que ficaram de fora da última preparação. */
export interface RecompContentCheck {
  checkedAt: string
  /** Pasta de ROMs onde o Ghost procurou. */
  romsDirectory: string
  /** DLC que o recomp aceita, está na pasta de ROMs e não foi usada. */
  unusedDlcs: RecompFoundDlc[]
  /** DLC do jogo na pasta de ROMs que o recomp não declara aceitar. */
  undeclaredDlcs: RecompFoundDlc[]
}

export interface RecompRomMatch {
  path: string
  /** size+crc32 de um dump conhecido, ID do cabeçalho, nome do arquivo ou escolha manual. */
  method: 'dump' | 'header' | 'name' | 'manual'
  confidence: number
  /**
   * O RecompLauncher informa a ROM exata (dump ou ID) e este arquivo foi achado só pelo nome, sem conferir:
   * pode ser outra revisão/região, que o recomp não aceita.
   */
  unverified?: boolean
  /** Aviso específico em PT-BR quando a pré-validação da ROM detecta incompatibilidade (ex.: .nup de Switch 1 ou build errado). */
  warning?: string
}

export interface RecompInstalled {
  id: string
  appName: string
  directory: string
  tag: string
  version: string
  executable: string
  rom?: string
  installedAt: string
  updatedAt?: string
  prepared?: boolean
  /** Arquivos extras que o Ghost achou para o recomp (id da entrada → caminho), reusados ao abrir o jogo. */
  inputs?: Record<string, string>
  /** DLCs montadas na pasta do jogo (pastas aocN), quando o recomp lê assim. */
  dlcs?: string[]
  /** Atualização/DLC/versão que o recomp aceita e o Ghost não achou na última preparação. */
  missing?: RecompContentNeed[]
  /** O programa de preparação recebeu várias DLCs (`--dlc` repetido). */
  multiDlc?: boolean
  /** Última reavaliação do conteúdo extra (DLCs na pasta de ROMs). */
  contentCheck?: RecompContentCheck
  /**
   * Preparação automática por conteúdo novo: `signature` são os arquivos que a motivaram. Com a mesma assinatura
   * o Ghost não tenta de novo (sem loop); falhou, fica só o aviso.
   */
  autoContent?: {
    signature: string
    status: 'queued' | 'done' | 'failed'
    at: string
  }
  /**
   * Nova tentativa automática de um recomp que parou por falta da atualização aceita: `signature` são as
   * atualizações do jogo na pasta de ROMs naquela tentativa. Arquivo novo na pasta = tenta uma vez; nada novo = não.
   */
  autoUpdate?: {
    signature: string
    status: 'queued' | 'done' | 'failed'
    at: string
  }
  /** Cópias dos saves feitas antes de preparar de novo. */
  saveBackups?: string[]
  /** Data de publicação da release instalada (catálogo do RecompLauncher). */
  releasedAt?: string
}

/** Versão instalada × mais recente do catálogo do RecompLauncher, para o selo de versão da Biblioteca. */
export interface RecompVersionInfo {
  id: string
  /** Nome oficial do projeto no catálogo do RecompLauncher (ex.: "Savage Wind Recomp", "Longshot"). */
  recompName?: string
  /** ID da plataforma original do jogo (ex.: "switch", "switch2", "3ds", "n64", "x360", "ps2"). */
  origin?: string
  /** Nome oficial da plataforma original (ex.: "Nintendo Switch", "Nintendo Switch 2", "Nintendo 3DS"). */
  originName?: string
  /** URL do projeto no GitHub/GitLab/RecompLauncher. */
  repoUrl?: string
  installedTag: string
  installedVersion: string
  installedReleasedAt?: string
  installedAt: string
  updatedAt?: string
  latestTag?: string
  latestVersion?: string
  latestReleasedAt?: string
  updateAvailable: boolean
  /** Atualizando agora (fila, download, instalação ou recompilação). */
  updating: boolean
  /** Catálogo usado na comparação. */
  catalogUpdatedAt?: string
}

export type RecompJobStatus =
  | 'queued'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'preparing'
  | 'done'
  | 'error'

export interface RecompJob {
  id: string
  title: string
  status: RecompJobStatus
  update: boolean
  bytes: number
  total: number
  message?: string
  error?: string
  /** Ordem na fila de instalação: 1 = instalando agora, 2 = o próximo, e assim por diante. */
  position?: number
  /** install (novo), update (nova versão) ou rom (reconfigurar com a ROM). */
  kind?: 'install' | 'update' | 'rom'
  cover?: string
  version?: string
  startedAt?: string
  finishedAt?: string
  /** Código único da falha (ex.: RCP-20261209-3F9A1C), para citar ao pedir ajuda. */
  errorCode?: string
  errorStack?: string
  /** Linha do tempo das etapas e mensagens, mostrada e exportada na página Downloads. */
  log?: Array<{ at: string; status: RecompJobStatus; message?: string }>
  /** Instalado, mas o próprio launcher do recomp ainda precisa montar o jogo (o que falta fazer, em PT-BR). */
  needsSetup?: string
}

export interface RecompSettings {
  /** Addon ligado na página de Plugins: mostra a pílula Recomp e mantém as atualizações. */
  enabled: boolean
  installDirectory: string
  romsDirectory: string
  autoUpdate: boolean
  /** Associações manuais de ROM por recomp. */
  manualRoms: Record<string, string>
  /** ROMs que o usuário recusou para cada recomp (a detecção automática não volta a escolhê-las). */
  ignoredRoms?: Record<string, string[]>
}

/** Versão do RecompLauncher (projeto original) em que o addon está sincronizado. */
export interface RecompUpstream {
  installed?: string
  installedAt?: string
  previous?: string
  latest?: string
  publishedAt?: string
  url?: string
  notes?: string
  checkedAt?: string
  updateAvailable: boolean
  busy: boolean
  message?: string
}

export interface RecompManualItem {
  id: string
  title: string
  recompName: string
  cover?: string
  version?: string
  origin?: string
  originName?: string
  addedAt: string
  /** Metadados da ROM compatível exibidos diretamente no card da fila manual em Downloads. */
  romLabel?: string
  needs?: string
  romDumps?: Array<{ name?: string; size?: number; crc32?: string }>
  romIds?: string[]
  romNupBuildIds?: string[]
  romExtensions?: string[]
  romAcceptsFolder?: boolean
}

export interface RecompState {
  upstream: RecompUpstream
  configured: boolean
  settings: RecompSettings
  catalogUpdatedAt?: string
  catalogCheckedAt?: string
  catalogError?: string
  /** O catálogo cita recomps que o Ghost não achou, ou trouxe listas novas (proteção contra perder jogos). */
  catalogWarning?: string
  installed: Record<string, RecompInstalled>
  jobs: Record<string, RecompJob>
  /** Fila manual: recomps aguardando o usuário preparar/colocar a ROM compatível antes de iniciar a instalação. */
  manualQueue?: Record<string, RecompManualItem>
  origins: Array<{ id: string; name: string; count: number }>
}

export interface RecompListItem extends RecompEntry {
  rom?: RecompRomMatch
  installed?: RecompInstalled
  updateAvailable: boolean
}

export interface RecompListQuery {
  query?: string
  origin?: string
  onlyWithRom?: boolean
  onlyInstalled?: boolean
  /** Pula a varredura/associação de ROMs (ex.: autocomplete rápido ao digitar). */
  skipRomMatch?: boolean
  page?: number
  pageSize?: number
}

export interface RecompListResult {
  items: RecompListItem[]
  total: number
  page: number
  pageSize: number
}
