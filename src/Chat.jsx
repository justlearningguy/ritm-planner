import { Fact, Proposal, ReviewCapture } from './MemoryCards'
import { externalRequest, memoryPlan, fingerprint } from './memory'
import { correspondence, entries } from './capture'
import { routineRequest } from './routines'
import { dayDelete } from './day-delete'
import { commandsPlan, direct } from './actions'
import { cloudContext, prepare, quickAnswer } from './smart'
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react'
import {
  Pencil,
  CalendarDays,
  Bell,
  Brain,
  Mic,
  Paperclip,
  ArrowUp,
  Square,
  RotateCcw,
  X,
  Trash2,
  Play,
} from 'lucide-react'
import { openMic, parkMic, releaseMic, recorder, prepareLive, streamVoice } from './microphone'
import { base64, transcribe, keepClip, saveText, voiceWords } from './audio'
import { context, local, execute, dayRequest, memoryRequest } from './commands'
import { key, describe, uid, fmt } from './core'
import { api, get, mutate, write, undo, media } from './store'
import { Cards } from './Cards'
import { DateTime } from 'luxon'
import { Modal, Icon, toast } from './ui'
const privacy =
  'Google может использовать материалы бесплатного уровня для улучшения продуктов. Возможны лимиты и оплата по тарифу.'
