export function speechHints(words) {
  const config = { languageCodes: ['ru-RU'] }
  if (words != null) {
    if (
      !Array.isArray(words) ||
      words.length > 1000 ||
      words.some((w) => typeof w !== 'string' || !w.trim() || w.length > 100)
    )
      throw Error('Проверьте словарь диктовки.')
    if (words.length) config.customVocabulary = [...new Set(words.map((w) => w.trim()))]
  }
  return config
}
