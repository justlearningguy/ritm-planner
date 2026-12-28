import React, { useState } from 'react'
import { ArrowRight, ChevronRight, Check } from 'lucide-react'
import { fmt, describe } from './core'
import { labels, factText } from './memory'
import { applySuggestion, preparation } from './routines'
import { mutate, write } from './store'
import { Modal, toast } from './ui'
import { Select, DateField } from './Picker'

export function Fact({ fact, open }) {
  const m = fact.memory
  return (
    <button className="result memo" onClick={() => open(fact)}>
      <span>
        {m && (
          <small>
            {labels[m.kind]} · {fmt(m.created)}
          </small>
        )}
        {factText(fact)}
      </span>
      <ChevronRight size={16} />
    </button>
  )
}
export function Fields({ x, patch, field }) {
  const m = x.memory
  const set = (p) => patch({ memory: { ...m, ...p } })
  if (!m) return null
  return (
    <>
      {['promise', 'agreement', 'person'].includes(m.kind) && (
        <label>
          С кем связано
          <input
            maxLength={100}
            value={m.person || ''}
            required={m.kind === 'person'}
            onChange={(e) => set({ person: e.target.value })}
          />
        </label>
      )}
      {m.kind === 'thing' && (
        <label>
          Где лежит
          <input required {...field('place')} />
        </label>
      )}
      {m.kind === 'decision' && (
        <>
          <label>
            Почему
            <textarea {...field('notes')} />
          </label>
          <label>
            Дата решения
            <DateField required value={m.created} onChange={(e) => set({ created: e.target.value })} />
          </label>
        </>
      )}
      {m.kind === 'birthday' && (
        <label>
          День рождения · день и месяц
          <input
            required
            placeholder="дд.мм"
            maxLength={5}
            defaultValue={fmt(x.date, 'dd.MM')}
            onChange={(e) => {
              const [d, b] = e.target.value.split('.')
              patch({ date: b && d ? '2000-' + b.padStart(2, '0') + '-' + d.padStart(2, '0') : '' })
            }}
          />
        </label>
      )}
      {m.kind === 'idea' && (
        <label>
          Вспоминать в чате
          <Select value={m.interval ?? 7} onChange={(e) => set({ interval: +e.target.value })}>
            <option value={0}>Только по запросу</option>
            <option value={7}>Раз в неделю</option>
            <option value={14}>Раз в две недели</option>
            <option value={30}>Раз в 30 дней</option>
          </Select>
        </label>
      )}
    </>
  )
}
export function Proposal({ m, state }) {
  const a = m.proposal,
    root = state.rows[a.target.split('@')[0]]
  if (!root || root.deleted || root.status >= 2 || m.dismissed || m.done) return null
  const accept = async (yes) => {
    try {
      await mutate((st) => {
        const msg = st.chat.find((x) => x.id === m.id)
        if (!msg || msg.done || msg.dismissed || msg.undone) return
        if (!yes) {
          msg.dismissed = true
          return
        }
        const { rows, keys } = applySuggestion(st.rows, msg.proposal)
        write(st, rows, { ...st.rows }, msg.id)
        Object.assign(msg, { keys, done: true, reply: '', facts: [] })
      })
    } catch (e) {
      toast(e.message)
    }
  }
  return (
    <div className="suggestion">
      {a.kind === 'prep' && <small>{preparation(a)?.join(' · ')}</small>}
      {a.when && (
        <strong>
          {fmt(a.when.date)} · {a.when.time} · {a.minutes} мин ·{' '}
          {a.kind === 'move' && a.alerts?.length ? 'сигналы сохранятся' : 'сигнал в начале'}
        </strong>
      )}
      <div className="row wrap">
        <button className="primary" onClick={() => accept(true)}>
          <ArrowRight />
          {a.kind === 'move' ? 'Перенести' : a.kind === 'prep' ? 'Добавить подготовку' : 'В задачи'}
        </button>
        <button onClick={() => accept(false)}>Пропустить</button>
      </div>
    </div>
  )
}
export function ReviewCapture({ review, decide }) {
  const [ids, set] = useState([])
  return (
    <Modal title="Из переписки" close={() => decide([])}>
      <p>Сверьте с фото и отметьте нужное. Для записей со временем будет сигнал в начале.</p>
      {review.proposals.map(({ row, evidence }) => (
        <label className="memoCheck" key={row.id}>
          <input
            type="checkbox"
            checked={ids.includes(row.id)}
            onChange={(e) => set(e.target.checked ? [...ids, row.id] : ids.filter((i) => i !== row.id))}
          />
          <span>
            <small>
              {row.type === 'event' ? 'Встреча' : labels[row.memory?.kind] || 'Задача'} {row.memory?.person}
            </small>
            <b>{describe(row)}</b>

            <small>«{evidence}»</small>
          </span>
        </label>
      ))}
      {review.note && <p>{review.note}</p>}
      <div className="row wrap">
        <button onClick={() => decide([])}>Отмена</button>
        <button className="primary" disabled={!ids.length} onClick={() => decide(ids)}>
          <Check />
          Добавить · {ids.length}
        </button>
      </div>
    </Modal>
  )
}
