import { labels } from './memory'
import React from 'react'
import { DateTime } from 'luxon'
import { Check, Bell, MapPin, CalendarDays, ListChecks, Clock3, ChevronRight } from 'lucide-react'
import { key, expand, occurrence, display, alarms, moment, zone, fmt } from './core'
import { tint } from './Calendar'

function resolveItems(m, rows) {
  if (m.agenda) {
    const { date, kind } = m.agenda
    return expand(Object.values(rows), date, date).filter(
      (x) =>
        x.status < 3 &&
        (x.localDate === date || (x.type === 'task' && x.deadline === date)) &&
        (!kind || kind === x.type),
    )
  }
  return (m.keys || []).flatMap((k) => {
    const [id, date] = k.split('@'),
      root = rows[id]
    if (!root || root.deleted) return []
    try {
      const x = occurrence(root, date)
      return x.deleted ? [] : [display(x)]
    } catch {
      return []
    }
  })
}
function cardGroups(m, rows) {
  if (m.briefGroups)
    return m.briefGroups.map(({ title, keys }) => ({
      title,
      items: resolveItems({ keys }, rows).filter((x) => x.status < 2),
    }))
  const items = resolveItems(m, rows)
  return ['event', 'task'].map((kind) => ({
    title: kind === 'event' ? 'События' : 'Задачи',
    items: items.filter((x) => x.type === kind),
  }))
}
export function Cards({ m, state, change, open }) {
  const groups = cardGroups(m, state.rows).filter((g) => g.items.length)
  if (!groups.length)
    return m.agenda ? <p>На этот день записей нет.</p> : m.alarm ? <p>Запись больше недоступна.</p> : null
  return (
    <div className="chatCards">
      {groups.map(({ title, items }) => {
        return (
          <section key={title}>
            {(m.agenda || m.briefGroups) && (
              <h3>
                {m.agenda && (items[0].type === 'event' ? <CalendarDays /> : <ListChecks />)}
                {title} <em>{items.length}</em>
              </h3>
            )}
            {items.map((x) => {
              const event = x.type === 'event'
              const done = x.status === 2
              const until =
                x.duration && x.localTime
                  ? moment(x)?.setZone(zone()).plus({ minutes: x.duration }).toFormat('HH:mm')
                  : null
              const when = [
                (!m.agenda || m.agenda.date !== x.localDate) && fmt(x.localDate, 'd MMM yyyy'),
                x.localTime ? x.localTime + (until ? ' – ' + until : '') : event ? 'Весь день' : '',
              ]
                .filter(Boolean)
                .join(' · ')
              const signals = alarms(x).map((t) => {
                const dt = DateTime.fromMillis(t)
                return dt.toFormat(dt.toISODate() === x.localDate ? 'HH:mm' : 'dd.MM.yyyy HH:mm')
              })
              return (
                <div key={key(x)} className={'result chatEntry ' + tint(x) + (done ? ' finishedEntry' : '')}>
                  {!event && (
                    <button
                      className="box"
                      role="checkbox"
                      aria-label={'Выполнено — ' + x.title}
                      aria-checked={done}
                      onClick={() => change(x, { status: done ? 0 : 2 })}
                    >
                      {done && <Check />}
                    </button>
                  )}
                  <button className="cardBody" onClick={() => open(x)}>
                    <strong>{x.title}</strong>
                    <span className="cardMeta">
                      {x.memory && (
                        <span>
                          {labels[x.memory.kind]}
                          {x.memory.person && !x.title.includes(x.memory.person) ? ' · ' + x.memory.person : ''}
                        </span>
                      )}
                      {when && (
                        <span>
                          <Clock3 />
                          {when}
                        </span>
                      )}
                      {state.rows[x.project]?.type === 'project' && <span>{state.rows[x.project].title}</span>}
                      {x.place && (
                        <span>
                          <MapPin />
                          {x.place}
                        </span>
                      )}
                      {signals.length > 0 && (
                        <span>
                          <Bell />
                          {signals.join(', ')}
                        </span>
                      )}
                      {x.deadline && <span>До {fmt(x.deadline)}</span>}
                      {!when && !x.deadline && !signals.length && <span>Без срока</span>}
                    </span>
                  </button>
                  <ChevronRight />
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
