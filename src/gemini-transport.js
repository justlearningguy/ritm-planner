// Tools are applied only after a complete candidate. Never merge attempts.
class TemporaryError extends Error {}
const interrupted = () => new TemporaryError('Ответ Gemini оборвался. Попробуйте ещё раз.')

async function readStream(response, progress) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parts = []
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = done ? '' : frames.pop()
      for (const frame of frames) {
        const payload = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5))
          .join('\n')
        if (!payload.trim()) continue
        const data = JSON.parse(payload)
        if (data.promptFeedback?.blockReason)
          throw Error('Gemini отклонил запрос. Попробуйте переформулировать.')
        const candidate = data.candidates?.[0]
        if (!candidate) continue
        progress()
        parts.push(...(candidate.content?.parts || []))
        if (candidate.finishReason) {
          if (candidate.finishReason === 'STOP') return parts
          if (candidate.finishReason === 'MALFORMED_FUNCTION_CALL') throw interrupted()
          if (candidate.finishReason === 'MAX_TOKENS')
            throw Error('Ответ слишком длинный. Разделите запрос на части.')
          throw Error('Gemini не завершил ответ. Попробуйте переформулировать запрос.')
        }
      }
      if (done) throw interrupted()
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

async function attempt(fetcher, key, model, body, chat) {
  const controller = new AbortController()
  const stop = () => controller.abort()
  const limit = setTimeout(stop, chat ? 90000 : 80000)
  let idle
  const progress = () => {
    clearTimeout(idle)
    idle = setTimeout(stop, 35000)
  }
  if (chat) progress()
  try {
    const method = chat ? 'streamGenerateContent?alt=sse' : 'generateContent'
    const res = await fetcher(
      'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':' + method,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        redirect: 'error',
        body,
        signal: controller.signal,
      },
    )
    if (!res.ok) {
      if ([408, 500, 502, 503, 504].includes(res.status))
        throw new TemporaryError('Gemini временно недоступен (' + res.status + '). Повторите позже.')
      if (res.status === 429) throw Error('Лимит Gemini исчерпан. Повторите позже.')
      throw Error('Ошибка Gemini ' + res.status + '. Проверьте доступ к модели и ключ.')
    }
    if (chat && res.headers?.get('content-type')?.includes('text/event-stream'))
      return await readStream(res, progress)
    const data = await res.json()
    return data.candidates?.[0]?.content?.parts || []
  } catch (error) {
    if (controller.signal.aborted || error.name === 'TimeoutError')
      throw new TemporaryError('Gemini долго не присылал данные. Повторите запрос.')
    if (error instanceof TypeError)
      throw new TemporaryError('Не удалось получить ответ Gemini. Проверьте подключение к интернету.')
    if (error instanceof SyntaxError) throw interrupted()
    throw error
  } finally {
    clearTimeout(limit)
    clearTimeout(idle)
  }
}

export async function generate(fetcher, key, model, body, chat, auto, onRetry) {
  try {
    return { model, out: await attempt(fetcher, key, model, body, chat) }
  } catch (error) {
    if (!chat || !(error instanceof TemporaryError) || globalThis.navigator?.onLine === false) throw error
    if (auto) model = model === 'gemini-3.1-flash-lite' ? 'gemini-3.5-flash-lite' : 'gemini-3.1-flash-lite'
    onRetry?.(model)
    await new Promise((resolve) => setTimeout(resolve, 600))
    return { model, out: await attempt(fetcher, key, model, body, chat) }
  }
}
