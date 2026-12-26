import type { Project } from '../model/project'

export type SaveStatus = 'saved' | 'saving' | 'failed'

export interface Autosave {
  queue(project: Project): void
  flush(): Promise<void>
}

export function createAutosave(
  save: (project: Project) => Promise<void>,
  onStatus: (status: SaveStatus) => void,
  delayMs = 500,
): Autosave {
  let pending: Project | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | null = null

  /** Saves one project at a time until nothing newer is waiting. */
  async function drain(): Promise<void> {
    while (pending) {
      const project: Project = pending
      pending = null
      try {
        await save(project)
      } catch {
        // Keep the work so the next edit or flush tries again.
        pending ??= project
        onStatus('failed')
        return
      }
    }
    onStatus('saved')
  }

  function flush(): Promise<void> {
    clearTimeout(timer)
    if (running) return running
    if (!pending) return Promise.resolve()
    running = drain().finally(() => {
      running = null
    })
    return running
  }

  return {
    queue(project) {
      pending = project
      onStatus('saving')
      clearTimeout(timer)
      timer = setTimeout(() => void flush(), delayMs)
    },
    flush,
  }
}
