import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react-swc'
import svgr from 'vite-plugin-svgr'
import path from 'path'
import { rmSync } from 'fs'
import type { Plugin } from 'vite'

// O renderer compila em build/ com emptyOutDir: false (build/ também guarda
// main, preload e a cópia de public/). Sem limpar, cada build deixava os
// chunks com hash antigos em build/assets — chegaram a 1,4 GB, todos dentro
// do app.asar e descompactados a cada abertura do executável portátil.
// Só build/assets é apagada: ela é gerada inteira pelo próprio renderer.
const cleanStaleRendererAssets = (): Plugin => ({
  name: 'ghost-clean-stale-renderer-assets',
  apply: 'build',
  buildStart() {
    rmSync(path.resolve(__dirname, 'build', 'assets'), {
      recursive: true,
      force: true
    })
  }
})

const srcAliases = ['backend', 'frontend', 'common'].map((aliasName) => ({
  find: aliasName,
  replacement: path.join(__dirname, 'src', aliasName)
}))

const dependenciesToNotExternalize = [
  '@xhmikosr/decompress',
  '@xhmikosr/decompress-targz',
  '@xhmikosr/decompress-unzip',
  'extract-zip',
  'yaml',
  'yauzl',
  'get-stream',
  'buffer-crc32',
  'fd-slicer'
]

export default defineConfig(({ mode }) => ({
  main: {
    build: {
      rollupOptions: {
        input: 'src/backend/main.ts'
      },
      outDir: 'build/main',
      minify: false,
      // Mapa em arquivo separado (main.js.map) em vez de embutido: o main.js
      // caía de ~15 MB para ~4 MB, que o V8 compila na abertura. As pilhas de
      // erro continuam apontando para o código-fonte (source-map-support lê o
      // .map quando precisa).
      sourcemap: true
    },
    resolve: { alias: srcAliases },
    plugins: [externalizeDepsPlugin({ exclude: dependenciesToNotExternalize })]
  },
  preload: {
    build: {
      rollupOptions: {
        input: {
          index: 'src/preload/index.ts',
          directDownloadLearning: 'src/preload/directDownloadLearning.ts',
          trayMenu: 'src/preload/trayMenu.ts',
          webviewPreload: 'src/webviewPreload/index.ts'
        }
      },
      outDir: 'build/preload',
      minify: true,
      sourcemap: mode === 'development' ? 'inline' : false
    },
    resolve: { alias: srcAliases },
    plugins: [externalizeDepsPlugin({ exclude: dependenciesToNotExternalize })]
  },
  renderer: {
    root: '.',
    server: {
      watch: {
        ignored: [
          '**/dist/**',
          '**/build/**',
          '**/release/**',
          '**/.git/**',
          '**/flatpak-build/**',
          '**/node_modules/**'
        ]
      }
    },
    optimizeDeps: {
      entries: ['index.html']
    },
    build: {
      rollupOptions: {
        input: path.resolve('index.html')
      },
      target: 'esnext',
      outDir: 'build',
      emptyOutDir: false,
      minify: true,
      sourcemap: mode === 'development' ? 'inline' : false
    },
    resolve: { alias: srcAliases },
    plugins: [cleanStaleRendererAssets(), react(), svgr()]
  }
}))
