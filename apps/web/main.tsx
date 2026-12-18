import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

const services = ['ingestion', 'research', 'memory']
type Result = { name: string; text?: string; error?: string }

function App() {
  const [results, setResults] = useState<Result[]>([])
  const [busy, setBusy] = useState(false)

  async function hello() {
    setBusy(true)
    try {
      const response = await fetch('/api/hello')
      if (!response.ok) throw new Error()
      setResults(await response.json())
    } catch {
      setResults(services.map(name => ({ name, error: 'request_failed' })))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-stone-100 p-5 text-stone-950">
      <section className="w-full max-w-xl rounded-3xl bg-white p-7 shadow-sm">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl font-bold tracking-tight">BuyBye</h1>
          <button onClick={hello} disabled={busy}
            className="cursor-pointer rounded-full bg-teal-800 px-5 py-3 font-medium text-white hover:bg-teal-900 disabled:opacity-60">
            Hello World
          </button>
        </header>
        <ul aria-live="polite">
          {services.map(name => {
            const result = results.find(row => row.name === name)
            return (
              <li key={name} className="flex flex-wrap justify-between gap-2 border-t border-stone-200 py-4">
                <strong>{name}-mcp</strong>
                <span className={result?.error ? 'text-red-700' : 'text-teal-800'}>
                  {busy ? 'Calling…' : result?.error ?? result?.text ?? '—'}
                </span>
              </li>
            )
          })}
        </ul>
      </section>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
