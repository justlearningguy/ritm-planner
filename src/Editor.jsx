import { Fields } from './MemoryCards'
import { Select, DateField, Time } from './Picker'
import React, { useState } from 'react'
import { DateTime as D } from 'luxon'
import { Trash2, Plus, X, Check, AlarmClock, Timer } from 'lucide-react'
import { fmt, tintNames, check, edit, day, statuses, repeats, zone, moment, alarms, uid } from './core'
import { get, commit, undo } from './store'
import { Modal, Icon, toast, zones } from './ui'
export function Editor({ initial, close, focus }) {
  const [snapshot] = useState(get),
    [x, set] = useState(() => ({ ...initial })),
    [err, error] = useState(''),
    [series, scope] = useState(false)
  const root = snapshot.rows[x.id],
    projects = Object.values(snapshot.rows).filter((r) => r.type === 'project' && !r.deleted && r.id !== x.id)
  const patch = (p) => {
    set((v) => ({ ...v, ...p }))
    error('')
  }
  const field = (k) => ({ value: x[k], onChange: (e) => patch({ [k]: e.target.value }) })
  const event = x.type === 'event',
    task = x.type === 'task',
    occ = initial.origin && !series
  const end = moment(x)?.plus({ minutes: x.duration })
  async function save(extra = {}) {
    try {
      const delta = Object.fromEntries(
        Object.keys(x)
          .filter(
            (k) =>
              !['origin', 'localDate', 'localTime', 'exceptions'].includes(k) &&
              JSON.stringify(initial[k]) !== JSON.stringify(x[k]),
          )
          .map((k) => [k, x[k]]),
      )
      if (root && root.date !== initial.date && !series && !initial.origin)
        throw Error('Дата изменилась. Откройте заново.')
      if (series) {
        delete delta.repeat
        delete delta.until
        Object.assign(delta, { repeat: x.repeat, until: x.until, tint: x.tint ?? null })
      }
      const row = root ? edit(root, initial, { ...delta, ...extra }, series) : check({ ...x, ...extra })
      const op = uid()
      await commit([row], snapshot.rows, op)
      close()
      toast(extra.deleted ? 'Запись в корзине' : extra.snooze ? 'Отложено' : 'Сохранено', () => undo(op))
    } catch (e) {
      error(e.message)
    }
  }
  return (
    <Modal
      title={
        root
          ? 'Изменить запись'
          : x.type === 'project'
            ? 'Новый проект'
            : x.type === 'fact'
              ? 'Новый факт'
              : event
                ? 'Новое событие'
                : 'Новая задача'
      }
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {initial.origin && (
          <label>
            Применить изменения
            <Select
              value={+series}
              onChange={(e) => {
                const all = !!+e.target.value
                scope(all)
                set({
                  ...initial,
                  tint: all ? root.tint : initial.tint,
                  repeat: all ? root.repeat : 'none',
                  until: all ? root.until : '',
                })
              }}
            >
              <option value={0}>Только это вхождение</option>
              <option value={1}>Вся серия, кроме исключений</option>
            </Select>
          </label>
        )}
        <label>
          {x.type === 'fact' ? 'Факт' : 'Название'}
          <input
            autoFocus
            required
            maxLength={500}
            {...field('title')}
            placeholder={task ? 'Что нужно сделать?' : 'Введите текст'}
          />
        </label>
        <Fields {...{ x, field, patch }} />
        {(task || event) && (
          <>
            <div className="palette" role="group" aria-label="Цвет">
              <span>Цвет</span>
              {[...tintNames, 'Авто'].map((name, i) => {
                const value = i < tintNames.length ? i : null
                const selected = (x.tint ?? null) === value
                return (
                  <button
                    key={name}
                    type="button"
                    aria-label={name}
                    title={name}
                    aria-pressed={selected}
                    className={value === null ? 'autoTint' : 'tint' + i}
                    onClick={() => patch({ tint: value })}
                  >
                    {value === null ? 'Авто' : <i>{selected && <Check />}</i>}
                  </button>
                )
              })}
            </div>
            <div className="pair">
              <label>
                Дата
                <DateField {...field('date')} required={event || !!x.time} />
              </label>
              <label>
                Начало
                <Time {...field('time')} />
              </label>
            </div>
            {task && x.window && (
              <div className="row wrap">
                Напоминания в чате · {fmt(x.window.start)} – {fmt(x.window.end)}
                <button type="button" onClick={() => patch({ window: null })}>
                  Отключить
                </button>
              </div>
            )}
            {event && (
              <label className="inline">
                <input
                  type="checkbox"
                  checked={!x.time}
                  onChange={(e) =>
                    patch(e.target.checked ? { time: '', alerts: [], duration: 0 } : { time: '09:00' })
                  }
                />
                Весь день
              </label>
            )}
            {x.time && (
              <>
                <div className="pair">
                  <label>
                    Длительность, мин
                    <input
                      type="number"
                      min="0"
                      max="10080"
                      value={x.duration || ''}
                      onChange={(e) => patch({ duration: +e.target.value })}
                    />
                  </label>
                  <label>
                    Конец
                    <DateField
                      withTime
                      base={x.date + 'T' + x.time}
                      value={(x.duration && end?.toFormat("yyyy-MM-dd'T'HH:mm")) || ''}
                      onChange={(e) => {
                        if (!e.target.value) return patch({ duration: 0 })
                        const mins = D.fromISO(e.target.value, { zone: x.zone }).diff(
                          moment(x) || D.invalid('date'),
                          'minutes',
                        ).minutes
                        if (mins > 0) patch({ duration: mins })
                        else error('Конец должен быть позже начала')
                      }}
                    />
                  </label>
                </div>
                <label>
                  Часовой пояс записи
                  <Select {...field('zone')}>
                    {[...new Set([x.zone, ...zones])].map((z) => (
                      <option key={z}>{z}</option>
                    ))}
                  </Select>
                </label>
              </>
            )}
            <label>
              Место
              <input {...field('place')} placeholder="Добавить место" />
            </label>
            <div className="pair">
              <label>
                Напомнить
                <Select
                  value=""
                  onChange={(e) => patch({ alerts: [...new Set([...x.alerts, +e.target.value])] })}
                >
                  <option value="">Добавить сигнал</option>
                  {[0, 5, 10, 15, 30, 60, 120, 1440].map((n) => (
                    <option key={n} value={n}>
                      {n ? 'За ' + n + ' мин' : 'В момент начала'}
                    </option>
                  ))}
                </Select>
              </label>
              {!occ && (
                <label>
                  Повтор
                  <Select {...field('repeat')}>
                    {Object.entries(repeats).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
            </div>
            {x.alerts.map((n) => (
              <button
                type="button"
                key={n}
                className="chip"
                onClick={() => patch({ alerts: x.alerts.filter((a) => a !== n) })}
              >
                {n ? 'За ' + n + ' мин' : 'В момент начала'} <X />
              </button>
            ))}
            {!!x.snooze && (
              <button type="button" className="chip" onClick={() => patch({ snooze: 0 })}>
                Отложено до {D.fromMillis(x.snooze).toFormat('dd.MM.yyyy HH:mm')} <X />
              </button>
            )}
            {(!!x.alerts.length || !!x.snooze) && (
              <small className="alarmPreview">
                {alarms(x)
                  .map((t) => D.fromMillis(t).toFormat('dd.MM.yyyy HH:mm'))
                  .join(' • ')}{' '}
                ·{' '}
                {get().settings.push
                  ? 'Фоновая доставка требует синхронизации'
                  : 'Только при открытом приложении'}
              </small>
            )}
            {x.repeat !== 'none' && !occ && (
              <label>
                Повторять по дату включительно
                <DateField {...field('until')} />
              </label>
            )}
            <label>
              Описание
              <textarea {...field('notes')} rows="2" />
            </label>
          </>
        )}
        {!snapshot.settings.simple && x.type !== 'fact' && (
          <label>
            {x.type === 'project' ? 'Родительский проект' : 'Проект / список'}
            <Select {...field('project')}>
              <option value="">Без проекта</option>
              {projects.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </Select>
          </label>
        )}
        {(task || event) && (
          <details open={!!(x.steps.length || x.tags || x.deadline || x.priority || x.status)}>
            <summary>Статус, приоритет, теги и подзадачи</summary>
            <div className="pair">
              <label>
                Статус
                <Select value={x.status} onChange={(e) => patch({ status: +e.target.value })}>
                  {statuses.map((s, i) => (
                    <option key={s} value={i}>
                      {s}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                Приоритет
                <Select value={x.priority} onChange={(e) => patch({ priority: +e.target.value })}>
                  {['Нет', 'Низкий', 'Средний', 'Высокий'].map((s, i) => (
                    <option key={s} value={i}>
                      {s}
                    </option>
                  ))}
                </Select>
              </label>
            </div>
            <div className="pair">
              <label>
                Теги
                <input {...field('tags')} />
              </label>
              <label>
                Крайний срок
                <DateField {...field('deadline')} />
              </label>
            </div>
            {x.steps.map((st, i) => (
              <div className="row" key={i}>
                <input
                  aria-label="Подзадача выполнена"
                  type="checkbox"
                  checked={st.done}
                  onChange={() =>
                    patch({ steps: x.steps.map((t) => (t === st ? { ...t, done: !t.done } : t)) })
                  }
                />
                <input
                  aria-label="Подзадача"
                  value={st.title}
                  required
                  onChange={(e) =>
                    patch({ steps: x.steps.map((t) => (t === st ? { ...t, title: e.target.value } : t)) })
                  }
                />
                <Icon
                  icon={X}
                  label="Убрать шаг"
                  onClick={() => patch({ steps: x.steps.filter((t) => t !== st) })}
                />
              </div>
            ))}
            <button type="button" onClick={() => patch({ steps: [...x.steps, { title: '', done: false }] })}>
              <Plus />
              Подзадача
            </button>
          </details>
        )}
        {root && (task || event) && (
          <div className="row wrap">
            {x.status < 2 && (
              <>
                <button
                  type="button"
                  onClick={() => save({ snooze: Date.now() + get().settings.delay * 60000 })}
                >
                  <AlarmClock />
                  Отложить на {get().settings.delay} мин
                </button>
                <button type="button" onClick={() => save({ status: 2 })}>
                  <Check />
                  Выполнено
                </button>
              </>
            )}
            {!snapshot.settings.simple && task && <Icon icon={Timer} label="Фокус" onClick={() => focus(x)} />}
          </div>
        )}
        <footer>
          {root && (
            <Icon
              className="danger"
              icon={Trash2}
              label="Удалить"
              onClick={() => {
                if (confirm('Переместить ' + (series ? 'серию' : 'запись') + ' в корзину?'))
                  save({ deleted: true })
              }}
            />
          )}
          <button type="button" onClick={close}>
            Отмена
          </button>
          <button className="primary">Сохранить</button>
        </footer>
        {err && (
          <p className="danger" role="alert">
            {err}
          </p>
        )}
      </form>
    </Modal>
  )
}
