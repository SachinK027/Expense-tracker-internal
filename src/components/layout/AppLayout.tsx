import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Menu, Moon, Sun } from 'lucide-react'
import { Sidebar } from './Sidebar'
import { useTheme } from '@/contexts/ThemeContext'
import { useAuth } from '@/contexts/AuthContext'
import { PushPrompt } from '@/components/PushPrompt'
import { resumePush } from '@/lib/push'

export function AppLayout() {
  const [open, setOpen] = useState(false)
  const { resolved, setTheme } = useTheme()
  const { user } = useAuth()
  const { pathname } = useLocation()
  const userId = user?.id

  useEffect(() => {
    if (userId) resumePush().catch((err) => console.error('push', err))
  }, [userId])

  return (
    <div className="flex min-h-screen bg-surface-muted dark:bg-surface-dark">
      <Sidebar open={open} onClose={() => setOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-surface-dark/80 backdrop-blur px-4 lg:px-6">
          <button type="button" className="btn-ghost !p-2 lg:hidden" onClick={() => setOpen(true)}>
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex-1" />
          <button
            type="button"
            className="btn-ghost !p-2"
            onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}
            title="Toggle theme"
          >
            {resolved === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </button>
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          {pathname !== '/notifications' && <PushPrompt banner />}
          <Outlet />
        </main>
      </div>
    </div>
  )
}
