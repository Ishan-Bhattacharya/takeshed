import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { canRun } from './app/support'
import { App } from './ui/App'
import { Notice } from './ui/Notice'
import './ui/theme.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {canRun() ? (
      <App />
    ) : (
      <Notice title="Tapeyard can't run in this browser">
        {window.isSecureContext
          ? 'It needs a recent version of Chrome, Edge or Firefox on a computer.'
          : 'Browsers only allow recording and storage on a secure address, which starts with https. With one, use a recent Chrome, Edge or Firefox.'}
      </Notice>
    )}
  </StrictMode>,
)
