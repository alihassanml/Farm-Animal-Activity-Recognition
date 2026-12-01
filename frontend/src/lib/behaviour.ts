import type { Behaviour, RuleType } from '../api/types'

export const BEHAVIOURS: Behaviour[] = ['standing', 'lying', 'foraging']

export const BEHAVIOUR_LABEL: Record<Behaviour, string> = {
  standing: 'Standing',
  lying: 'Lying',
  foraging: 'Foraging',
}

/**
 * Labels older models (4- and 5-class) wrote to the database. They are no longer detected; old rows
 * are left out of charts and shown with this label in lists.
 */
export const LEGACY_BEHAVIOUR_LABEL: Record<string, string> = {
  drinking: 'Drinking (old data)',
  rumination: 'Rumination (old data)',
}

/** Label for any stored behaviour, including old ones. */
export function behaviourLabel(behaviour: string): string {
  return BEHAVIOUR_LABEL[behaviour as Behaviour] ?? LEGACY_BEHAVIOUR_LABEL[behaviour] ?? behaviour
}

/**
 * Data colours per behaviour, as token references (tokens.css), so SVG charts,
 * swatches and bars all read from the same source.
 *   peach = activity (standing, feeding), neutral grey = resting / lying.
 * FILL is for areas and swatches; STROKE is the deep tone for thin lines and
 * small marks that must stay visible on white.
 */
export const BEHAVIOUR_COLOR: Record<Behaviour, string> = {
  standing: 'var(--color-peach-600)',
  lying: 'var(--color-series-neutral)',
  foraging: 'var(--color-peach-300)',
}

export const BEHAVIOUR_STROKE: Record<Behaviour, string> = {
  standing: 'var(--color-peach-600)',
  lying: 'var(--color-faint)',
  foraging: 'var(--color-peach-600)',
}

export const RULE_LABEL: Record<RuleType, string> = {
  lying_ratio: 'Too much lying',
  no_foraging: 'No foraging',
}

export function describeRule(type: RuleType, threshold: number | null, windowSeconds: number): string {
  const window = formatWindow(windowSeconds)
  if (type === 'lying_ratio') return `Lying above ${threshold ?? 70}% over ${window}`
  return `No foraging seen for ${window}`
}

/** 3600 -> "1 hour", 90 -> "1 minute 30 seconds", 1 -> "1 second" (same wording as the backend). */
export function formatWindow(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const parts = (
    [
      [h, 'hour'],
      [m, 'minute'],
      [s, 'second'],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}${n === 1 ? '' : 's'}`)
  return parts.join(' ') || '0 seconds'
}

export type WindowUnit = 'seconds' | 'minutes' | 'hours'

export const WINDOW_UNIT_SECONDS: Record<WindowUnit, number> = { seconds: 1, minutes: 60, hours: 3600 }

/** Longest rule window the backend accepts (7 days). */
export const MAX_WINDOW_SECONDS = 7 * 24 * 3600

/** Largest unit that shows a window as a whole number: 7200 -> 2 hours, 90 -> 90 seconds. */
export function splitWindow(seconds: number): { value: number; unit: WindowUnit } {
  if (seconds % 3600 === 0) return { value: seconds / 3600, unit: 'hours' }
  if (seconds % 60 === 0) return { value: seconds / 60, unit: 'minutes' }
  return { value: seconds, unit: 'seconds' }
}
