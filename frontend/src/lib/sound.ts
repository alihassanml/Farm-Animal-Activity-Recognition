import dropUrl from '../assets/sound/drop.mp3'

let audio: HTMLAudioElement | null = null

/**
 * Plays the "drop" notification sound (new alert, analysis found cows).
 * Restarts it if it is already playing. Browsers block sound until the user has clicked or
 * typed on the page once; that rejection is ignored, so a blocked sound never breaks the app.
 */
export function playDetectionSound() {
  try {
    audio ??= new Audio(dropUrl)
    audio.currentTime = 0
    void audio.play().catch(() => {})
  } catch {
    // no audio support (e.g. tests): stay silent
  }
}

/** Fired by the alert watcher when a new alert arrives, so open alert lists can refresh at once. */
export const NEW_ALERT_EVENT = 'farm:new-alert'
