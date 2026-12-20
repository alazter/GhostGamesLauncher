import type { ContentFacts } from 'common/recompContentFacts'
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
  /** Nomes oficiais alternativos do jogo (IGDB `about.name` e título canônico do RecompLauncher `titles[].name`). */
  officialTitles?: string[]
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
  /** Situação do projeto no RecompLauncher: encerrado (o desenvolvedor parou), pausado ou concluído. */
  projectStatus?: 'ended' | 'paused' | 'complete'
  /** Explicação do RecompLauncher para a situação (ex.: "Development moved to …"). */
  projectStatusNote?: string
  /** RecompLauncher: "Configuração necessária" (passos manuais antes de jogar). */
  setupRequired?: boolean
  /** RecompLauncher: "Configuração fácil" (o launcher do projeto prepara tudo). */
  easySetup?: boolean
  /** RecompLauncher: "Desenvolvedor verificado". */
  developerVerified?: boolean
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
    name?: string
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
  /** Arquivo que marca a pasta do jogo (`check.file`, ex.: eboot.bin do PS4): o Ghost acha essa pasta no .zip/.7z. */
  romCheckFile?: string
  /**
   * Arquivo que fica dentro da pasta do jogo de PC instalado, citado pelo projeto (ReSettlered IV: "the folder that
   * holds Exe/S4_Main.exe"). Com ele o Ghost reconhece a pasta do jogo mesmo com outro nome.
   */
  romFolderFile?: string
  /** Versão do jogo exigida, tirada da entrada da atualização do recomplauncher.json (ex.: 1.71 do GT7). */
  romVersions?: string[]
  romIds?: string[]
  /** Build IDs de `exefs/main` exigidos pelo `check.nup_build_id` do recomplauncher.json (ex.: `ec47e6f8`). */
  romNupBuildIds?: string[]
  romDumps?: Array<{ name?: string; size?: number; crc32?: string }>
  /** Fatos sobre a ROM lidos no README do projeto (região, versão, serial, hash...), já em português. */
  romFacts?: string[]
  /** Os mesmos fatos do README em forma de dado, para o detector escolher e conferir a ROM sozinho. */
  romReadme?: RecompReadmeMatch
  /** Atualização, DLCs e addons citados no catálogo (needs e rótulos das entradas), por regras de texto. */
  contentFacts?: ContentFacts
  /** O mesmo, lido no README do projeto (cache readme-facts.json). */
  readmeContentFacts?: ContentFacts
  /**
   * O recomp só aceita a pasta do jogo de Switch já extraída (exefs/ e romfs/). O Ghost monta essa pasta a
   * partir do .nsp/.xci do usuário (cópia própria, o original não é tocado). `buildIds`: build ID do
   * exefs/main exigido pelo projeto (`check.nup_build_id`), para escolher entre o jogo base e o atualizado.
   */
  /**
   * Pede UMA pasta com os pacotes do jogo (.nsp/.xci do jogo base, .nsp da atualização, DLCs) e o prod.keys juntos
   * (Age of Calamity, Cadence): o Ghost monta essa pasta em recompdata/input a partir dos arquivos da pasta de ROMs.
   */
  romSwitchBundle?: boolean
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
      | 'nvidia-dlss'
    label?: string
    /** nvidia-dlss: nome com que o arquivo vai para a pasta do recomp ("destination" do manifesto). */
    destination?: string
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
  /**
   * Arquivos extras que o próprio usuário escolhe no Ghost (pasta de módulos do PS4, disco 2, atualização extraída...).
   * O recomp instala normalmente: o Ghost pede cada um antes de instalar e passa o caminho ao recomp.
   */
  manualInputs?: RecompManualInput[]
  supported: boolean
  unsupportedReason?: string
  /**
   * O projeto ainda não publica um build para Windows (só Linux/macOS/Android ou só código). Aparece na loja como
   * não suportado, mas pode ir para a fila manual: quando o catálogo trouxer a versão Windows, é só instalar.
   */
  noWindowsBuild?: boolean
}

