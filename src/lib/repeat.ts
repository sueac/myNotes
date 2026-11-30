import type { Reminder, Repeat } from '../types'

const daysInMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()

const MS_PER: Partial<Record<Repeat, number>> = { minute: 60_000, hour: 3_600_000 }

// The first occurrence of "every <every> <repeat>" after nowMs.
// Minutes and hours are real elapsed time, so they're computed directly. Days and longer step in local time,
// so a 9:00 reminder stays at 9:00 across daylight-saving changes. Each step counts from the original time,
// so a monthly reminder on the 31st lands on the 30th in April but goes back to the 31st in May.
export function nextOccurrence(ts: number, repeat: Repeat, every: number, nowMs: number): number {
  if (repeat === 'none') return ts
  const unitMs = MS_PER[repeat]
  if (unitMs) {
    const step = unitMs * every
    return ts + (Math.max(0, Math.floor((nowMs - ts) / step)) + 1) * step
  }

  const start = new Date(ts)
  const day = start.getDate()
  for (let n = 1; ; n++) {
    const d = new Date(start)
    if (repeat === 'day') d.setDate(day + every * n)
    else if (repeat === 'week') d.setDate(day + 7 * every * n)
    else {
      d.setDate(1) // avoid Jan 31 + 1 month overflowing into March
      d.setMonth(start.getMonth() + every * n * (repeat === 'year' ? 12 : 1))
      d.setDate(Math.min(day, daysInMonth(d)))
    }
    if (d.getTime() > nowMs) return d.getTime()
  }
}

// A reminder is due when its time has passed, or, for a repeating one, when an earlier occurrence went
// off and hasn't been dismissed, even though remind_at has already moved on.
export const isDue = (r: Reminder, nowMs: number) => r.remindAt <= nowMs || r.firedAt !== null

// The time to show for a due reminder: the occurrence that went off, not the next one.
export const dueTime = (r: Reminder) => r.firedAt ?? r.remindAt

// "Every day", "Every 3 weeks", ...
export const repeatLabel = (r: Pick<Reminder, 'repeat' | 'repeatEvery'>) =>
  r.repeatEvery === 1 ? `Every ${r.repeat}` : `Every ${r.repeatEvery} ${r.repeat}s`

export const REPEAT_UNITS: Exclude<Repeat, 'none'>[] = ['minute', 'hour', 'day', 'week', 'month', 'year']
