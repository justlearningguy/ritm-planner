import React, { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { DateTime as D } from 'luxon'
import { ChevronDown, ChevronLeft, ChevronRight, Check, CalendarDays, X } from 'lucide-react'
import { day, fmt } from './core'

function Sheet({ close, title, children }) {
  const ref = useRef()
  useEffect(() => {
    const node = ref.current
    node.showModal()
    node.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
    return () => node.close()
  }, [])
  return createPortal(
    <dialog
      className="picker"
      aria-label={title}
      ref={ref}
      onClick={(e) => {
        e.stopPropagation()
        if (e.target === ref.current) close()
      }}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="sheet">
        <div className="sheetBar">
          <b>{title}</b>
          <button aria-label="Закрыть выбор" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>,
    document.body,
  )
}
export function Select({ value, onChange, children, 'aria-label': name }) {
  const [title, show] = useState(''),
    [q, search] = useState('')
  const options = React.Children.toArray(children).map(({ props: p }) => ({
    label: React.Children.toArray(p.children).join(''),
    v: String(p.value ?? p.children),
  }))
  const current = options.find((o) => o.v === String(value))
  const close = () => {
    show('')
    search('')
  }
  return (
    <>
      <button
        type="button"
        className="choice"
        aria-haspopup="dialog"
        aria-label={name}
        aria-expanded={!!title}
        onClick={(e) =>
          show(name || e.currentTarget.closest('label')?.firstChild.textContent.trim() || 'Выберите вариант')
        }
      >
        <span>{current?.label || 'Выбрать'}</span>
        <ChevronDown />
      </button>
      {title && (
        <Sheet title={title} close={close}>
          {options.length > 12 && (
            <input
              aria-label="Поиск по списку"
              placeholder="Найти…"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          )}
          <div
            className="choices"
            role="listbox"
            aria-label={title}
            onKeyDown={(e) => {
              if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
              e.preventDefault()
              const list = [...e.currentTarget.children],
                i = list.indexOf(e.target)
              list[
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? list.length - 1
                    : (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length
              ]?.focus()
            }}
          >
            {options
              .filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase()))
              .map((o) => (
                <button
                  type="button"
                  key={o.v}
                  role="option"
                  data-value={o.v}
                  aria-selected={current === o}
                  onClick={() => {
                    onChange({ target: { value: o.v } })
                    close()
                  }}
                >
                  {o.label}
                  {current === o && <Check />}
                </button>
              ))}
          </div>
        </Sheet>
      )}
    </>
  )
}
export function Time({ value, onChange, onValidity }) {
  const [draft, set] = useState(value || '')
  useEffect(() => set(value || ''), [value])
  return (
    <input
      type="text"
      className="clockInput"
      inputMode="numeric"
      placeholder="чч:мм"
      value={draft}
      pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
      onChange={(e) => {
        let v = e.target.value.replace(/[^0-9]/g, '').slice(0, 4)
        if (v.length > 2) v = v.slice(0, 2) + ':' + v.slice(2)
        set(v)
        onValidity?.(/^([01]\d|2[0-3]):[0-5]\d$/.test(v))
        if (!v || /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) onChange({ target: { value: v } })
      }}
    />
  )
}
export function DateField({ value, onChange, required, withTime = false, base, 'aria-label': name }) {
  const [opened, show] = useState(false),
    [valid, validate] = useState(true),
    [date, pick] = useState(''),
    [time, set] = useState(''),
    [month, move] = useState(D.local())
  const d = value?.slice(0, 10),
    close = () => show(false)
  const apply = (v) => {
    onChange({ target: { value: v } })
    close()
  }
  const start = month.startOf('month').startOf('week')
  return (
    <>
      <button
        type="button"
        aria-label={name}
        className="choice dateChoice"
        aria-haspopup="dialog"
        onClick={() => {
          const curr = d || base?.slice(0, 10) || day()
          pick(curr)
          move(D.fromISO(curr))
          set(value?.slice(11) || base?.slice(11) || '')
          validate(true)
          show(true)
        }}
      >
        <span>{d ? fmt(d, 'dd.MM.yyyy') + (withTime ? ' ' + value.slice(11) : '') : 'Выбрать'}</span>
        <CalendarDays />
      </button>
      {opened && (
        <Sheet title={withTime ? 'Конец' : 'Выберите дату'} close={close}>
          <div className="monthNav">
            <button aria-label="Предыдущий месяц" onClick={() => move(month.minus({ months: 1 }))}>
              <ChevronLeft />
            </button>
            <b>{month.setLocale('ru').toFormat('LLLL yyyy')}</b>
            <button aria-label="Следующий месяц" onClick={() => move(month.plus({ months: 1 }))}>
              <ChevronRight />
            </button>
          </div>
          <div className="days">
            {'Пн Вт Ср Чт Пт Сб Вс'.split(' ').map((l) => (
              <small key={l}>{l}</small>
            ))}
            {Array.from({ length: 42 }, (_, i) => {
              const a = start.plus({ days: i }),
                k = day(a)
              return (
                <button
                  key={k}
                  aria-label={fmt(k)}
                  aria-pressed={k === date}
                  className={k === day() ? 'todayDate' : a.month !== month.month ? 'outside' : ''}
                  onClick={() => (withTime ? pick(k) : apply(k))}
                >
                  {a.day}
                </button>
              )
            })}
          </div>
          {withTime && (
            <label>
              Время окончания
              <Time onValidity={validate} value={time} onChange={(e) => set(e.target.value)} />
            </label>
          )}
          <div className="row">
            <button onClick={() => (withTime ? pick(day()) : apply(day()))}>Сегодня</button>
            {!required && <button onClick={() => apply('')}>Очистить</button>}
            {withTime && (
              <button className="primary" disabled={!time || !valid} onClick={() => apply(date + 'T' + time)}>
                Готово
              </button>
            )}
          </div>
        </Sheet>
      )}
    </>
  )
}
