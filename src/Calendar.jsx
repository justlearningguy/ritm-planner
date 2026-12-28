import { Select, DateField, Time } from './Picker'
import React, { useState, useEffect, useRef } from 'react'
import { DateTime as D } from 'luxon'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { day, fmt, add, zone, blank, key, describe, moment, expand } from './core'
import { Icon, toast } from './ui'
const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0') + ':00')
const sequence = (date, n) => Array.from({ length: n }, (_, i) => add(date, i))
export function tint(r) {
  return 'tint' + (r.tint ?? (r.type === 'task' ? 2 : Math.abs(r.title.charCodeAt(0) % 4)))
}
function layout(items) {
  const events = items.map((x) => ({
    ...x,
    start: parseInt(x.localTime) * 60 + Number(x.localTime.slice(-2)),
    len: Math.max(38, x.duration),
  }))
  let group = [],
    end = 0
  for (const e of events) {
    if (e.start >= end) {
      group = []
      end = 0
    }
    let col = 0
    while (group.some((g) => g.col === col && g.start + g.len > e.start)) col++
    group.push(e)
    e.col = col
    end = Math.max(end, e.start + e.len)
    const count = Math.max(...group.map((a) => a.col)) + 1
    group.forEach((g) => (g.count = count))
  }
  return events
}
export function Grid({ days, items, open, change, compact = false, now }) {
  const scroll = useRef(),
    nowM = now.hour * 60 + now.minute,
    week = days.length > 1
  const h = compact ? 65 : 64
  useEffect(() => {
    const first = items.find((x) => days.includes(x.localDate) && x.localTime)
    const start = first ? parseInt(first.localTime) : days.includes(day()) ? now.hour : 9
    scroll.current.scrollTop = Math.max(0, start - (compact ? 1 : 2)) * h
  }, [days[0], week, compact, items.length === 0])
  function drop(e, date, time) {
    e.preventDefault()
    const [k, kind] = e.dataTransfer.getData('text/plain').split('|'),
      x = items.find((t) => key(t) === k)
    if (!x) return
    const dt = D.fromISO(date + 'T' + time)
    if (kind === 'end') {
      const duration = dt.diff(moment(x), 'minutes').minutes
      if (duration <= 0 || duration > 10080) return toast('Выберите конец после начала, в пределах недели.')
      change(x, { duration })
    } else change(x, { date, time, zone: zone() })
  }
  const all = items.filter((x) => !x.localTime && days.includes(x.localDate))
  return (
    <div className={'gridWrap ' + (week ? 'week ' : '') + (compact ? 'compact' : '')}>
      <div className="gridContent">
        {week && (
          <div className="gridHead">
            <small />
            {days.map((d) => (
              <button
                className={d === day() ? 'accent' : ''}
                key={d}
                onClick={() => open(blank({ type: 'event', date: d }))}
              >
                {fmt(d, 'ccc dd')}
              </button>
            ))}
          </div>
        )}
        {(!compact || all.length > 0) && (
          <div className="gridHead all">
            <small>Весь день</small>
            {days.map((d) => (
              <div key={d}>
                <button
                  className="allday"
                  onClick={() => open(blank({ type: 'event', date: d }))}
                  aria-label={'Весь день ' + d}
                >
                  ＋
                </button>
                {all
                  .filter((x) => x.localDate === d)
                  .map((x) => (
                    <button key={key(x)} onClick={() => open(x)} className={tint(x)}>
                      {x.title}
                    </button>
                  ))}
              </div>
            ))}
          </div>
        )}
        <div className="scrollGrid" ref={scroll}>
          <div className="timeGrid" style={{ '--h': h + 'px' }}>
            <div className="ticks">
              {hours.map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
            {days.map((d) => (
              <div className="column" key={d}>
                {hours.map((t) => (
                  <button
                    key={t}
                    className="slot"
                    aria-label={'Добавить ' + d + ' ' + t}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      const mins =
                        Math.round(((e.clientY - e.currentTarget.getBoundingClientRect().top) / h) * 4) * 15
                      const a = D.fromISO(d + 'T' + t).plus({ minutes: mins })
                      drop(e, day(a), a.toFormat('HH:mm'))
                    }}
                    onClick={() => open(blank({ date: d, time: t, type: 'event' }))}
                  />
                ))}
                {layout(items.filter((x) => x.localDate === d && x.localTime)).map((x) => (
                  <button
                    key={key(x)}
                    className={'block ' + tint(x)}
                    title={describe(x)}
                    style={{
                      top: (x.start * h) / 60 + 1,
                      height: (x.len * h) / 60 - 3,
                      left: 'calc(' + (x.col * 100) / x.count + '% + 4px)',
                      width: 'calc(' + 100 / x.count + '% - 9px)',
                    }}
                    onClick={() => open(x)}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/plain', key(x) + '|start')}
                  >
                    <strong>{x.title}</strong>
                    <span>
                      {x.localTime}
                      {!!x.duration &&
                        ' – ' + moment(x).setZone(zone()).plus({ minutes: x.duration }).toFormat('HH:mm')}
                      {x.place && ' · ' + x.place}
                    </span>
                    <i
                      draggable
                      title="Изменить конец"
                      onDragStart={(e) => {
                        e.stopPropagation()
                        e.dataTransfer.setData('text/plain', key(x) + '|end')
                      }}
                    />
                  </button>
                ))}
                {d === day() && (
                  <div className="now" style={{ top: (h * nowM) / 60 }}>
                    <b>{now.toFormat('HH:mm')}</b>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
export function Calendar({ rows, open, change, now }) {
  const [mode, set] = useState(0),
    [date, pick] = useState(day())
  const d = D.fromISO(date),
    first = mode === 2 ? d.startOf('month').startOf('week') : mode === 1 ? d.startOf('week') : d
  const days = sequence(day(first), [1, 7, 42, 30][mode])
  const items = expand(rows, days[0], days.at(-1)).filter((r) => r.localDate && r.status < 3)
  const next = (n) =>
    pick(day(d.plus({ [['days', 'weeks', 'months', 'days'][mode]]: n * (mode === 3 ? 30 : 1) })))
  return (
    <>
      <div className="row wrap controls">
        <Icon icon={ChevronLeft} label="Назад" onClick={() => next(-1)} />
        <DateField
          required
          aria-label="Выбрать дату"
          value={date}
          onChange={(e) => e.target.value && pick(e.target.value)}
        />
        <Icon icon={ChevronRight} label="Далее" onClick={() => next(1)} />
        <button onClick={() => pick(day())}>Сегодня</button>
        <div className="switch">
          {['День', 'Неделя', 'Месяц', 'Список'].map((l, i) => (
            <button key={l} className={mode === i ? 'on' : ''} onClick={() => set(i)}>
              {l}
            </button>
          ))}
        </div>
        <Icon
          icon={Plus}
          label="Новое событие"
          className="primary"
          onClick={() => open(blank({ date, type: 'event' }))}
        />
      </div>
      {mode <= 1 ? (
        <Grid {...{ days, items, open, change, now }} />
      ) : mode === 2 ? (
        <div className="month">
          {days.slice(0, 7).map((k) => (
            <b key={k}>{fmt(k, 'ccc')}</b>
          ))}
          {days.map((k) => (
            <div
              key={k}
              className={k === day() ? 'current' : k.slice(0, 7) !== date.slice(0, 7) ? 'muted' : ''}
            >
              <button onClick={() => open(blank({ type: 'event', date: k }))}>{fmt(k, 'd')}</button>
              {items
                .filter((r) => r.localDate === k)
                .map((r) => (
                  <button key={key(r)} className={tint(r)} onClick={() => open(r)}>
                    {r.localTime} {r.title}
                  </button>
                ))}
            </div>
          ))}
        </div>
      ) : (
        <div>
          {!items.length && <p>На ближайшие 30 дней записей нет.</p>}
          {items.map((x) => (
            <button className={'result ' + tint(x)} key={key(x)} onClick={() => open(x)}>
              {describe(x)}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
