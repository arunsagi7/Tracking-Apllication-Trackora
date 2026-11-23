import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from '@/App'
import './index.css'

// StrictMode is left out: in development its double mount tears down the drei <Html> labels
// (the employee card on the activity tree). Production builds behave the same either way.
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
)
