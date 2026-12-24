import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { upgradePreferences } from './storageUpgrade'
import './style.css'
import './account.css'
import './refinements.css'

try { upgradePreferences() } catch { /* Storage may be restricted on this device. */ }

if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {
    // Online sign-in still works. Device authorization checks offline readiness.
  })
}

createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>)
