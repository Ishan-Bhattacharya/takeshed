import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PROJECT_FILES } from '../app/projectFile'
import type { Studio, StudioState } from '../app/studio'
import type { Id } from '../model/project'
import type { ProjectSummary } from '../storage/projectStore'

interface Props {
  studio: Studio
  state: StudioState
  onClose(): void
}

export function ProjectsDialog({ studio, state, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [deletingId, setDeletingId] = useState<Id | null>(null)
  const [message, setMessage] = useState('')

  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // Otherwise the first button has the focus, and a stray Space would press it.
    dialog.focus()
    // Closing gives the focus back to the button that opened it.
    return () => dialog.close()
  }, [])

  useEffect(() => {
    studio.projects().then(setProjects, () => setMessage("Your browser couldn't list your projects."))
  }, [studio])

  const remove = async (id: Id) => {
    try {
      await studio.deleteProject(id)
      setProjects(await studio.projects())
    } catch {
      setMessage("Your browser couldn't delete the project. Try again.")
    }
    setDeletingId(null)
    ref.current?.focus()
  }

  // If something goes wrong, the message is on the page behind this window.
  const leave = (go: () => Promise<unknown>) => {
    onClose()
    void go()
  }

  return (
    <dialog
      ref={ref}
      className="window projects"
      aria-labelledby="projects-title"
      tabIndex={-1}
      // Escape
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <h2 id="projects-title">Projects</h2>
      <p>They are kept in this browser, on this computer. Save one as a file to share it or keep a copy.</p>
      {message && <p role="alert">{message}</p>}
      <ul>
        {projects?.map(({ id, name, savedAt, trackCount }) => {
          const title = name || 'Untitled'
          const isOpen = state.phase === 'ready' && id === state.project.id
          if (id === deletingId) {
            return (
              <li key={id} className="deleting">
                <span>Delete {title} and its recordings? This can't be undone.</span>
                <button type="button" autoFocus onClick={() => setDeletingId(null)}>
                  Keep it
                </button>
                <button type="button" className="danger" onClick={() => void remove(id)}>
                  Delete project
                </button>
              </li>
            )
          }
          return (
            <li key={id} aria-current={isOpen || undefined}>
              <span className="project">
                <strong>{title}</strong>
                <span>
                  {isOpen ? 'Open now' : dateText(savedAt)}, {trackCount === 1 ? '1 track' : `${trackCount} tracks`}
                </span>
              </span>
              {!isOpen && (
                <button type="button" aria-label={`Open ${title}`} onClick={() => leave(() => studio.openProject(id))}>
                  Open
                </button>
              )}
              <button type="button" aria-label={`Delete ${title}`} onClick={() => setDeletingId(id)}>
                Delete
              </button>
            </li>
          )
        })}
      </ul>
      <div className="window-buttons">
        <button type="button" className="toggle" onClick={() => leave(studio.newProject)}>
          New project
        </button>
        <button type="button" className="toggle" onClick={() => picker.current!.click()}>
          Open a file
        </button>
        {state.phase === 'ready' && (
          <button type="button" className="toggle" onClick={() => leave(studio.saveFile)}>
            Save as a file
          </button>
        )}
        <button type="button" className="toggle" onClick={onClose}>
          Close
        </button>
      </div>
      <input
        ref={picker}
        type="file"
        accept={PROJECT_FILES.join()}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) leave(() => studio.openFile(file))
        }}
      />
    </dialog>
  )
}

const dateText = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
