// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/App'

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({configured:true,user:{role:'artist',id:'one',email:'artist@example.com'}})))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
  delete document.documentElement.dataset.theme
})

it('opens the authenticated artist shell without seeded music or enabled playback controls', async () => {
  render(<App/>)
  expect(await screen.findByText('Local service online')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByText(/Your library is empty/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})

it('starts with the device theme and remembers a manual preference', async () => {
  const user = userEvent.setup()
  render(<App/>)
  await screen.findByRole('navigation')
  await user.click(await screen.findByRole('button', { name: 'Use Fern light mode' }))
  expect(document.documentElement.dataset.theme).toBe('light')
  expect(localStorage.getItem('leerycs.theme')).toBe('light')
  await user.click(screen.getByRole('button', { name: 'Use Evergreen dark mode' }))
  expect(localStorage.getItem('leerycs.theme')).toBe('dark')
})

it('recovers when the local service returns', async () => {
  const user = userEvent.setup()
  vi.mocked(fetch).mockRejectedValueOnce(new Error('Stopped'))
  render(<App/>)
  expect(await screen.findByRole('alert')).toHaveTextContent('computer awake')
  expect(screen.getByText('npm.cmd run leerycs')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Local service online')).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
