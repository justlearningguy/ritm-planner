import '@fontsource-variable/onest'
import { Select, DateField, Time } from './Picker'
import React, { useEffect, useState, useSyncExternalStore, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { DateTime as D } from 'luxon'
import {
  Sun,
  Inbox,
  CalendarDays,
  CalendarRange,
  Bell,
  Settings2,
  Settings as Gear,
  PanelLeft,
  Search,
  Plus,
  ChevronLeft,
  ChevronRight,
  Check,
  Clock3,
  Flag,
  Folder,
  SlidersHorizontal,
  List,
  Columns3,
  MessageCircle,
  Repeat2,
  X,
  ChevronUp,
  SquareCheckBig,
  Pencil,
  ChartNoAxesColumn,
} from 'lucide-react'
import { get, load, subscribe, commit, mutate, undo, sync, api } from './store'
import {
  key,
  blank,
  day,
  detected,
  zone,
  fmt,
  add,
  cap,
  expand,
  edit,
  display,
  alarms,
  describe,
  statuses,
  uid,
  occurrence,
} from './core'
import { Icon, Modal, Mark, Zone, ZonePrompt, colors, toast, Toast } from './ui'
import { useAndroidNotifications } from './android'
import { Settings, foreground } from './Settings'
import { Editor } from './Editor'
import { Chat, Composer, share } from './Chat'
import { Grid, Calendar } from './Calendar'
import './style.css'
const nav = {
  chat: [MessageCircle, 'ИИ-чат'],
  today: [Sun, 'Сегодня'],
  calendar: [CalendarDays, 'Календарь'],
  all: [SquareCheckBig, 'Задачи'],
  search: [Search, 'Поиск'],
  project: [Folder, 'Проект'],
}
const samples = ['Работа', 'Личное', 'Здоровье']
function examples() {
  const at = day(),
    start = Math.min(18, Math.max(8, D.local().hour - 2)),
    time = (n) => String(start + n).padStart(2, '0') + ':00'
  const tasks = [
    ['Подготовить презентацию', 0, 3, time(0)],
    ['Согласовать макеты', 0, 2, time(2)],
    ['Записаться к стоматологу', 2, 0, ''],
    ['Купить продукты', 1, 1, ''],
    ['Прочитать главу книги', 1, 0, ''],
  ]
  return [
    ...tasks.map(([title, k, priority, time], i) =>
      blank({
        id: 'example' + i,
        date: at,
        title,
        priority,
        time,
        status: i === 4 ? 2 : 0,
        project: 'p' + k,
        alerts: i === 2 ? [] : time ? [0] : [],
        demo: true,
      }),
    ),
    ...[
      ['Планёрка команды', 0, 1, 45],
      ['Обед с Анной', 1, 3, 60],
      ['Йога', 2, 5, 60],
    ].map(([title, tint, n, duration], i) =>
      blank({ id: 'sample' + i, type: 'event', title, tint, date: at, time: time(n), duration, demo: true }),
    ),
  ]
}
const minimalTabs = ['chat', 'calendar', 'all']
const params = new URLSearchParams(location.search)
function App() {
  const state = useSyncExternalStore(subscribe, get),
    s = state.settings
  const yesterday = useRef(day())
  const [requestedView, setView] = useState(nav[params.get('view')] ? params.get('view') : 'chat'),
    [modal, setModal] = useState(''),
    [short, collapse] = useState(false),
    [now, tick] = useState(D.local()),
    [project, choose] = useState(''),
    [query, search] = useState(''),
    [order, sort] = useState('time'),
    [board, kanban] = useState(false),
    [filters, filter] = useState(false),
    [completed, done] = useState(false),
    [date, pick] = useState(day()),
    [timer, time] = useState(0),
    [subset, setSubset] = useState('tasks'),
    [status, setStatus] = useState('active')
  const view = s.simple && !minimalTabs.includes(requestedView) ? 'chat' : requestedView
  useEffect(() => {
    if (s.simple) go(view)
  }, [s.simple])
  const first = !s.tz || s.detected !== detected()
  const blocked = () => {
    if (first) {
      setModal('zone')
      return true
    }
    return false
  }
  const real = Object.values(state.rows).filter((x) => !x.deleted)
  const demo = !state.hideExamples && !real.length && view === 'today' && date === day()
  const rows = demo ? examples() : real
  const projects = demo
    ? samples.map((title, i) => ({ id: 'p' + i, title }))
    : real.filter((x) => x.type === 'project')
  const start = day(),
    all = React.useMemo(() => {
      const single = rows
        .filter((x) => ['event', 'task'].includes(x.type) && x.repeat === 'none')
        .map((x) => display(x))
      const series = expand(
        rows.filter((x) => x.repeat !== 'none'),
        add(start, -30),
        add(start, 90),
      )
      return [...single, ...series].sort((a, b) =>
        (a.localDate + a.localTime).localeCompare(b.localDate + b.localTime),
      )
    }, [state.rows, demo, start, s.tz, now.hour])
  useEffect(() => {
    if (yesterday.current !== start) {
      if (date === yesterday.current) pick(start)
      yesterday.current = start
    }
  }, [start])
  const overdue = (x) =>
    x.status < 2 && ((x.deadline && x.deadline < start) || (x.localDate && x.localDate < start))
  const tasks = all.filter((x) => x.type === 'task')
  const planned = expand(rows, date, date).filter((x) => x.localDate === date && x.status < 3)
  const agenda = planned.filter((x) => x.type === 'event' || x.localTime)
  const inbox = tasks.filter((x) => !x.date && !x.project)
  const next = all.filter((x) => x.localDate >= start)
  const bells = all
    .filter((x) => x.status < 2 && alarms(x).some((t) => t >= Date.now()))
    .sort((a, b) => alarms(a).find((t) => t >= Date.now()) - alarms(b).find((t) => t >= Date.now()))
  const activeCount = (list) => list.filter((x) => x.status < 2).length
  const counts = {
    today: activeCount(tasks.filter((x) => x.localDate === start)),
  }
  const close = () => setModal('')
  function go(v) {
    setView(v)
    filter(false)
    kanban(false)
    pick(day())
    search('')
    done(false)
    setSubset('tasks')
    setStatus('active')
    document.querySelector('main')?.scrollTo(0, 0)
  }
  const open = (x) => {
    if (blocked()) return
    if (x.demo) {
      toast('Пример дня. Новая личная запись заменит примеры.')
      x = blank({ ...x, id: uid(), demo: false, project: '' })
    }
    setModal(x)
  }
  const newTask = () =>
    open(
      blank({
        date: view === 'today' ? date : '',
        project: view === 'project' ? project : '',
        alerts: subset === 'bells' ? [0] : [],
      }),
    )
  async function change(x, patch, op = uid()) {
    if (blocked()) return
    if (x.demo) {
      open({ ...x, ...patch })
      return
    }
    const r = edit(get().rows[x.id], x, patch)
    await commit([r], get().rows, op)
    toast(patch.status === 2 ? 'Выполнено' : 'Изменение сохранено', () => undo(op))
  }
  function openMessage(id) {
    close()
    go('chat')
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document.getElementById('message-' + id)?.scrollIntoView({ block: 'center' }),
      ),
    )
  }
  useAndroidNotifications(state, start, openMessage)
  async function onURL(url) {
    const p = new URL(url, location.origin).searchParams
    if (p.get('message')) openMessage(p.get('message'))
    if (p.has('share')) await share(p.get('share'))
    if (p.get('open')) {
      await sync()
      const root = get().rows[p.get('open')]
      if (root && !root.deleted) {
        const x = occurrence(root, p.get('origin'))
        const action = p.get('action')
        if (action && p.get('tag')) {
          const tag = p.get('tag')
          if (!alarms(x).some((t) => key(x) + '#' + t === tag)) {
            toast('Сигнал изменился. Проверьте запись.')
            open(x)
            return
          }
          await change(
            x,
            action === 'done' ? { status: 2 } : { snooze: Date.now() + s.delay * 60000 },
            'notification:' + tag,
          )
        } else {
          const tag = p.get('tag') || key(x) + '#' + Date.now()
          await mutate((st) => {
            const id = 'alarm:' + tag
            const msg = st.chat.find((m) => m.id === id)
            st.chat = st.chat.filter((m) => m.id !== id)
            st.chat.push(
              msg || {
                id,
                keys: [key(x)],
                reply: 'Напоминание',
                repliedAt: Date.now(),
                alarm: Number(tag.split('#')[1]) || Date.now(),
              },
            )
            st.seen = { ...st.seen, [tag]: true }
          })
          close()
          go('chat')
          requestAnimationFrame(() =>
            document.querySelector('.messages > :last-child')?.scrollIntoView({ block: 'end' }),
          )
        }
      } else toast('Запись не найдена. Проверьте синхронизацию.')
    }
  }
  useEffect(() => {
    const refresh = () =>
      api('status', {})
        .then(({ syncAvailable }) => {
          if (get().syncAvailable === !!syncAvailable && !get().token) return
          return mutate((st) => {
            st.syncAvailable = !!syncAvailable
            if (!syncAvailable) {
              st.settings.sync = false
              st.settings.push = false
              delete st.syncError
            }
          })
        })
        .catch(() => {})
    refresh()
    window.addEventListener('online', refresh)
    return () => window.removeEventListener('online', refresh)
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = s.dark ? 'dark' : 'light'
  }, [s.dark])
  useEffect(() => {
    tick(D.local())
    if (!first) {
      pick(day())
      foreground()
      onURL(location.href)
      history.replaceState(null, '', './')
    }
    const t = setInterval(() => {
      tick(D.local())
      if (!first) foreground()
    }, 10000)
    const network = () => {
      if (!first) sync()
      tick(D.local())
    }
    const msg = (e) => (e.data?.url ? onURL(e.data.url) : network())
    navigator.serviceWorker?.addEventListener('message', msg)
    window.addEventListener('online', network)
    window.addEventListener('focus', network)
    const interval = setInterval(network, 45000)
    return () => {
      clearInterval(t)
      clearInterval(interval)
      window.removeEventListener('online', network)
      window.removeEventListener('focus', network)
      navigator.serviceWorker?.removeEventListener('message', msg)
    }
  }, [s.tz, first, s.delay])
  useEffect(() => {
    if (!first && s.sync) {
      const t = setTimeout(sync, 400)
      return () => clearTimeout(t)
    }
  }, [JSON.stringify(state.dirty), s.sync, first])
  useEffect(() => {
    const fn = (e) => {
      if (modal) return
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK') {
        e.preventDefault()
        if (!s.simple) go('search')
      }
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
      if (e.code === 'KeyN' && !e.metaKey && !e.ctrlKey && view !== 'calendar') newTask()
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault()
        undo()
      }
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  })
  useEffect(() => {
    if (!timer) return
    const t = setInterval(() => {
      tick(D.local())
      if (Date.now() >= timer) {
        time(0)
        toast('Время фокуса закончилось')
      }
    }, 1000)
    return () => clearInterval(t)
  }, [timer])
  const navButton = (v, current) => {
    const [I, label] = nav[v]
    return (
      <button
        key={v}
        className={v === current ? 'selected' : ''}
        aria-current={v === current ? 'page' : undefined}
        title={label}
        aria-label={label}
        onClick={() => go(v)}
      >
        <I />
        <span>{label}</span>
        {!!counts[v] && <small>{counts[v]}</small>}
      </button>
    )
  }
  const isToday = view === 'today',
    isChat = view === 'chat'
  const title =
    view === 'project'
      ? projects.find((r) => r.id === project)?.title
      : isToday && date !== start
        ? cap(fmt(date, 'cccc'))
        : s.simple && view === 'all'
          ? 'Задачи'
          : nav[view][1]
  const source =
    {
      today: [
        ...planned.filter((x) => x.type === 'task'),
        ...(date === start ? tasks.filter((x) => x.localDate !== date && overdue(x)) : []),
      ],
      all: { tasks, inbox, bells, next }[subset],
      search: all,
      project: all.filter((x) => x.project === project),
    }[view] || []
  const filtered = source
    .filter((x) =>
      [
        x.title,
        x.notes,
        x.place,
        x.tags,
        x.deadline,
        x.date,
        x.priority === 3 ? 'важно' : '',
        overdue(x) ? 'просрочено' : '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .sort((a, b) =>
      order === 'priority' ? b.priority - a.priority : order === 'name' ? a.title.localeCompare(b.title) : 0,
    )
  async function batchDelete() {
    const items = filtered.filter((x) => (status === 'active' ? x.status < 2 : x.status === +status))
    if (
      !items.length ||
      !confirm(
        'В корзину попадут выбранные фильтром записи (' +
          items.length +
          '). Продолжить?\n' +
          items.slice(0, 10).map(describe).join('\n'),
      )
    )
      return
    const changed = new Map()
    for (const x of items) changed.set(x.id, edit(changed.get(x.id) || state.rows[x.id], x, { deleted: true }))
    const op = uid()
    await commit([...changed.values()], state.rows, op)
    toast('Перемещено в корзину', () => undo(op))
  }
  const unfinished = filtered.filter((x) => x.status < 2),
    finished = filtered.filter((x) => x.status >= 2)
  function row(x) {
    const p = projects.find((a) => a.id === x.project),
      event = x.type === 'event',
      late = overdue(x)
    const stamp =
      view === 'all' && subset === 'bells'
        ? D.fromMillis(alarms(x).find((t) => t > Date.now()) || 0).toFormat('dd.MM.yyyy HH:mm')
        : [(!isToday || late) && fmt(x.localDate, 'd MMM yyyy'), x.localTime].filter(Boolean).join(' ')
    return (
      <div
        className={'task ' + (x.status >= 2 ? 'done ' : '') + (x.tint != null ? 'tint' + x.tint : '')}
        key={key(x)}
        draggable={!x.demo}
        onDragStart={(e) => e.dataTransfer.setData('text/plain', key(x))}
      >
        {event ? (
          <Icon label="Событие" icon={CalendarDays} onClick={() => open(x)} />
        ) : (
          <button
            role="checkbox"
            aria-checked={x.status === 2}
            aria-label={'Выполнено — ' + x.title}
            className="box"
            onClick={() => change(x, { status: x.status === 2 ? 0 : 2 })}
          >
            {x.status === 2 && <Check />}
          </button>
        )}
        <button className="taskMain" onClick={() => open(x)}>
          <span>{x.title}</span>
          <small>
            {stamp && (
              <span className={late ? 'danger' : ''}>
                {subset === 'bells' ? <Bell /> : <Clock3 />}
                {stamp}
              </span>
            )}
            {subset !== 'bells' && alarms(x).length > 0 && (
              <span>
                <Bell />
                {alarms(x)
                  .map((t) =>
                    D.fromMillis(t).toFormat(
                      day(D.fromMillis(t)) === x.localDate ? 'HH:mm' : 'dd.MM.yyyy HH:mm',
                    ),
                  )
                  .join(', ')}
              </span>
            )}
            {x.window && !x.date && (
              <span>
                <Bell />
                {fmt(x.window.start)} – {fmt(x.window.end)}
              </span>
            )}
            {!s.simple && p && (
              <span style={{ '--color': colors[projects.indexOf(p) % 5] }}>
                <i />
                {p.title}
              </span>
            )}
            {x.tags && <span>{x.tags}</span>}
            {x.steps.length > 0 && (
              <span>
                <SquareCheckBig />
                {x.steps.filter((a) => a.done).length}/{x.steps.length}
              </span>
            )}
            {x.origin && <Repeat2 />}
            {x.deadline && <span>До {fmt(x.deadline)}</span>}
            {!isToday && x.place && <span>{x.place}</span>}
          </small>
        </button>
        {!!x.priority && <Flag className={'priority p' + x.priority} />}
      </div>
    )
  }
  const list = (
    <section className="list">
      <div className="sectionHead">
        <h2>
          {isToday || view === 'all' ? 'Задачи' : 'Записи'} <em>{unfinished.length}</em>
        </h2>
        <div className="row">
          {!s.simple && !isToday && (
            <Icon
              icon={board ? List : Columns3}
              label={board ? 'Список' : 'Доска'}
              onClick={() => kanban(!board)}
            />
          )}
          {!s.simple && (
            <Icon icon={SlidersHorizontal} label="Фильтры и сортировка" onClick={() => filter(!filters)} />
          )}
          <Icon icon={Plus} label="Добавить задачу" onClick={newTask} />
        </div>
      </div>
      {!s.simple && (filters || view === 'search') && (
        <div className="row wrap filter">
          <input
            autoFocus
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="Название, тег, место, «важно»…"
          />
          {view === 'all' && (
            <Select aria-label="Показать" value={subset} onChange={(e) => setSubset(e.target.value)}>
              <option value="tasks">Все задачи</option>
              <option value="inbox">Без даты и проекта</option>
              <option value="next">Предстоящие</option>
              <option value="bells">С напоминанием</option>
            </Select>
          )}
          <Select value={order} onChange={(e) => sort(e.target.value)} aria-label="Сортировка">
            <option value="time">По дате</option>
            <option value="name">По названию</option>
            <option value="priority">По приоритету</option>
          </Select>
          <Select aria-label="Статус" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Активные</option>
            {statuses.map((l, i) => (
              <option key={l} value={i}>
                {l}
              </option>
            ))}
          </Select>
          {query && (
            <button onClick={() => mutate((st) => (st.filters = [...new Set([...st.filters, query])]))}>
              Сохранить фильтр
            </button>
          )}
          {query && !demo && filtered.length > 0 && (
            <button className="danger" onClick={batchDelete}>
              Удалить по фильтру
            </button>
          )}
          {state.filters.map((q) => (
            <div className="row" key={q}>
              <button onClick={() => search(q)}>{q}</button>
              <Icon
                icon={X}
                label="Убрать фильтр"
                onClick={() => mutate((st) => (st.filters = st.filters.filter((a) => a !== q)))}
              />
            </div>
          ))}
        </div>
      )}
      {board ? (
        <div className="board">
          {statuses.slice(0, 3).map((l, i) => (
            <div
              key={l}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const x = filtered.find((t) => key(t) === e.dataTransfer.getData('text/plain'))
                if (x) change(x, { status: i })
              }}
            >
              <h3>{l}</h3>
              {filtered.filter((x) => x.status === i).map(row)}
            </div>
          ))}
        </div>
      ) : (
        <>
          {(status === 'active' ? unfinished : filtered.filter((x) => x.status === +status)).map(row)}
          {!unfinished.length && status === 'active' && (
            <div className="empty">
              <SquareCheckBig />
              <h3>{query ? 'Ничего не найдено' : isToday ? 'День свободен' : 'Пока нет записей'}</h3>
              <p>Добавьте дело вручную или голосом в чате</p>
            </div>
          )}
          {finished.length > 0 && status === 'active' && (
            <>
              <button className="finished" onClick={() => done(!completed)}>
                {completed ? <ChevronUp /> : <ChevronRight />}Завершённые · {finished.length}
              </button>
              {completed && finished.map(row)}
            </>
          )}
        </>
      )}
    </section>
  )
  const projectButtons = projects.map((r, i) => (
    <button
      key={r.id}
      className={view === 'project' && r.id === project ? 'selected' : ''}
      onClick={() => {
        if (demo) {
          toast('Пример проекта. Добавьте свой кнопкой «+».')
          return
        }
        choose(r.id)
        go('project')
      }}
      title={r.title}
    >
      {r.project && <ChevronRight />}
      <i style={{ background: colors[i % 5] }} />
      <span>{r.title}</span>
    </button>
  ))
  const addProject = () => open(blank({ type: 'project' }))
  const settingsButton = (
    <button
      title="Настройки"
      aria-label="Настройки"
      aria-haspopup="dialog"
      onClick={() => setModal('settings')}
    >
      <Gear />
      <span>Настройки</span>
      {(state.syncError || Object.keys(state.conflicts).length > 0) && <b>!</b>}
    </button>
  )
  const activeTab = ['project', 'search'].includes(view) ? 'all' : view
  return (
    <div className={short ? 'app short' : 'app'}>
      <aside>
        <div className="logo">
          <Icon
            icon={PanelLeft}
            label={short ? 'Развернуть меню' : 'Свернуть меню'}
            onClick={() => collapse(!short)}
          />
        </div>
        <nav>
          {s.simple ? (
            minimalTabs.map((v) => navButton(v, view))
          ) : (
            <>
              {navButton('chat', view)}
              <button onClick={() => go('search')} title="Поиск">
                <Search />
                <span>Поиск</span>
                <kbd>⌘ K</kbd>
              </button>
              <hr />
              {['today', 'calendar', 'all'].map((v) => navButton(v, view))}
              <hr />
              <div className="projects">
                <b>Проекты</b>
                <Icon icon={Plus} label="Добавить проект" onClick={addProject} />
              </div>
              {projectButtons}
            </>
          )}
        </nav>
        <div className="bottomNav">{settingsButton}</div>
      </aside>
      <div className="body">
        <main className={isChat ? 'chatMain' : ''}>
          <div className="page" key={view === 'project' ? view + project : view}>
            {isToday ? (
              <div className="dayTitle">
                <div className="heading">
                  <h1>{title}</h1>
                  <div className="row">
                    <span>{cap(fmt(date, 'cccc, d MMMM yyyy'))}</span>
                    <Icon icon={ChevronLeft} label="Предыдущий день" onClick={() => pick(add(date, -1))} />
                    <Icon icon={ChevronRight} label="Следующий день" onClick={() => pick(add(date, 1))} />
                  </div>
                </div>
                {demo && (
                  <button className="demo" onClick={() => mutate((st) => (st.hideExamples = true))}>
                    Пример дня <X />
                  </button>
                )}
              </div>
            ) : (
              !isChat &&
              view !== 'all' && (
                <header className="title">
                  <h1>{title}</h1>
                  {view === 'project' && (
                    <Icon icon={Pencil} label="Изменить проект" onClick={() => open(state.rows[project])} />
                  )}
                </header>
              )
            )}
            {first && <ZonePrompt change={() => setModal('zone')} />}
            {(!navigator.onLine || state.syncError || !!Object.keys(state.conflicts).length) && (
              <button className="warning" onClick={() => setModal('settings')}>
                {!navigator.onLine
                  ? 'Офлайн · изменения на устройстве'
                  : state.syncError || 'Конфликт синхронизации'}
              </button>
            )}
            {!!timer && (
              <button className="sub" onClick={() => time(0)}>
                Фокус · {Math.max(0, Math.ceil((timer - Date.now()) / 1000))} с · Стоп
              </button>
            )}
            {!s.simple && view === 'all' && (
              <div className="taskTools">
                <div className="row">
                  <button onClick={() => go('search')}>
                    <Search />
                    Поиск
                  </button>
                  <Icon icon={Plus} label="Добавить проект" onClick={addProject}>
                    Проект
                  </Icon>
                </div>
                {!!projects.length && <div className="projectStrip">{projectButtons}</div>}
              </div>
            )}
            {isToday ? (
              <div className="today">
                {list}
                <section className="schedule">
                  <div className="sectionHead">
                    <h2>Расписание</h2>
                    <div className="row">
                      <Icon icon={CalendarDays} label="Открыть календарь" onClick={() => go('calendar')} />
                      <Icon
                        icon={Plus}
                        label="Добавить событие"
                        onClick={() => open(blank({ date, type: 'event' }))}
                      />
                    </div>
                  </div>
                  <Grid days={[date]} items={agenda} compact {...{ open, change, now }} />
                </section>
              </div>
            ) : view === 'calendar' ? (
              <Calendar {...{ rows, open, change, now }} />
            ) : isChat ? (
              <Chat {...{ state, open, change }} />
            ) : (
              list
            )}
          </div>
        </main>
        <Composer {...{ state, go, blocked, modal, close }} settings={() => setModal('settings')} />
        <div className="tabs" role="navigation" aria-label="Разделы">
          {(s.simple ? minimalTabs : ['chat', 'today', 'calendar', 'all']).map((v) => navButton(v, activeTab))}
          {settingsButton}
        </div>
      </div>
      {modal === 'zone' && <Zone close={close} />}
      {modal === 'settings' && <Settings {...{ state, close, setModal }} />}
      {modal && typeof modal === 'object' && (
        <Editor
          initial={modal}
          close={close}
          focus={(x) => {
            time(Date.now() + (x.duration || 25) * 60000)
            close()
          }}
        />
      )}
      {modal === 'trash' && (
        <Modal title="Корзина" close={close}>
          {Object.values(state.rows)
            .flatMap((x) =>
              x.deleted
                ? [x]
                : Object.entries(x.exceptions)
                    .filter(([, r]) => r.deleted)
                    .map(([origin, r]) => ({ ...r, origin })),
            )
            .map((x) => (
              <button key={key(x)} className="result" onClick={() => change(x, { deleted: false })}>
                {x.title} · Восстановить
              </button>
            ))}
          <button onClick={() => undo()}>Отменить последнее изменение</button>
        </Modal>
      )}
      <Toast />
    </div>
  )
}
window.addEventListener('unhandledrejection', (e) => toast(e.reason?.message || 'Ошибка. Проверьте хранилище.'))
// Text fields can match :focus-visible even after a pointer click.
window.addEventListener('pointerdown', () => (document.documentElement.dataset.pointer = 'true'), true)
window.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Tab' || e.key.startsWith('Arrow')) delete document.documentElement.dataset.pointer
  },
  true,
)
await load()
if (!window.RitmAndroid && navigator.serviceWorker) navigator.serviceWorker.register('./sw.js')
await mutate((st) => {
  if (!st.routerVersion) {
    if (st.settings.model === 'gemini-3.1-flash-lite') st.settings.model = 'auto'
    st.routerVersion = 1
  }
  for (const m of st.chat)
    if (m.reply === undefined) {
      m.failed = true
      if (m.sentAt != null) m.repliedAt = Date.now()
      m.reply = 'Обработка прервалась. Можно повторить.'
    }
})
createRoot(document.getElementById('root')).render(<App />)
