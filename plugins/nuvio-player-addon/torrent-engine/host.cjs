'use strict'
// Processo isolado do motor de torrent do Nuvio (nuvio-engine, GPL-3.0).
//
// O Ghost abre este arquivo em um processo separado só enquanto há um vídeo
// sendo assistido: se a biblioteca nativa falhar, o launcher continua de pé.
// Regras de segurança aplicadas aqui, e não configuráveis por quem chama:
//   - upload desligado (não compartilha nada, nem durante, nem depois);
//   - vídeo guardado só na memória, nunca no disco;
//   - o endereço do vídeo é 127.0.0.1, em porta aleatória, com token de 256
//     bits gerado pelo motor a cada reprodução.

const API_VERSION = 3
const STATUS_OK = 0
const STATUS_NO_EVENT = 7
const EVENT = {
  METADATA_READY: 2,
  TORRENT_ERROR: 3,
  STREAM_PREPARED: 4,
  STREAM_STOPPED: 6
}
const NO_FILE_INDEX = 0xffffffff
const MIB = 1024 * 1024

const [, , koffiPath, libraryPath] = process.argv
// utilityProcess do Electron usa parentPort; em testes (fork do Node) é o
// próprio process.
const port = process.parentPort
const send = (message) =>
  port ? port.postMessage(message) : process.send && process.send(message)

let native
let engine
let timer
let streamId
let closing = false

function loadNative() {
  const koffi = { exports: {} }
  process.dlopen(koffi, koffiPath)
  const k = koffi.exports
  const u32 = 'uint32_t'
  const u64 = 'uint64_t'

  k.opaque('nuvio_engine')
  const Config = k.struct('nuvio_engine_config', {
    struct_size: u32,
    data_directory: 'const char *',
    cache_directory: 'const char *',
    memory_cache_capacity_bytes: u64,
    disk_cache_capacity_bytes: u64,
    listen_port: 'uint16_t',
    reserved_0: 'uint16_t',
    upload_mode: u32,
    upload_limit_bytes_per_second: u64,
    stream_inactivity_timeout_milliseconds: u32,
    reserved_1: u32,
    warm_torrent_timeout_milliseconds: u32,
    reserved_2: u32,
    tls_ca_bundle_path: 'const char *',
    torrent_profile: u32,
    storage_mode: u32,
    memory_storage_capacity_bytes: u64
  })
  const TorrentRequest = k.struct('nuvio_engine_torrent_request', {
    struct_size: u32,
    magnet_uri: 'const char *',
    source_type: u32,
    reserved_0: u32,
    torrent_data: 'const void *',
    torrent_data_size: 'size_t'
  })
  const Event = k.struct('nuvio_engine_event', {
    struct_size: u32,
    type: u32,
    sequence: u64,
    request_id: u64,
    dropped_events: u64,
    torrent_id: k.array('char', 65),
    message: k.array('char', 256),
    file_index: u32,
    reserved_0: u32,
    file_size: u64,
    stream_id: k.array('char', 65),
    stream_url: k.array('char', 512)
  })
  const StreamRequest = k.struct('nuvio_engine_stream_request', {
    struct_size: u32,
    torrent_id: 'const char *',
    file_index: u32,
    flags: u32,
    filename_hint: 'const char *'
  })

  const lib = k.load(libraryPath)
  native = {
    k,
    Config,
    TorrentRequest,
    Event,
    StreamRequest,
    apiVersion: lib.func('uint32_t nuvio_engine_api_version()'),
    version: lib.func('const char *nuvio_engine_version_string()'),
    statusMessage: lib.func(
      'const char *nuvio_engine_status_message(uint32_t status)'
    ),
    configInit: lib.func(
      'void nuvio_engine_config_init_sized(_Out_ nuvio_engine_config *config, uint32_t size)'
    ),
    create: lib.func(
      'uint32_t nuvio_engine_create(const nuvio_engine_config *config, _Out_ nuvio_engine **engine)'
    ),
    destroy: lib.func('void nuvio_engine_destroy(nuvio_engine *engine)'),
    addTorrent: lib.func(
      'uint32_t nuvio_engine_add_torrent(nuvio_engine *engine, const nuvio_engine_torrent_request *request, _Out_ uint64_t *id)'
    ),
    pollEvent: lib.func(
      'uint32_t nuvio_engine_poll_event(nuvio_engine *engine, _Inout_ nuvio_engine_event *event)'
    ),
    prepareStream: lib.func(
      'uint32_t nuvio_engine_prepare_stream(nuvio_engine *engine, const nuvio_engine_stream_request *request, _Out_ uint64_t *id)'
    )
  }
  const found = native.apiVersion()
  if (found !== API_VERSION)
    throw new Error(
      `Versão da API do motor não suportada (${found}, esperado ${API_VERSION}).`
    )
}