/** Entrada extra do recomplauncher.json que o usuário escolhe à mão (arquivo ou pasta). */
export interface RecompManualInput {
  id: string
  /** Texto do recomp, em inglês, como veio no recomplauncher.json. */
  label: string
  /** Extensões aceitas quando é arquivo (sem ponto). Vazio: qualquer arquivo. */
  extensions: string[]
  acceptsFile: boolean
  acceptsFolder: boolean
  optional?: boolean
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
  /**
   * A ROM de dentro do .zip foi lida e não é a que o recomp aceita (outro jogo, região ou revisão): o Ghost não instala
   * nem prepara com ela; o aviso diz o que tem no .zip e qual é a compatível.
   */
  incompatible?: boolean
}

export interface RecompInstalled {
  id: string
  /** Mods que o usuário instalou pelo painel "Extras e mods" (com SHA-256 e tamanho do arquivo). */
  mods?: RecompInstalledMod[]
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
  /** Nome oficial do jogo original no catálogo do RecompLauncher (ex.: "New Super Mario Bros."). */
  gameTitle?: string
  /** Nome oficial do projeto no catálogo do RecompLauncher (ex.: "Savage Wind Recomp", "Longshot"). */
  recompName?: string
  /** ID da plataforma original do jogo (ex.: "switch", "switch2", "3ds", "n64", "x360", "ps2"). */
  origin?: string
  /** Nome oficial da plataforma original (ex.: "Nintendo Switch", "Nintendo Switch 2", "Nintendo 3DS"). */
  originName?: string
  /** Plataforma Git do projeto ("github", "gitlab" ou "forgejo"). */
  host?: 'github' | 'gitlab' | 'forgejo'
  /** Nome legível do host Git do projeto ("GitHub", "GitLab", "git.magicbean.dev"). */
  hostName?: string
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
  /**
   * Etapa da vez em palavras curtas, quando diz mais que o status (ex.: "Extraindo a ROM" durante o preparo).
   * Some quando a etapa termina.
   */
  step?: string
  /** Quando a etapa (status ou `step`) atual começou: base do tempo decorrido mostrado no card. */
  stepStartedAt?: string
  /** Velocidade da etapa em bytes por segundo (média dos últimos segundos), quando há bytes para contar. */
  rate?: number
  /** Tempo restante estimado da etapa, em segundos. */
  eta?: number
  /** Arquivo sendo extraído/conferido agora. */
  current?: string
  /** Último sinal de vida do trabalho (atualizado a cada poucos segundos, mesmo sem progresso novo). */
  aliveAt?: string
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
  /**
   * O arquivo baixado não bateu com o SHA-256 do catálogo, mas bateu com o publicado no GitHub: fica guardado
   * esperando o usuário clicar em "Instalar mesmo assim".
   */
  hashCheck?: {
    assetName: string
    sha256: string
    catalogSha256?: string
    file?: string
  }
}

export interface RecompSettings {
  /** Addon ligado na página de Plugins: mostra a pílula Recomp e mantém as atualizações. */
  enabled: boolean
  installDirectory: string
  romsDirectory: string
  autoUpdate: boolean
  /** Associações manuais de ROM por recomp. */
  manualRoms: Record<string, string>
  /** Arquivos extras escolhidos pelo usuário por recomp: { [recomp]: { [entrada]: caminho } }. */
  manualInputs?: Record<string, Record<string, string>>
  /** ROMs que o usuário recusou para cada recomp (a detecção automática não volta a escolhê-las). */
  ignoredRoms?: Record<string, string[]>
  /** prod.keys escolhido pelo usuário (arquivo ou pasta com ele). Vazio: o Ghost procura nos emuladores. */
  prodKeys?: string
  /** Pasta de firmware do Switch escolhida pelo usuário (com os .nca). Vazio: o Ghost procura nos emuladores. */
  switchFirmware?: string
  /** Pasta com os módulos do sistema do PS4 (sys_modules). Vazio: o Ghost procura no shadPS4. */
  ps4Modules?: string
  /**
   * NVIDIA DLSS do GitHub oficial da NVIDIA (licença NVIDIA RTX SDKs) para os recomps que pedem, em PCs com placa
   * RTX. Padrão ligado (undefined = ligado); false desliga.
   */
  dlssAuto?: boolean
}

