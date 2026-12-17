// @vitest-environment happy-dom
// Editing a saved workout (diet fork): the editor shows the workout's date row, which opens the
// date & time sheet, where the editor used to say the date and duration could not change.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { editCompletedSession } from '../lib/session-edit.js'
import { backfillStart } from '../lib/backfill.js'
import { startTimeOf } from '../lib/workout-date.js'
import { pickDate } from '../components/DateField.test-util.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const type = (el, value) => {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

let root, container, sheetRoot, sheetHost
beforeEach(() => { useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }) })
afterEach(() => {
  if (sheetRoot) act(() => sheetRoot.unmount())
  if (root) act(() => root.unmount())
  container?.remove(); sheetHost?.remove()
  root = container = sheetRoot = sheetHost = null
})

it('shows the saved workout’s date row and moves it from there, keeping the editor in step', () => {
  const start = backfillStart('2026-10-09', '18:00')
  const saved = { id: 'w1', d: '2026-10-09', start, end: start + 50 * 60000, name: 'Push', entries: [{ id: '0025', target: { sets: 1, reps: 5, mode: 'reps' }, sets: [{ w: 60, r: 5, done: true }] }], prs: [] }
  const S = clone(DEF)
  S.workoutView = 'list'
  S.workouts = [saved]
  editCompletedSession(S, saved)
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))

  expect(container.textContent).not.toContain('Date and duration stay unchanged')
  const row = container.querySelector('[data-when-row]')
  expect(row.textContent).toMatch(/18:00.*18:50/)
  act(() => row.click())
  const sheet = useUI.getState().sheets.at(-1)
  sheetHost = document.createElement('div')
  document.body.appendChild(sheetHost)
  sheetRoot = createRoot(sheetHost)
  act(() => sheetRoot.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  pickDate(sheetHost.querySelector('[data-datefield]'), '2026-10-08')
  act(() => { type(sheetHost.querySelectorAll('input[type=time]')[0], '07:00') })
  act(() => { [...sheetHost.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click() })

  const now = useStore.getState().S
  expect([now.workouts[0].d, startTimeOf(now.workouts[0])]).toEqual(['2026-10-08', '07:00'])
  expect([now.active.d, now.active.start, now.active.end]).toEqual([now.workouts[0].d, now.workouts[0].start, now.workouts[0].end])
  expect(now.active.editingWorkoutId).toBe('w1')
})
