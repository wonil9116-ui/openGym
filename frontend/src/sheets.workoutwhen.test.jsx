// @vitest-environment happy-dom
// Date, start and end of a saved workout in one sheet (diet fork): opened from the date row at
// the top of the workout detail and of the workout editor, which used to say the date could
// not change at all.
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { workoutDetailSheet, workoutWhenSheet } from './sheets.jsx'
import { backfillStart } from './lib/backfill.js'
import { startTimeOf, endTimeOf, durationMinOf } from './lib/workout-date.js'
import { pickDate } from './components/DateField.test-util.js'

const mounted = []
function render(open) {
  open()
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const type = (el, value) => {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const times = host => [...host.querySelectorAll('input[type=time]')]
const unmountAll = () => act(() => { mounted.splice(0).forEach(r => r.unmount()) })

const entry = (id, w) => ({ id, sets: [{ w, r: 5, done: true }] })
const workout = (id, d, time, min, entries, prs = []) => {
  const start = backfillStart(d, time)
  return { id, d, start, end: start + min * 60000, name: id, vol: 100, entries, prs }
}
const history = () => useStore.getState().S.workouts
const setHistory = workouts => useStore.setState(s => ({ S: { ...s.S, active: null, workouts } }))

describe('the date row and its date & time sheet', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [], toasts: [], toast: vi.fn() })
    document.body.innerHTML = ''
    setHistory([
      workout('early', '2026-08-20', '18:00', 60, [entry('bench', 80)], ['bench']),
      workout('late', '2026-08-25', '07:30', 47, [entry('bench', 90)], ['bench']),
    ])
  })
  afterEach(unmountAll)

  it('shows the date, the start and end and the length at the top of the detail, and opens the sheet prefilled', () => {
    const host = render(() => workoutDetailSheet(history()[1]))
    const row = host.querySelector('[data-when-row]')
    expect(row).toBeTruthy()
    expect(row.textContent).toMatch(/07:30.*08:17/)
    const edit = render(() => row.click())
    expect(edit.querySelector('h3').textContent).toBe('Change date & time')
    expect(edit.querySelector('[data-datefield]').value).toBe('2026-08-25')
    expect(times(edit).map(i => i.value)).toEqual(['07:30', '08:17'])
    expect(edit.querySelector('[data-when-length]').textContent).toContain('47')
  })

  it('saves a new day, start and end at once, re-files the session and keeps its sets', () => {
    const host = render(() => workoutWhenSheet(history()[1]))
    pickDate(host.querySelector('[data-datefield]'), '2026-08-18')
    act(() => { type(times(host)[0], '06:15') })
    act(() => { type(times(host)[1], '07:40') })
    act(() => { button(host, 'Save').click() })
    expect(history().map(w => w.id)).toEqual(['late', 'early'])
    const moved = history()[0]
    expect([moved.d, startTimeOf(moved), endTimeOf(moved), durationMinOf(moved)]).toEqual(['2026-08-18', '06:15', '07:40', 85])
    expect(moved.entries).toEqual([entry('bench', 90)])
    expect(useUI.getState().toast).toHaveBeenCalledWith('Workout moved')
  })

  it('changes only the length when the end moves, and says so', () => {
    const host = render(() => workoutWhenSheet(history()[0]))
    act(() => { type(times(host)[1], '19:30') })
    act(() => { button(host, 'Save').click() })
    expect(history().map(w => [w.id, durationMinOf(w)])).toEqual([['early', 90], ['late', 47]])
    expect(useUI.getState().toast).toHaveBeenCalledWith('Duration changed')
  })

  it('reads an end before the start as the next day', () => {
    const host = render(() => workoutWhenSheet(history()[0]))
    act(() => { type(times(host)[0], '23:30') })
    act(() => { type(times(host)[1], '00:40') })
    act(() => { button(host, 'Save').click() })
    const w = history().find(x => x.id === 'early')
    expect([startTimeOf(w), durationMinOf(w)]).toEqual(['23:30', 70])
  })

  it('refuses an end equal to the start and leaves history alone', () => {
    const before = history()
    const host = render(() => workoutWhenSheet(history()[0]))
    act(() => { type(times(host)[1], '18:00') })
    act(() => { button(host, 'Save').click() })
    expect(history()).toBe(before)
    expect(useUI.getState().toast).toHaveBeenCalledWith('Enter how long it took (at least 1 minute).')
  })
})
