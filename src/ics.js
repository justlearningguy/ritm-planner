import { DateTime as D } from 'luxon'
import { add, day, expand, moment } from './core.js'
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, '\\$&')
const stamp = (d) => d.toUTC().toFormat("yyyyMMdd'T'HHmmss'Z'")
function fold(line) {
  let n = 0,
    out = ''
  for (const c of line) {
    const len = new TextEncoder().encode(c).length
    if (n + len > 75) {
      out += '\r\n '
      n = 1
    }
    n += len
    out += c
  }
  return out
}
export function ics(rows) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ritm//Planner RU//RU', 'CALSCALE:GREGORIAN']
  const start = day(),
    end = add(start, 365)
  for (const x of expand(rows, start, end)) {
    if (x.status >= 2 || !x.localDate) continue
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + x.id + '-' + (x.origin || 'single') + '@ritm.local',
      'DTSTAMP:' + stamp(D.local()),
      'SUMMARY:' + esc(x.title),
      'LOCATION:' + esc(x.place),
      'DESCRIPTION:' + esc(x.notes),
    )
    const dt = moment(x)
    if (dt) {
      lines.push('DTSTART:' + stamp(dt))
      if (x.duration) lines.push('DTEND:' + stamp(dt.plus({ minutes: x.duration })))
      for (const n of x.alerts)
        lines.push(
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'DESCRIPTION:' + esc(x.title),
          'TRIGGER:' + (n ? '-' : '') + 'PT' + n + 'M',
          'END:VALARM',
        )
    } else if (!x.time) lines.push('DTSTART;VALUE=DATE:' + x.date.replaceAll('-', ''))
    else throw Error('Неоднозначное время в ' + x.title)
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
