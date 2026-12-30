import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { loadProject } from './storage'
import './styles.css'

// A saved project loads before the first render, so the sample never flashes up in its place.
void loadProject().then((saved) => createRoot(document.getElementById('root')!).render(<React.StrictMode><App saved={saved} /></React.StrictMode>))