/** Mod ou pacote da comunidade citado pelo recomp: o Ghost só mostra; o usuário baixa no site e instala. */
export interface RecompCommunityMod {
  name: string
  author?: string
  url: string
  /** Site de origem (gamebanana.com, nexusmods.com, moddb.com...). */
  site: string
  /** Trecho do README que cita o mod (em inglês). */
  note?: string
  /** Versão do recomp/jogo com que o mod funciona, quando o README diz ("for v1.2.0", "requires 1.4.1"). */
  compatible?: string
  /** Pasta onde o Ghost instala o arquivo baixado (pasta de mods do recomp). */
  installTo?: string
}

/** Mod instalado pelo Ghost a partir de um arquivo que o usuário baixou. */
export interface RecompInstalledMod {
  name: string
  file: string
  sha256: string
  size: number
  folder: string
  installedAt: string
  source?: string
  /** Programas/scripts que vieram no pacote (nunca executados pelo Ghost). */
  programs?: string[]
}

/** Painel "Extras e mods" de um recomp instalado. */
export interface RecompExtras {
  id: string
  dlss: {
    /** O recomp usa DLSS (entrada do manifesto ou opção de preparação). */
    wanted: boolean
    /** PC com placa NVIDIA RTX. */
    gpu: boolean
    enabled: boolean
    /** Arquivo baixado e conferido (assinatura da NVIDIA + SHA-256). */
    file?: string
    sha256?: string
    version?: string
    /** Já copiado para a pasta do recomp / passado na preparação. */
    applied: boolean
  }
  modsFolders: string[]
  community: RecompCommunityMod[]
  /** O recomp tem gerenciador de mods próprio: texto do README que diz isso. */
  ownManager?: string
  installed: RecompInstalledMod[]
}

/** O que o Ghost acha sozinho de chaves e firmware do Switch, para mostrar nas Pastas do Recomp. */
export interface RecompSwitchFilesStatus {
  /** prod.keys que será usado (o escolhido, se válido, ou o achado nos emuladores). */
  keys?: string
  keysSource: 'chosen' | 'detected' | 'none'
  /** Escolhido pelo usuário mas inválido (sem as chaves). */
  keysInvalid?: boolean
  firmware?: string
  firmwareSource: 'chosen' | 'detected' | 'none'
  firmwareInvalid?: boolean
  firmwareFiles?: number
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
  romFacts?: string[]
  romCheckFile?: string
  romVersions?: string[]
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
  /** Migrações em andamento: id do projeto sendo instalado → id do projeto (mesmo console) que ele substitui. */
  migrations?: Record<string, string>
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
  /** Esconde os recomps já instalados. */
  hideInstalled?: boolean
  /** Só os instalados que têm versão nova. */
  onlyUpdates?: boolean
  /** Esconde projetos encerrados (arquivados ou parados pelo desenvolvedor). */
  hideEnded?: boolean
  /** Só os que o RecompLauncher marca como "Configuração fácil". */
  onlyEasySetup?: boolean
  /** Esconde os que não dá para instalar (arquivo suspeito, ainda não lançado, só código-fonte…). */
  hideUnsupported?: boolean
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

/** O que o README do projeto diz da ROM, usado pelo detector (IDs no cabeçalho, região e hash do arquivo). */
export interface RecompReadmeMatch {
  ids: string[]
  regions: Array<'usa' | 'eur' | 'jpn'>
  hashes: Array<{ algo: 'sha1' | 'sha256' | 'md5' | 'crc32'; value: string }>
}

/** Conteúdo extra (atualização, DLC, addon) que o recomp aceita e não está na pasta de ROMs, conferido antes de instalar. */
export interface RecompContentPreviewItem {
  kind: 'update' | 'dlc' | 'addon'
  /** Nome exato em português: "DLC Happy Home Paradise [01006F80023273E8]", "Atualização 2.3.0 [0100…800]". */
  name: string
  /** Texto do recomp (em inglês), quando houver. */
  detail?: string
  optional: boolean
  /** missing: o Ghost procurou na pasta de ROMs e não achou. unchecked: o Ghost não consegue conferir sozinho. */
  state: 'missing' | 'unchecked'
}

export interface RecompContentPreview {
  items: RecompContentPreviewItem[]
  /** Pasta de ROMs onde o Ghost procurou. */
  romsDirectory?: string
}
