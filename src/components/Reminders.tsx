import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { Reminder, Repeat } from '../types'
import { useReminders } from '../hooks/useReminders.ts'
import { formatRelative, formatTime, toDateTimeLocal } from '../lib/format.ts'
import { dueTime, isDue, REPEAT_UNITS, repeatLabel } from '../lib/repeat.ts'
import { enableNotifications } from '../lib/push'
import { ICON } from '../lib/icons.ts'
import { Icon } from './Icon'

const MAX_LENGTH = 200
const MAX_EVERY = 999

const notificationsGranted = () =>
  typeof Notification !== 'undefined' && Notification.permission === 'granted'

// A separate panel for adding reminders and seeing which are due or coming up.
export function Reminders({ userId, now }: { userId: string; now: Date }) {
  const { reminders, ready, syncError, addReminder, removeReminder, dismissReminder } =
    useReminders(userId)
  const [text, setText] = useState('')
  const [when, setWhen] = useState('')
  const [repeat, setRepeat] = useState<Repeat>('none')
  // Kept as text so the box can be cleared while typing; parsed when the form is submitted.
  const [every, setEvery] = useState('1')
  const everyCount = Number(every)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [alertsOn, setAlertsOn] = useState(notificationsGranted)
  const [alertsMsg, setAlertsMsg] = useState<string | null>(null)

  const nowMs = now.getTime()
  const sorted = useMemo(
    () => [...reminders].sort((a, b) => dueTime(a) - dueTime(b)),
    [reminders],
  )
  // Anything due goes in "Due", including a repeating reminder whose occurrence went off and hasn't been
  // dismissed. Repeating reminders that aren't due get their own section, so "Upcoming" only holds one-time ones.
  const due = sorted.filter((r) => isDue(r, nowMs))
  const notDue = sorted.filter((r) => !isDue(r, nowMs))
  const upcoming = notDue.filter((r) => r.repeat === 'none')
  const repeating = notDue.filter((r) => r.repeat !== 'none')

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const trimmed = text.trim()
    // datetime-local text has no time zone, so Date reads it as local time.
    const remindAt = new Date(when).getTime()
    if (!trimmed) return setFormError('Write what you want to be reminded about.')
    if (Number.isNaN(remindAt)) return setFormError('Pick a date and time.')
    if (remindAt <= Date.now()) return setFormError('Pick a time in the future.')
    if (repeat !== 'none' && !(Number.isInteger(everyCount) && everyCount >= 1 && everyCount <= MAX_EVERY)) {
      return setFormError(`Repeat every must be a whole number from 1 to ${MAX_EVERY}.`)
    }

    setFormError(null)
    setSaving(true)
    const ok = await addReminder(trimmed, remindAt, repeat, repeat === 'none' ? 1 : everyCount)
    setSaving(false)
    if (ok) {
      setText('')
      setWhen('')
      setRepeat('none')
      setEvery('1')
    }
  }

  // Reminders are delivered as push notifications, so this browser needs a push subscription.
  async function turnOnAlerts() {
    setAlertsMsg(null)
    try {
      await enableNotifications(userId)
      setAlertsOn(true)
    } catch (err) {
      setAlertsMsg(err instanceof Error ? err.message : 'Could not turn on alerts')
    }
  }

  const message = formError ?? syncError

  return (
    <section className="reminders" aria-label="Reminders">
      <h2 className="reminders-head">
        <Icon d={ICON.bell} size={22} /> Reminders
      </h2>

      {!alertsOn && (
        <div className="reminder-alerts">
          <span className="subtle">Turn on alerts to get a notification when a reminder is due.</span>
          <button className="text-btn blue" type="button" onClick={turnOnAlerts}>
            <Icon d={ICON.bell} size={18} /> Turn on alerts
          </button>
          {alertsMsg && <span className="subtle" role="alert">{alertsMsg}</span>}
        </div>
      )}

      <form className="reminder-form" onSubmit={submit}>
        <input
          className="reminder-input"
          placeholder="Remind me to..."
          aria-label="Reminder"
          maxLength={MAX_LENGTH}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <input
          className="reminder-input"
          type="datetime-local"
          aria-label="Remind me at"
          min={toDateTimeLocal(nowMs)}
          value={when}
          onChange={(e) => setWhen(e.target.value)}
        />
        <div className="reminder-repeat-picker">
          <select
            className="reminder-input"
            aria-label="Repeat"
            value={repeat === 'none' ? 'none' : 'every'}
            onChange={(e) => setRepeat(e.target.value === 'none' ? 'none' : 'day')}
          >
            <option value="none">Doesn't repeat</option>
            <option value="every">Repeats every</option>
          </select>
          {repeat !== 'none' && (
            <>
              <input
                className="reminder-input reminder-every"
                type="number"
                min={1}
                max={MAX_EVERY}
                aria-label="Repeat every how many"
                value={every}
                onChange={(e) => setEvery(e.target.value)}
              />
              <select
                className="reminder-input"
                aria-label="Repeat unit"
                value={repeat}
                onChange={(e) => setRepeat(e.target.value as Repeat)}
              >
                {REPEAT_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {everyCount === 1 ? u : `${u}s`}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
        <button className="text-btn blue" type="submit" disabled={!ready || saving}>
          <Icon d={ICON.plus} size={20} /> {saving ? 'Adding...' : 'Add reminder'}
        </button>
      </form>

      {message && <div className="subtle" role="alert">{message}</div>}

      {!ready && <div className="subtle">Loading reminders...</div>}

      {ready && reminders.length === 0 && (
        <div className="subtle reminder-empty">No reminders yet.</div>
      )}

      {due.length > 0 && (
        <ReminderGroup
          label="Due"
          items={due}
          nowMs={nowMs}
          onRemove={removeReminder}
          onDismiss={dismissReminder}
        />
      )}
      {upcoming.length > 0 && (
        <ReminderGroup
          label="Upcoming"
          items={upcoming}
          nowMs={nowMs}
          onRemove={removeReminder}
          onDismiss={dismissReminder}
        />
      )}
      {repeating.length > 0 && (
        <ReminderGroup
          label="Repeating"
          items={repeating}
          nowMs={nowMs}
          onRemove={removeReminder}
          onDismiss={dismissReminder}
        />
      )}
    </section>
  )
}

function ReminderGroup({
  label,
  items,
  nowMs,
  onRemove,
  onDismiss,
}: {
  label: string
  items: Reminder[]
  nowMs: number
  onRemove: (id: string) => void
  onDismiss: (id: string) => void
}) {
  return (
    <div className="reminder-group">
      <div className="reminder-group-label">{label}</div>
      <ul className="reminder-list">
        {items.map((r) => {
          const due = isDue(r, nowMs)
          const repeats = r.repeat !== 'none'
          // A missed repeating reminder shows the occurrence that went off, plus the next one if the
          // server has already scheduled it.
          const shownAt = due ? dueTime(r) : r.remindAt
          const nextScheduled = due && repeats && r.remindAt > nowMs
          return (
            <li key={r.id} className={`reminder-row ${due ? 'due' : ''}`}>
              <div className="reminder-info">
                <span className="reminder-text">{r.text}</span>
                <span className="reminder-time">
                  {repeats && !due && 'Next: '}
                  {formatTime(shownAt)} · {formatRelative(shownAt, nowMs)}
                </span>
                {repeats && (
                  <span className="reminder-repeat">
                    <Icon d={ICON.repeat} size={14} /> {repeatLabel(r)}
                    {nextScheduled && ` · next ${formatTime(r.remindAt)}`}
                  </span>
                )}
              </div>
              {due && (
                // One-time: dismissing deletes it. Repeating: dismissing skips to the next occurrence.
                <button
                  className="icon-btn"
                  onClick={() => onDismiss(r.id)}
                  aria-label={`Dismiss reminder: ${r.text}`}
                  title={repeats ? 'Dismiss until next time' : 'Dismiss'}
                >
                  <Icon d={ICON.check} size={18} />
                </button>
              )}
              {(!due || repeats) && (
                <button
                  className="icon-btn pink"
                  onClick={() => onRemove(r.id)}
                  aria-label={`Delete ${repeats ? 'repeating ' : ''}reminder: ${r.text}`}
                  title={repeats ? 'Delete all future reminders' : 'Delete'}
                >
                  <Icon d={ICON.trash} size={18} />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
