import { EventEmitter } from 'events'
import type { BrowserWindow } from 'electron'
import { releaseMemoryWhenHidden } from '../idleMemory'
import { clearImageMemoryCache } from '../images_cache'

jest.mock('../images_cache', () => ({ clearImageMemoryCache: jest.fn() }))

const clear = jest.mocked(clearImageMemoryCache)

function fakeWindow(visible: boolean) {
  const state = { visible, minimized: false }
  const window = Object.assign(new EventEmitter(), {
    isVisible: () => state.visible,
    isMinimized: () => state.minimized,
    isDestroyed: () => false
  })
  releaseMemoryWhenHidden(window as unknown as BrowserWindow)
  return { window, state }
}

beforeEach(() => {
  jest.useFakeTimers()
  clear.mockClear()
})
afterEach(() => jest.useRealTimers())

test('releases memory after the window stays hidden or minimized', () => {
  const { window, state } = fakeWindow(true)
  state.visible = false
  window.emit('hide')
  jest.advanceTimersByTime(8000)
  expect(clear).toHaveBeenCalledTimes(1)

  state.visible = true
  state.minimized = true
  window.emit('minimize')
  jest.advanceTimersByTime(8000)
  expect(clear).toHaveBeenCalledTimes(2)
})

test('does nothing when the window comes back or never hides', () => {
  const { window } = fakeWindow(true)
  window.emit('hide')
  window.emit('show')
  jest.advanceTimersByTime(120000)
  expect(clear).not.toHaveBeenCalled()

  fakeWindow(true)
  jest.advanceTimersByTime(120000)
  expect(clear).not.toHaveBeenCalled()
})

test('started in the tray: releases once the library has loaded', () => {
  fakeWindow(false)
  jest.advanceTimersByTime(59000)
  expect(clear).not.toHaveBeenCalled()
  jest.advanceTimersByTime(1000)
  expect(clear).toHaveBeenCalledTimes(1)
})
