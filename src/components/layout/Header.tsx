import type { ReactNode } from 'react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Menu, Moon, Sun } from 'lucide-react'
import { useThemeStore } from '@/store/themeStore'
import { useAuthStore, useCurrentUser } from '@/store/authStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { signOut } from '@/services/auth/sessionService'
import { useUiStore } from '@/store/uiStore'
import { useBasePath } from '@/hooks/useBasePath'
import { useScrolled } from '@/hooks/useScrolled'
import { Avatar } from '@/components/ui/Avatar'
import { Tooltip } from '@/components/ui/Tooltip'
import { cn } from '@/lib/utils'
import { GlobalSearch } from './GlobalSearch'
import { ScopeIndicator } from './ScopeIndicator'
import { NotificationBell } from '@/components/domain/NotificationBell'
import { errorMessage } from '@/lib/errors'

interface HeaderProps {
  title: string
  subtitle?: string
  actions?: ReactNode
}

export function Header({ title, subtitle, actions }: HeaderProps) {
  const theme = useThemeStore((s) => s.theme)
  const toggleTheme = useThemeStore((s) => s.toggleTheme)
  const setMobileNavOpen = useUiStore((s) => s.setMobileNavOpen)
  const addToast = useUiStore((s) => s.addToast)
  const user = useCurrentUser()
  const role = useAuthStore((s) => s.role)
  const setRole = useAuthStore((s) => s.setRole)
  const [profileOpen, setProfileOpen] = useState(false)
  const navigate = useNavigate()
  const basePath = useBasePath()
  const scrolled = useScrolled()

  async function handleSignOut() {
    setProfileOpen(false)
    if (!isSupabaseConfigured) {
      addToast({ title: 'This is a demo workspace', description: 'Sign out is not available in demo mode.', variant: 'default' })
      return
    }
    try {
      await signOut()
    } catch (err) {
      addToast({ title: 'Could not sign out', description: errorMessage(err), variant: 'danger' })
      return
    }
    navigate('/login', { replace: true })
  }

  function switchPortal() {
    const nextRole = role === 'associate' ? 'admin' : 'associate'
    setRole(nextRole)
    navigate(nextRole === 'admin' ? '/admin' : '/app')
  }

  return (
    <header
      className={cn(
        'sticky top-0 z-30 flex h-16 items-center gap-2 border-b px-3 backdrop-blur-md transition-colors duration-200 sm:gap-3 sm:px-6',
        scrolled ? 'border-border bg-surface/95 shadow-[0_1px_0_0_rgba(0,0,0,0.02)]' : 'border-transparent bg-surface/80',
      )}
    >
      <button
        onClick={() => setMobileNavOpen(true)}
        className="flex size-9 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-muted lg:hidden"
        aria-label="Menu"
      >
        <Menu className="size-5" />
      </button>

      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[17px] font-semibold tracking-tight text-fg sm:text-lg">{title}</h1>
        {subtitle && <p className="hidden truncate text-xs text-fg-muted sm:block">{subtitle}</p>}
      </div>

      <ScopeIndicator className="max-lg:hidden" />

      <GlobalSearch />

      {/* On a phone an action with an icon shows just the icon, so the page
          title stays readable. Its text is still read out by screen readers. */}
      <div className="contents max-sm:[&_button:has(svg)]:gap-0 max-sm:[&_button:has(svg)]:px-2.5 max-sm:[&_button:has(svg)]:text-[0px] max-[359px]:[&_button:not(:has(svg))]:px-2 max-[359px]:[&_button:not(:has(svg))]:text-xs">{actions}</div>

      {!isSupabaseConfigured && (
        <button
          onClick={switchPortal}
          className="hidden shrink-0 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-fg-muted hover:bg-surface-muted sm:block"
        >
          View as {role === 'associate' ? 'Admin' : 'Associate'}
        </button>
      )}

      {/* Phones change the theme from Settings; the bar has no room for it. */}
      <div className="hidden sm:contents">
      <Tooltip content={theme === 'dark' ? 'Switch to light' : 'Switch to dark'} side="bottom">
        <button
          onClick={(e) => {
            toggleTheme()
            e.currentTarget.blur()
          }}
          className="flex size-9 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-surface-muted hover:text-fg"
          aria-label={theme === 'dark' ? 'Switch to light' : 'Switch to dark'}
        >
          {theme === 'dark' ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
        </button>
      </Tooltip>
      </div>

      <NotificationBell />

      <div className="relative shrink-0">
        <button onClick={() => setProfileOpen((v) => !v)} className="flex items-center" aria-label="Account menu">
          <Avatar name={user.name} color={user.avatarColor} src={user.avatarUrl} size="sm" />
        </button>
        {profileOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setProfileOpen(false)} />
            <div className="absolute right-0 top-11 z-20 w-48 rounded-xl border border-border bg-surface p-1.5 shadow-lg animate-scale-in">
              <p className="truncate px-2.5 py-2 text-sm font-medium text-fg">{user.name}</p>
              {isSupabaseConfigured && user.email && <p className="truncate px-2.5 pb-1.5 text-xs text-fg-subtle">{user.email}</p>}
              {!isSupabaseConfigured && (
                <button
                  onClick={() => {
                    switchPortal()
                    setProfileOpen(false)
                  }}
                  className="block w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted hover:bg-surface-muted sm:hidden"
                >
                  View as {role === 'associate' ? 'Admin' : 'Associate'}
                </button>
              )}
              <button
                onClick={() => {
                  navigate(`${basePath}/settings`)
                  setProfileOpen(false)
                }}
                className="block w-full rounded-lg px-2.5 py-2 text-left text-sm text-fg-muted hover:bg-surface-muted"
              >
                Settings
              </button>
              <button
                onClick={handleSignOut}
                className="block w-full rounded-lg px-2.5 py-2 text-left text-sm text-danger hover:bg-danger-tint"
              >
                Sign out
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  )
}
