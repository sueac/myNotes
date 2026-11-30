import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Reminder, ReminderRow, Repeat } from '../types.ts'
import { nextOccurrence } from '../lib/repeat.ts'

const fromRow = (r: ReminderRow): Reminder => ({
  id: r.id,
  text: r.text,
  remindAt: Date.parse(r.remind_at),
  repeat: r.repeat,
  repeatEvery: r.repeat_every ?? 1,
  firedAt: r.fired_at ? Date.parse(r.fired_at) : null,
})

// Loads this user's reminders, and loads them again whenever the tab comes back into view, because the
// server moves repeating reminders forward in the background.
// Adds, deletes and dismissals are applied right away and undone if Supabase rejects them.
export function useReminders(userId: string) {
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [ready, setReady] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () =>
      supabase
        .from('reminders')
        .select('id, text, remind_at, repeat, repeat_every, fired_at')
        .eq('user_id', userId)
        .then(({ data, error }) => {
          if (cancelled) return
          if (error) {
            setSyncError(`Couldn't load reminders: ${error.message}`)
          } else {
            setReminders(((data ?? []) as ReminderRow[]).map(fromRow))
          }
          setReady(true)
        })
    load()

    const onVisible = () => {
      if (document.visibilityState === 'visible') load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId])

  // Returns true once the reminder is saved, so the form knows whether to clear itself.
  async function addReminder(text: string, remindAt: number, repeat: Repeat, repeatEvery: number) {
    const reminder: Reminder = {
      id: crypto.randomUUID(),
      text,
      remindAt,
      repeat,
      repeatEvery,
      firedAt: null,
    }
    setReminders((prev) => [...prev, reminder])
    const { error } = await supabase.from('reminders').insert({
      id: reminder.id,
      user_id: userId,
      text,
      remind_at: new Date(remindAt).toISOString(),
      repeat,
      repeat_every: repeatEvery,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    if (error) {
      setReminders((prev) => prev.filter((r) => r.id !== reminder.id))
      setSyncError(`Couldn't save reminder: ${error.message}`)
      return false
    }
    setSyncError(null)
    return true
  }

  async function removeReminder(id: string) {
    const removed = reminders.find((r) => r.id === id)
    setReminders((prev) => prev.filter((r) => r.id !== id))
    const { error } = await supabase
      .from('reminders')
      .delete()
      .eq('id', id)
      .eq('user_id', userId)
    if (error) {
      if (removed) setReminders((prev) => [...prev, removed])
      setSyncError(`Couldn't delete reminder: ${error.message}`)
    }
  }

  // Dismissing a one-time reminder deletes it. Dismissing a repeating one clears the occurrence that went
  // off and makes sure remind_at points at a future occurrence. The server may already have moved it
  // forward, or not yet, if the cron hasn't run.
  async function dismissReminder(id: string) {
    const current = reminders.find((r) => r.id === id)
    if (!current || current.repeat === 'none') return removeReminder(id)

    const now = Date.now()
    const next =
      current.remindAt > now ? current.remindAt : nextOccurrence(current.remindAt, current.repeat, current.repeatEvery, now)
    setReminders((prev) =>
      prev.map((r) => (r.id === id ? { ...r, remindAt: next, firedAt: null } : r)),
    )
    const { error } = await supabase
      .from('reminders')
      .update({ remind_at: new Date(next).toISOString(), notified_at: null, fired_at: null })
      .eq('id', id)
      .eq('user_id', userId)
    if (error) {
      setReminders((prev) => prev.map((r) => (r.id === id ? current : r)))
      setSyncError(`Couldn't dismiss reminder: ${error.message}`)
    }
  }

  return { reminders, ready, syncError, addReminder, removeReminder, dismissReminder }
}
