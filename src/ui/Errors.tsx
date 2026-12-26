import type { Studio, StudioState } from '../app/studio'

export function Errors({ studio, state }: { studio: Studio; state: StudioState }) {
  if (state.errors.length === 0) return null
  return (
    <div className="errors" role="alert">
      <ul>
        {state.errors.map((message, i) => (
          <li key={i}>{message}</li>
        ))}
      </ul>
      <button type="button" onClick={studio.dismissErrors}>
        Dismiss
      </button>
    </div>
  )
}
