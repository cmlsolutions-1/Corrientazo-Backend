export const BOGOTA_TIME_ZONE = 'America/Bogota'

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BOGOTA_TIME_ZONE,
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

export interface BogotaClock {
  /** 0 = domingo … 6 = sábado. */
  weekday: number
  /** Minuto del día (0-1439); los segundos se descartan, como en el frontend. */
  minuteOfDay: number
}

/** Día de la semana y minuto del día en Bogotá (equivale a `bogotaParts` del frontend). */
export function bogotaClock(at: Date): BogotaClock {
  const parts = formatter.formatToParts(at)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? ''
  return {
    weekday: WEEKDAYS[part('weekday')],
    minuteOfDay: Number(part('hour')) * 60 + Number(part('minute')),
  }
}

/** `HH:MM` o `HH:MM:SS` → minuto del día. */
export function minuteOfDay(time: string): number {
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + minute
}

/** `HH:MM:SS` (PostgreSQL) → `HH:MM`. */
export const toHourMinute = (time: string): string => time.slice(0, 5)

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BOGOTA_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** Fecha calendario en Bogotá (`YYYY-MM-DD`). */
export const bogotaDate = (at: Date): string => dateFormatter.format(at)