function check(status) {
  if (status !== STATUS_OK)
    throw new Error(
      native.statusMessage(status) || `Falha do motor de torrent (${status}).`
    )
}

function createEngine({ dataDirectory, memoryBytes }) {
  const config = {}
  native.configInit(config, native.k.sizeof(native.Config))
  Object.assign(config, {
    data_directory: dataDirectory,
    cache_directory: dataDirectory,
    memory_cache_capacity_bytes: 32 * MIB,
    listen_port: 0,
    upload_mode: 0, // DISABLED
    upload_limit_bytes_per_second: 0,
    // Pausar um filme por muito tempo não pode derrubar o vídeo; quem encerra
    // é o fechamento do player.
    stream_inactivity_timeout_milliseconds: 0,
    storage_mode: 1, // MEMORY
    memory_storage_capacity_bytes: memoryBytes
  })
  const out = [null]
  check(native.create(config, out))
  engine = out[0]
}

function assertStreamUrl(url, id) {
  const parsed = new URL(url)
  if (
    parsed.protocol !== 'http:' ||
    parsed.hostname !== '127.0.0.1' ||
    !/^[0-9a-f]{64}$/i.test(id) ||
    parsed.pathname !== `/stream/${id}`
  )
    throw new Error('O motor devolveu um endereço de vídeo inesperado.')
}

function start(request) {
  createEngine(request)
  const magnetId = [0]
  check(
    native.addTorrent(
      engine,
      {
        struct_size: native.k.sizeof(native.TorrentRequest),
        magnet_uri: request.magnet,
        source_type: 0,
        reserved_0: 0,
        torrent_data: null,
        torrent_data_size: 0
      },
      magnetId
    )
  )
  timer = setInterval(() => {
    try {
      let event
      while (!closing && (event = nextEvent())) onEvent(event, request)
    } catch (error) {
      fail(error)
    }
  }, 50)
}

function nextEvent() {
  const event = {
    struct_size: native.k.sizeof(native.Event),
    type: 0,
    sequence: 0,
    request_id: 0,
    dropped_events: 0,
    torrent_id: '',
    message: '',
    file_index: 0,
    reserved_0: 0,
    file_size: 0,
    stream_id: '',
    stream_url: ''
  }
  const status = native.pollEvent(engine, event)
  if (status === STATUS_NO_EVENT) return undefined
  check(status)
  return event
}

function onEvent(event, request) {
  if (event.type === EVENT.TORRENT_ERROR)
    throw new Error(event.message || 'Falha ao abrir o torrent.')
  if (event.type === EVENT.METADATA_READY && !streamId) {
    send({ type: 'metadata' })
    check(
      native.prepareStream(
        engine,
        {
          struct_size: native.k.sizeof(native.StreamRequest),
          torrent_id: event.torrent_id,
          file_index: Number.isInteger(request.fileIndex)
            ? request.fileIndex
            : NO_FILE_INDEX,
          flags: 0,
          filename_hint: request.filename || null
        },
        [0]
      )
    )
  } else if (event.type === EVENT.STREAM_PREPARED) {
    assertStreamUrl(event.stream_url, event.stream_id)
    streamId = event.stream_id
    send({
      type: 'ready',
      url: event.stream_url,
      fileIndex: event.file_index,
      fileSize: Number(event.file_size)
    })
  } else if (event.type === EVENT.STREAM_STOPPED) {
    throw new Error(event.message || 'O vídeo foi interrompido pelo motor.')
  }
}

function shutdown(code = 0) {
  if (closing) return
  closing = true
  clearInterval(timer)
  try {
    if (engine) native.destroy(engine)
  } catch {}
  engine = undefined
  process.exit(code)
}

function fail(error) {
  send({ type: 'error', message: (error && error.message) || String(error) })
  // Dá tempo da mensagem sair antes de encerrar o processo.
  setTimeout(() => shutdown(1), 100)
}

function onMessage(message) {
  try {
    if (message.type === 'shutdown') return shutdown()
    loadNative()
    if (message.type === 'probe') {
      createEngine(message)
      send({ type: 'probe', version: native.version(), api: API_VERSION })
    } else if (message.type === 'start') start(message)
  } catch (error) {
    fail(error)
  }
}

if (port) port.on('message', (event) => onMessage(event.data))
else {
  process.on('message', onMessage)
  process.on('disconnect', () => shutdown())
}
