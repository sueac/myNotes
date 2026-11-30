
export type Note = {
  id: string
  title: string
  body: string
  updated: number
}

export type NoteRow = Note & { user_id?: string }

export type NotePatch = Partial<Pick<Note, 'title' | 'body'>>

export type Repeat = 'none' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year'

export type Reminder = {
  id: string
  text: string
  remindAt: number
  repeat: Repeat
  repeatEvery: number
  firedAt: number | null
}

export type ReminderRow = {
  id: string
  text: string
  remind_at: string
  fired_at: string | null
  repeat: Repeat
  repeat_every: number
  user_id?: string
}