async function attach(file) {
  if (!file) return
  if (file.size > 8 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type))
    throw Error('Выберите PNG, JPEG или WebP до 8 МБ')
  const bitmap = await createImageBitmap(file)
  if (bitmap.width * bitmap.height > 50000000) {
    bitmap.close()
    throw Error('Слишком большое изображение')
  }
  bitmap.close()
  const id = uid()
  await media(id, file)
  await mutate((s) => {
    s.photo = id
  })
}
export async function share(id) {
  const c = await caches.open('ritm-shared'),
    name = '/share/' + id,
    r = await c.match(name)
  if (!r) return
  const f = await r.formData()
  await mutate((s) => {
    s.draftRev = uid()
    s.draft = [s.draft, f.get('title'), f.get('text')].filter(Boolean).join(' ').slice(0, 16000)
  })
  await attach(f.get('photo'))
  await c.delete(name)
}
function Photo({ id }) {
  const [src, set] = useState('')
  useEffect(() => {
    let url
    media(id).then((b) => {
      if (b) set((url = URL.createObjectURL(b)))
    })
    return () => URL.revokeObjectURL(url)
  }, [id])
  return src && <img src={src} alt="Прикреплённое расписание" />
}
function errors(e) {
  if (e.name === 'TimeoutError') return 'Gemini не ответил вовремя. Повторите запрос.'
  return e.name === 'TypeError' ? 'Проверьте сеть и доступность сервера.' : e.message
}
function microphoneError(e) {
  if (e.name === 'NotAllowedError' || e.name === 'SecurityError')
    return 'Нет доступа к микрофону. Разрешите его в настройках приложения или сайта.'
  if (e.name === 'NotFoundError') return 'Микрофон не найден. Проверьте подключение устройства.'
  return 'Не удалось включить микрофон. Закройте другие приложения, которые могут его использовать, и попробуйте снова.'
}
function MessageTime({ at }) {
  if (!Number.isFinite(at)) return null
  const time = DateTime.fromMillis(at).setLocale('ru')
  return (
    <time className="messageTime" dateTime={time.toISO()}>
      {time.toFormat('d MMM yyyy · HH:mm')}
    </time>
  )
}
export function Chat({ state, open, change }) {
  const bottom = useRef()
  useEffect(() => {
    const last = bottom.current?.previousElementSibling
    if (last && last.offsetHeight > last.closest('main').clientHeight) last.scrollIntoView({ block: 'start' })
    else bottom.current?.scrollIntoView({ block: 'end' })
  }, [state.chat.length, state.chat.at(-1)?.id, state.chat.at(-1)?.reply])
  return (
    <div className="messages">
      {!state.chat.length && (
        <div className="intro">
          <h2>Что запланируем?</h2>
          {[
            [CalendarDays, 'Что у меня сегодня?'],
            [Bell, 'Напомни завтра в девять купить молоко'],
            [Brain, 'Запомни, что я работаю по будням'],
          ].map(([Symbol, q]) => (
            <button
              key={q}
              onClick={() =>
                mutate((s) => {
                  s.draft = q
                  s.draftRev = uid()
                })
              }
            >
              <Symbol />
              {q}
            </button>
          ))}
        </div>
      )}
      {state.chat.map((m) => (
        <div key={m.id} id={'message-' + m.id} className="exchange">
          {!m.alarm && !m.auto && (
            <>
              <div className="bubble">
                {m.photo && <Photo id={m.photo} />}
                {m.text}
              </div>
              <MessageTime at={m.sentAt} />
            </>
          )}
          <div className="answer">
            <div>
              {m.undone ? (
                'Действие отменено'
              ) : (
                <>
                  {m.alarm ? (
                    <strong className="alarmTitle">
                      <Bell />
                      Напоминание
                      {Math.floor(m.alarm / 60000) !== Math.floor(m.repliedAt / 60000) &&
                        ' · ' + DateTime.fromMillis(m.alarm).toFormat('dd.MM.yyyy HH:mm')}
                    </strong>
                  ) : (
                    (m.reply?.replace(
                      /^Сохранено(?: · [0-9]+)?\n?|^Ответ Gemini · без изменений\n?|^Ваши планы$/g,
                      '',
                    ) ?? 'Обрабатываю…')
                  )}
                  {[...(m.facts || []), ...(m.projects || [])].map((id) => {
                    const fact = state.rows[id]
                    return fact && !fact.deleted && <Fact key={id} {...{ fact, open }} />
                  })}
                  <Cards {...{ state, open, change, m }} />
                  {m.proposal && <Proposal {...{ m, state }} />}
                </>
              )}
              <MessageTime at={m.auto ? m.at : m.repliedAt} />
              {!m.alarm && (!m.auto || m.done) && (
                <div className="row">
                  {m.done && !m.undone && state.history.some((h) => h.op === m.id) && (
                    <button onClick={() => undo(m.id)}>
                      <RotateCcw />
                      Отменить
                    </button>
                  )}
                  {m.failed && (
                    <button onClick={() => window.dispatchEvent(new CustomEvent('retry', { detail: m }))}>
                      Повторить
                    </button>
                  )}
                  {!m.auto && (
                    <button
                      aria-label="Исправить текст"
                      title="Исправить текст"
                      onClick={async () => {
                        if (m.done && !m.undone) {
                          if (!confirm('Отменить результат и вернуть текст для исправления?')) return
                          await undo(m.id)
                        }
                        await mutate((s) => {
                          s.draft = m.text
                          s.draftRev = uid()
                          s.photo = m.photo
                        })
                      }}
                    >
                      <Pencil />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ))}
      <div ref={bottom} />
    </div>
  )
}
export function Composer({ state, go, blocked, settings, modal, close }) {
  const session = useRef(),
    input = useRef(),
    file = useRef(),
    [review, setReview] = useState(null),
    [preview, setPreview] = useState(''),
    [status, setStatus] = useState(''),
    [draft, setText] = useState(state.draft),
    busy = useRef(false)
  useLayoutEffect(() => {
    setText(state.draft)
  }, [state.draftRev])
  useLayoutEffect(() => {
    const el = input.current
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 150) + 'px'
  }, [draft])
  useEffect(() => {
    const fn = (e) => send(e.detail.text, e.detail.id, e.detail.photo)
    window.addEventListener('retry', fn)
    return () => window.removeEventListener('retry', fn)
  })
  async function send(request = draft, id = uid(), photo = get().photo || null) {
    if (blocked()) return
    if (status || session.current) {
      toast('Дождитесь окончания диктовки.')
      return
    }
    if (busy.current) {
      toast('Дождитесь ответа. Текст остаётся в черновике.')
      return
    }
    const text = request.trim()
    if (!text && !photo) return
    const capture = correspondence(text, photo)
    const start = get(),
      cfg = start.settings
    if (start.receipts[id]) return
    if (
      photo &&
      (!start.cloudReady ||
        !confirm(
          (capture
            ? 'Google получит фото переписки, запрос, дату и часовой пояс. '
            : 'Google получит фото, запрос, недавний диалог и выборку расписания. ') +
            privacy +
            ' Отправить?',
        ))
    ) {
      if (!start.cloudReady) {
        toast('Подключите Gemini в разделе «Голос и ИИ». Фото осталось в черновике.')
        settings()
      }
      return
    }
    busy.current = true
    if (input.current.value.trim() === text || start.draft === text) setText('')
    go('chat')
    try {
      await mutate((st) => {
        st.chat = st.chat.filter((m) => m.id !== id)
        st.chat.push({ id, text, photo, sentAt: Date.now() })
        if (st.draft.trim() === text) st.draft = ''
        if (st.photo === photo) st.photo = null
      })
      let plan
      const removal = !photo && dayDelete(text, start.rows)
      const external =
        !photo && !removal && (routineRequest(text, start.rows) || externalRequest(text, start.rows))
      const requestContext = removal || external ? null : cloudContext(start, text, photo)
      const agenda = !photo && dayRequest(text)
      const memory = !external && !removal && !photo && memoryRequest(text, start.rows)
      const quick =
        removal ||
        external ||
        (!photo &&
          (direct(text, start, requestContext.ctx, !start.cloudReady || !navigator.onLine) ||
            quickAnswer(text, start.rows, requestContext.ctx)))
      if (quick) plan = quick
      else if (memory) plan = memory
      else if (agenda) plan = { agenda, reply: agenda.label }
      else if (start.cloudReady && (photo || navigator.onLine)) {
        const { ctx } = requestContext
        const img = photo && (await media(photo))
        if (photo && !img) throw Error('Прикрепите снимок повторно')
        const data = await api('gemini', {
          text,
          ctx,
          model: cfg.model,
          photo: img ? { mimeType: img.type, data: await base64(img) } : null,
        })
        if (capture) {
          const result = entries(data.operations, start.rows)
          const note = [result.note, data.question].filter(Boolean).join(' ')
          if (!result.proposals.length)
            plan = {
              reply: note || 'Не нашёл однозначных договорённостей. Уточните, какие сообщения учитывать.',
            }
          else {
            const ids = await new Promise((resolve) => setReview({ ...result, note, resolve }))
            plan = ids.length
              ? memoryPlan(
                  result.proposals.filter((p) => ids.includes(p.row.id)).map((p) => p.row),
                  note,
                )
              : { reply: 'Ничего не добавлено.' }
          }
        } else if (data.cards?.length && !data.operations.length) {
          const list = /карточ|списк|покажи|планы|расписание|какие/i.test(text)
          plan =
            data.text && !list
              ? { reply: data.text, refs: data.cards }
              : { cards: data.cards, reply: data.text || '' }
        } else if (data.operations.length) {
          if (
            !photo &&
            /^(на сколько|на какое время|во сколько|что|когда|где|покажи|какие|найди|сколько|почему|какой)\s/i.test(
              text,
            )
          )
            throw Error('Вопрос не изменил расписание. Уточните запрос.')
          plan = commandsPlan(data.operations, start, ctx, text, photo)
          plan.reply = [plan.reply, data.question].filter(Boolean).join(' ')
        } else {
          const claim =
            /изменено|запланировал|перенесено|сделано|добавлено|поставил|сохранил|создано|создал|добавил|перен[её]с|изменил|запомнил|выполнено|напомню|сохранено|установил/i.test(
              data.text,
            )
          plan = {
            reply: claim
              ? 'Gemini не передал действие. Уточните просьбу. Изменений нет.'
              : data.text || data.question || 'Уточните запрос.',
          }
        }
      } else plan = local(text, start.rows, start.pending)
      if (plan.review) {
        const agreed = await new Promise((resolve) => setReview({ ...plan.review, resolve }))
        if (!agreed) plan = { reply: 'Отменено. Все мероприятия на месте.' }
      }
      const rows = plan.rows || []
      if (plan.confirmSettings && !confirm(plan.reply + '\nПрименить?')) throw Error('Отменено.')

      if (
        (plan.confirm || ((photo || !quick) && (rows.length > 1 || plan.results?.length > 1))) &&
        rows.some((r) => start.rows[r.id]) &&
        !confirm(
          'Применить изменения?\n' +
            plan.results
              .map(
                (x) => (x.deleted ? 'Удалить · ' : '') + (x.repeat !== 'none' ? 'Серия · ' : '') + describe(x),
              )
              .join('\n'),
        )
      )
        throw Error('Пакет изменений отменён')
      await mutate((st) => {
        const msg = st.chat.find((m) => m.id === id)
        if (!msg) throw Error('Чат изменился')
        if (plan.review) {
          const current = dayDelete(text, st.rows)?.review
          if (
            st.settings.tz !== start.settings.tz ||
            current?.date !== plan.review.date ||
            JSON.stringify(current.keys) !== JSON.stringify(plan.review.keys)
          )
            throw Error('Календарь или дата изменились. Проверьте список заново.')
        }
        if (capture && rows.length) {
          if (
            st.settings.tz !== start.settings.tz ||
            rows.some((r) =>
              Object.values(st.rows).some((x) => !x.deleted && fingerprint(x) === fingerprint(r)),
            )
          )
            throw Error('Данные изменились. Проверьте предложения заново.')
        }
        write(st, rows, start.rows, id, plan.preferences, start.settings)
        st.pending = plan.pending
        Object.assign(msg, {
          repliedAt: Date.now(),
          done: !!rows.length || !!plan.preferences,
          refs: plan.refs,
          proposal: plan.proposal,
          private: !!capture || !!plan.facts?.length,
          facts: plan.facts,
          projects: rows.filter((r) => r.type === 'project').map((r) => r.id),
          agenda: plan.agenda,
          briefGroups: plan.briefGroups,
          keys: plan.cards || plan.results?.filter((r) => r.type !== 'project' && r.type !== 'fact').map(key),
          question: plan.reply?.includes('?') ? plan.reply : undefined,
          reply: plan.reply || '',
        })
      })
    } catch (e) {
      await mutate((st) => {
        const m = st.chat.find((m) => m.id === id)
        if (m)
          Object.assign(m, {
            failed: true,
            repliedAt: Date.now(),
            reply: errors(e) + ' Изменения не применены.',
          })
        else st.draft = text
      })
    } finally {
      busy.current = false
    }
  }
  async function process(id, draftOnly = false, recording, live, at) {
    if (!recording && (status || session.current)) return
    setStatus('Распознаю…')

    try {
      if (!live && !navigator.onLine) throw Error('Нет сети. Повторите позже.')
      if (!get().cloudReady) throw Error('Подключите Gemini в настройках «Голос и ИИ».')
      let text
      if (live) {
        const result = await live.result
        if (result.error) {
          const fragment = (result.text + ' ' + result.partial).trim()
          if (fragment)
            await mutate((st) => {
              const clip = st.clips.find((c) => c.id === id)
              if (clip)
                clip.runs.push({ engine: 'interim', text: fragment, ms: Math.round(performance.now() - at) })
            })
          throw Error(result.error)
        }
        text = await saveText(id, result.text, at, 'live')
      } else text = await transcribe(id, recording, !recording)
      if (!draftOnly) {
        await mutate((st) => {
          st.draft = [st.draft, text].filter(Boolean).join(' ')
          st.draftRev = uid()
        })
        go('chat')
      }
    } catch (e) {
      toast(errors(e) + ' Аудио сохранено в настройках → Голос и ИИ → Архив аудио.')
    } finally {
      setStatus('')
    }
  }
  function stop(pointer) {
    const a = session.current
    if (!a || a.end || (pointer !== undefined && a.pointer !== pointer)) return
    a.end = true
    a.at = performance.now()
    if (!a.rec) {
      a.audio?.ctx.close().catch(() => {})
      setStatus('Ожидаю доступ…')
      return
    }
    setStatus('Распознаю…')
    a.live?.end()
    if (a.rec.state !== 'inactive') a.rec.stop()
    parkMic(a.stream)
  }
  async function record(pointer) {
    if (session.current || status || review || blocked()) return
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
      return toast('Микрофон недоступен. Используйте HTTPS или загрузите аудио в архиве аудио.')
    const a = (session.current = { pointer })
    setPreview('')
    setStatus('Микрофон…')
    try {
      const stream = openMic(() => !a.end && !document.hidden)
      const live = get().voiceLive && get().cloudReady && navigator.onLine
      if (live) a.audio = prepareLive()
      a.stream = stream instanceof MediaStream ? stream : await stream
      if (a.end || document.hidden) {
        a.stream.getTracks().forEach((track) => track.stop())
        a.audio?.ctx.close().catch(() => {})
        session.current = null
        setStatus('')
        toast('Микрофон не успел включиться. Зажмите ещё раз и дождитесь «Слушаю».')
        return
      }
      const rec = (a.rec = recorder(a.stream)),
        chunks = []
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      rec.onerror = () => {
        a.interrupted = true
        stop()
      }
      const track = a.stream.getAudioTracks()[0]
      const interrupted = () => {
        if (session.current === a && !a.end) {
          a.interrupted = true
          stop()
        }
      }
      track.addEventListener('ended', interrupted, { once: true })
      rec.onstop = async () => {
        track.removeEventListener('ended', interrupted)
        if (!a.end) stop()
        const blob = new Blob(chunks, { type: rec.mimeType || chunks[0]?.type })
        try {
          const id = await keepClip(blob)
          if (a.interrupted) toast('Микрофон отключился. Проверьте фрагмент в архиве аудио.')
          else await process(id, false, blob, a.live, a.at)
        } catch (e) {
          toast(errors(e))
          if (blob.size) {
            const link = document.createElement('a')
            link.href = URL.createObjectURL(blob)
            link.download = 'Ритм-запись'
            link.click()
            setTimeout(() => URL.revokeObjectURL(link.href), 30000)
          }
        } finally {
          session.current = null
          setPreview('')
          setStatus('')
        }
      }
      rec.start(250)
      if (live) {
        a.live = streamVoice(a.audio, a.stream, voiceWords(), (v) => {
          if (session.current === a) setPreview(v)
        })
        a.live.result.then((result) => {
          if (result.error && session.current === a && !a.end) setStatus('Идёт запись · поток недоступен')
        })
      }
      setStatus('Слушаю')
    } catch (e) {
      a.stream?.getTracks().forEach((t) => t.stop())
      a.audio?.ctx.close().catch(() => {})
      session.current = null
      setStatus('')
      toast(microphoneError(e))
    }
  }
  useEffect(() => {
    const hide = () => {
      stop()
      releaseMic()
    }
    const visibility = () => {
      if (document.hidden) hide()
    }
    // Cancel WebView's native long-press gesture before it cancels the pointer.
    const touch = (e) => {
      if (e.target.closest?.('.composer .mic') && e.cancelable) e.preventDefault()
    }
    document.addEventListener('touchstart', touch, { passive: false })
    window.addEventListener('pagehide', hide)
    window.addEventListener('blur', hide)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      document.removeEventListener('touchstart', touch)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('blur', hide)
      document.removeEventListener('visibilitychange', visibility)
      hide()
    }
  }, [])
  useEffect(() => {
    const key = (e) => {
      if (!modal && e.altKey && e.code === 'KeyM') {
        e.preventDefault()
        if (!e.repeat) record()
      }
    }
    const up = (e) => {
      if (e.code === 'KeyM') stop()
    }
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', up)
    }
  })
  const decide = (value) => {
    review.resolve(value)
    setReview(null)
  }
  const label = 'Микрофон'
  return (
    <div
      className="dock"
      onContextMenu={(e) => {
        // WebView can retarget a long press when the status row moves the mic.
        const hold = session.current
        if (hold && !hold.end) e.preventDefault()
      }}
    >
      {state.photo && (
        <div className="attached">
          <Photo id={state.photo} />
          <span>
            Фото уйдёт в Gemini после подтверждения
            {!correspondence(draft, state.photo) && (
              <button
                onClick={() =>
                  mutate((st) => {
                    st.draft = ('Разбери переписку. ' + draft).trim()
                    st.draftRev = uid()
                  })
                }
              >
                Разобрать переписку
              </button>
            )}
          </span>
          <Icon icon={X} label="Убрать снимок" onClick={() => mutate((st) => (st.photo = null))} />
        </div>
      )}
      {preview && (
        <div className="voicePreview">
          <small>Предварительно</small>
          {preview}
        </div>
      )}
      <div className="composer">
        <textarea
          rows={1}
          enterKeyHint="send"
          ref={input}
          aria-label="Сообщение"
          placeholder={status || 'Задача или вопрос…'}
          value={draft}
          onChange={(e) => {
            setText(e.target.value)
            const v = e.target.value
            mutate((st) => (st.draft = v))
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send(e.currentTarget.value)
            }
          }}
        />
        <input
          hidden
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            attach(e.target.files[0]).catch((err) => toast(err.message))
            e.target.value = ''
          }}
        />
        <Icon icon={Paperclip} label="Прикрепить фото" onClick={() => file.current.click()} />
        {(draft || state.photo) && (
          <Icon className="send" icon={ArrowUp} label="Отправить" onClick={() => send()} />
        )}
        <Icon
          className={'mic ' + (status ? 'live' : '')}
          icon={status === 'Слушаю' ? Square : Mic}
          label={label}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary) return
            e.currentTarget.setPointerCapture(e.pointerId)
            record(e.pointerId)
          }}
          onPointerUp={(e) => stop(e.pointerId)}
          onPointerCancel={(e) => stop(e.pointerId)}
          onLostPointerCapture={(e) => stop(e.pointerId)}
          onKeyDown={(e) => {
            if (['Space', 'Enter'].includes(e.code)) {
              e.preventDefault()
              if (!e.repeat) record()
            }
          }}
          onKeyUp={(e) => {
            if (['Space', 'Enter'].includes(e.code)) {
              e.preventDefault()
              stop()
            }
          }}
          onBlur={() => {
            if (session.current?.pointer === undefined) stop()
          }}
        />
      </div>
      {status && (
        <div className="voiceStatus" role="status">
          {status}
        </div>
      )}
      {review?.proposals ? (
        <ReviewCapture {...{ review, decide }} />
      ) : (
        review && (
          <Modal title="Удалить мероприятия?" close={() => decide(false)}>
            <b>
              Только {fmt(review.date)} · {review.items.length}
            </b>
            <div className="removeList">
              {review.items.map((x) => (
                <div key={key(x)}>
                  <small>{x.localTime || 'Весь день'}</small>
                  <span>
                    {x.title}
                    {x.origin && <small> · одно повторение</small>}
                  </span>
                </div>
              ))}
            </div>
            <div className="row wrap">
              <button onClick={() => decide(false)}>Отмена</button>
              <button className="primary" onClick={() => decide(true)}>
                В корзину · {review.items.length}
              </button>
            </div>
          </Modal>
        )
      )}
      {modal === 'preview' && (
        <Modal title="Данные для ИИ" close={close}>
          <pre>{JSON.stringify(cloudContext(state, draft, state.photo), null, 2)}</pre>
        </Modal>
      )}
      {modal === 'archive' && (
        <Modal title="Архив аудио" close={close}>
          <p>Звук и расшифровки хранятся на устройстве. Для распознавания в Gemini Transcribe 1 нужна сеть.</p>
          <input
            type="file"
            accept="audio/*"
            onChange={async (e) => {
              if (e.target.files[0]) await keepClip(e.target.files[0])
            }}
          />
          <p>{status}</p>
          {state.clips.map((c) => (
            <section key={c.id}>
              <div className="row">
                <b>{new Date(c.at).toLocaleString('ru')}</b>
                <Icon
                  label="Послушать"
                  icon={Play}
                  onClick={async () => {
                    const u = URL.createObjectURL(await media(c.id))
                    const audio = new Audio(u)
                    audio.onended = () => URL.revokeObjectURL(u)
                    try {
                      await audio.play()
                    } catch {
                      URL.revokeObjectURL(u)
                      toast('Не удалось воспроизвести запись в этом браузере.')
                    }
                  }}
                />
                <Icon
                  label="Удалить запись"
                  icon={Trash2}
                  onClick={async () => {
                    if (confirm('Удалить запись и расшифровки?')) {
                      await mutate((st) => (st.clips = st.clips.filter((a) => a.id !== c.id)))
                      await media(c.id, null)
                    }
                  }}
                />
              </div>
              {c.runs.map((run, i) => (
                <p key={i}>
                  {run.engine === 'live'
                    ? 'Gemini Transcribe Live 1'
                    : run.engine === 'interim'
                      ? 'Неполный текст'
                      : run.engine === 'google'
                        ? 'Gemini Transcribe 1'
                        : 'Архивная расшифровка'}{' '}
                  · {run.ms} мс
                  <br />
                  {run.text}
                  <button
                    onClick={() => {
                      mutate((st) => {
                        st.draft = run.text
                        st.draftRev = uid()
                      })
                      close()
                    }}
                  >
                    В черновик
                  </button>
                </p>
              ))}
              <div className="row wrap">
                <button disabled={!!status} onClick={() => process(c.id, true)}>
                  Только расшифровать
                </button>
                {!c.runs.some((r) => r.engine !== 'interim') && (
                  <button
                    disabled={!!status}
                    onClick={() => {
                      close()
                      process(c.id)
                    }}
                  >
                    Распознать в черновик
                  </button>
                )}
              </div>
            </section>
          ))}
        </Modal>
      )}
    </div>
  )
}
