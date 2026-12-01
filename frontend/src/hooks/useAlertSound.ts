import { useEffect } from 'react'
import { alertApi } from '../api/endpoints'
import { NEW_ALERT_EVENT, playDetectionSound } from '../lib/sound'

const POLL_MS = 2000

/**
 * Plays the detection sound whenever a new alert is raised in this workspace, on every page.
 * Alerts that already exist when the page opens stay silent. Unlike useInterval this keeps
 * polling in a background tab, since that is when a sound is most useful.
 */
export function useAlertSound(workspaceId: number) {
  useEffect(() => {
    let newestSeen: number | null = null // highest alert id already known
    let stopped = false
    let busy = false

    async function check() {
      if (busy) return
      busy = true
      try {
        const open = await alertApi.list(workspaceId, 'open', 20)
        if (stopped) return
        const newest = open.reduce((max, a) => Math.max(max, a.id), 0)
        if (newestSeen !== null && newest > newestSeen) {
          playDetectionSound()
          window.dispatchEvent(new Event(NEW_ALERT_EVENT))
        }
        newestSeen = Math.max(newestSeen ?? 0, newest)
      } catch {
        // offline or logged out: try again on the next tick
      } finally {
        busy = false
      }
    }

    void check()
    const id = window.setInterval(check, POLL_MS)
    return () => {
      stopped = true
      window.clearInterval(id)
    }
  }, [workspaceId])
}
