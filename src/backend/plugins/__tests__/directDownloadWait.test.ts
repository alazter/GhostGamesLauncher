import { directDownloadWaitMessage } from 'common/externalDownloadStatus'
import type { ExternalDownloadJob } from 'common/types/plugins'

const job = {
  status: 'downloading',
  transport: 'anker-direct',
  directWait: {
    phase: 'automatic',
    deadline: 45000,
    hoster: 'FileKeeper',
    next: 'Gofile',
    attempt: 1,
    attempts: 2
  }
} as ExternalDownloadJob

it('counts to the backend deadline without restarting when the card refreshes', () => {
  expect(directDownloadWaitMessage(job, 10000)?.time).toBe('00:35')
  expect(directDownloadWaitMessage({ ...job }, 11000)?.time).toBe('00:34')
  expect(directDownloadWaitMessage(job, 50000)).toMatchObject({
    time: '00:00',
    detail: 'Abrindo a janela para confirmação…'
  })
})

it('explains manual confirmation and the next observed hoster', () => {
  expect(
    directDownloadWaitMessage(
      {
        ...job,
        directWait: { ...job.directWait!, phase: 'manual', deadline: 165000 }
      },
      45000
    )
  ).toMatchObject({
    title: 'Confirme na janela de FileKeeper',
    time: '02:00',
    timerLabel: 'Tempo para confirmação manual'
  })
})

it('removes the countdown after capture, pause, cancellation, error or completion', () => {
  expect(
    directDownloadWaitMessage({ ...job, directWait: undefined })
  ).toBeUndefined()
  for (const status of [
    'paused',
    'cancelled',
    'error',
    'completed',
    'extracting'
  ] as const)
    expect(directDownloadWaitMessage({ ...job, status })).toBeUndefined()
})

it('describes returning to the game instead of telling the user to confirm an error page', () => {
  expect(
    directDownloadWaitMessage(
      {
        ...job,
        directWait: {
          ...job.directWait!,
          phase: 'manual',
          returningToGame: true
        }
      },
      10000
    )
  ).toMatchObject({
    title: 'Reabrindo a página deste jogo',
    timerLabel: 'Tempo para reabrir a página do jogo'
  })
  expect(
    directDownloadWaitMessage(
      {
        ...job,
        directWait: {
          ...job.directWait!,
          phase: 'manual',
          confirmOnGamePage: true
        }
      },
      10000
    )?.detail
  ).toContain('clique em Download')
})

it('reports HTTP 503 hoster details and offsets page content below the injected notice', () => {
  expect(
    directDownloadWaitMessage(
      {
        ...job,
        directWait: {
          ...job.directWait!,
          phase: 'manual',
          confirmOnGamePage: true,
          unavailableHoster: 'DataNodes',
          unavailableStatus: 503
        }
      },
      10000
    )?.detail
  ).toContain('HTTP 503')

  const { runInNewContext } = require('vm') as typeof import('vm')
  const { directWaitNoticeScript } =
    require('../directWaitNotice') as typeof import('../directWaitNotice')

  interface MockNoticeNode {
    id: string
    dataset: Record<string, string>
    style: Record<string, string>
    textContent: string
    isConnected: boolean
    children: MockNoticeNode[]
    setAttribute: jest.Mock
    getBoundingClientRect: () => { height: number }
    append: (...items: MockNoticeNode[]) => void
    remove: () => void
  }

  const nodes = new Map<string, MockNoticeNode>()
  const makeNode = (): MockNoticeNode => ({
    id: '',
    dataset: {},
    style: {},
    textContent: '',
    isConnected: true,
    children: [],
    setAttribute: jest.fn(),
    getBoundingClientRect: () => ({ height: 96 }),
    append(...items: MockNoticeNode[]) {
      this.children.push(...items)
    },
    remove() {
      nodes.delete(this.id)
    }
  })
  const body = {
    style: { paddingTop: '' },
    append(node: MockNoticeNode) {
      nodes.set(node.id, node)
    }
  }
  const documentElement = { dataset: {} as Record<string, string> }
  const ctx = {
    Date,
    setInterval: () => 1,
    clearInterval: () => undefined,
    getComputedStyle: () => ({ paddingTop: '10px' }),
    document: {
      body,
      documentElement,
      getElementById: (id: string) => nodes.get(id) || null,
      createElement: () => makeNode()
    }
  }
  const script = directWaitNoticeScript(Date.now() + 90000, {
    hoster: 'AnkerGames',
    attempt: 1,
    attempts: 1,
    phase: 'manual',
    confirmOnGamePage: true,
    unavailableHoster: 'DataNodes',
    unavailableStatus: 503
  })
  expect(runInNewContext(script, ctx)).toBe(true)
  expect(body.style.paddingTop).toBe('130px')
  // Idempotente: chamar novamente não acumula paddingTop
  expect(runInNewContext(script, ctx)).toBe(true)
  expect(body.style.paddingTop).toBe('130px')
  const rendered = nodes.get('ghost-direct-download-wait-notice')!
  expect(rendered.children[1].textContent).toContain('HTTP 503')
  expect(rendered.children[1].textContent).toContain('DataNodes')
})

it('shows the real reason when the server gives no HTTP response', () => {
  expect(
    directDownloadWaitMessage(
      {
        ...job,
        directWait: {
          ...job.directWait!,
          phase: 'manual',
          confirmOnGamePage: true,
          unavailableHoster: 'DataNodes',
          unavailableReason: 'enviou uma resposta inválida (erro -320)'
        }
      },
      10000
    )?.detail
  ).toContain('DataNodes enviou uma resposta inválida (erro -320). Na página')
})
