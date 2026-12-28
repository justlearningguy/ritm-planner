import { Select, DateField, Time } from './Picker'
import React, { useRef, useEffect, useState } from 'react'
import { DateTime as D } from 'luxon'
import { X, Check, Globe2 } from 'lucide-react'
import { detected } from './core'
import { get, prefs } from './store'
export function Icon({ icon: I, label, children, ...props }) {
  return (
    <button type="button" title={label} aria-label={label} {...props}>
      <I />
      {children}
    </button>
  )
}
export function Modal({ title, close, children, wide = false }) {
  const ref = useRef()
  useEffect(() => {
    const el = ref.current
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      className={wide ? 'wide' : ''}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal">
        <header>
          <h2>{title}</h2>
          <Icon icon={X} label="Закрыть" onClick={close} />
        </header>
        {children}
      </div>
    </dialog>
  )
}
export const toast = (text, action) =>
  window.dispatchEvent(new CustomEvent('toast', { detail: { text, action } }))
export function Toast() {
  const [t, set] = useState(null)
  useEffect(() => {
    let timer
    const fn = (e) => {
      set(e.detail)
      clearTimeout(timer)
      timer = setTimeout(() => set(null), 6200)
    }
    window.addEventListener('toast', fn)
    return () => {
      window.removeEventListener('toast', fn)
      clearTimeout(timer)
    }
  }, [])
  return (
    t && (
      <div className="toast" role="status">
        {t.text}
        {t.action && (
          <button
            onClick={() => {
              set(null)
              t.action()
            }}
          >
            Отменить
          </button>
        )}
        <Icon icon={X} label="Скрыть" onClick={() => set(null)} />
      </div>
    )
  )
}
export const zones = [
  ...new Set([
    detected(),
    'UTC',
    'Europe/Moscow',
    'Europe/Kyiv',
    ...(Intl.supportedValuesOf?.('timeZone') || []),
  ]),
]
export function Zone({ close }) {
  const [tz, set] = useState(get().settings.tz || detected())
  return (
    <Modal title="Ваш часовой пояс" close={close}>
      <p>
        На устройстве определён {detected()}. В выбранном поясе будем считать «сегодня», «завтра» и время новых
        напоминаний.
      </p>
      <label>
        Часовой пояс
        <Select value={tz} onChange={(e) => set(e.target.value)}>
          {zones.map((z) => (
            <option key={z}>{z}</option>
          ))}
        </Select>
      </label>
      <h2>{D.local().setZone(tz).setLocale('ru').toFormat('d MMMM yyyy, HH:mm (ZZ)')}</h2>
      <p>Сохранённые моменты останутся прежними. Даты без времени не сдвинутся.</p>
      <button
        className="primary"
        onClick={async () => {
          await prefs({ tz, detected: detected() })
          close()
        }}
      >
        Подтвердить пояс
      </button>
    </Modal>
  )
}
export function ZonePrompt({ change }) {
  const tz = detected()
  return (
    <div className="zonePrompt">
      <Globe2 />
      <span>
        {get().settings.tz ? 'Пояс изменился. ' : ''}Ваш пояс — <b>{tz}</b> ·{' '}
        {D.local().setZone(tz).toFormat('HH:mm')}?
      </span>
      <button onClick={() => prefs({ tz, detected: tz })}>
        <Check />
        Да, верно
      </button>
      <button onClick={change}>Изменить</button>
    </div>
  )
}
export function Mark() {
  return (
    <div className="mark">
      {[10, 21, 31, 23, 13].map((h) => (
        <i key={h} style={{ height: h }} />
      ))}
    </div>
  )
}
export const colors = ['#8d82d9', '#e79650', '#43ad98', '#6e9ad6', '#d7839f']
