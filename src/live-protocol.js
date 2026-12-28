import { speechHints } from './speech-hints.js'

export const endpoint =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

export function setup(words) {
  return JSON.stringify({
    setup: {
      model: 'models/gemini-transcribe-live-1',
      generationConfig: { responseModalities: ['TEXT'] },
      inputAudioTranscription: speechHints(words),
      realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
    },
  })
}

export function input(data) {
  const part =
    typeof data === 'string'
      ? { audio: { mimeType: 'audio/pcm;rate=16000', data } }
      : data
        ? { activityStart: {} }
        : { activityEnd: {} }
  return JSON.stringify({ realtimeInput: part })
}

export function transcript(response) {
  if (response.error)
    return { error: response.error.code === 429 ? 'Лимит Gemini исчерпан.' : 'Gemini не принял поток.' }
  if (response.setupComplete) return { ready: true }
  const c = response.serverContent
  return {
    partial: c?.interimInputTranscription?.text,
    final: c?.inputTranscription?.text,
    done: !!(c?.turnComplete || c?.generationComplete || c?.inputTranscription?.finished),
  }
}
