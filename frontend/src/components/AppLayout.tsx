import { useEffect, useMemo, useRef, useState } from 'react'
import { Outlet, ScrollRestoration, useLocation, useMatches } from 'react-router'
import { AppHeader, LoginHeader } from '@/components/AppHeader'
import { LoginPage } from '@/components/LoginPage'
import { pageTitleId } from '@/components/PageTitle'
import type { LayoutContext } from '@/lib/has-statements'
import { useLoginNeed } from '@/lib/login'
import { showsUploadLink, type UploadLinkRule } from '@/lib/upload-link'

/** What each page tells the layout, in its route's `handle`. */
export type PageHandle = { uploadLink: UploadLinkRule }

export function AppLayout() {
  // Only the page knows, and only after the API answers it.
  const [hasStatements, reportStatements] = useState<boolean>()
  const context = useMemo<LayoutContext>(() => ({ reportStatements }), [])
  const matches = useMatches()
  const { uploadLink } = matches[matches.length - 1].handle as PageHandle
  const { pathname } = useLocation()
  const need = useLoginNeed()
  const mainRef = useRef<HTMLElement>(null)
  const focusedPath = useRef(pathname)

  // The link just used may leave the screen with the old page, and nothing else
  // tells a screen reader that the page changed. Filters in the URL do not count.
  useEffect(() => {
    if (focusedPath.current === pathname) return
    focusedPath.current = pathname
    mainRef.current?.focus({ preventScroll: true })
  }, [pathname])

  // What was in use went away without the person asking, or with the button of Sair.
  useEffect(() => {
    if (need === 'ended' || need === 'signed-out') mainRef.current?.focus()
  }, [need])

  return (
    <div className="mx-auto flex min-h-svh max-w-360 flex-col px-16 pb-16">
      <a
        href="#conteudo"
        className="sr-only rounded-sm bg-card text-sm font-semibold outline-2 outline-ring focus:not-sr-only focus:absolute focus:top-6 focus:left-16 focus:px-4 focus:py-2.5"
      >
        Pular para o conteúdo
      </a>
      {need === null ? (
        <AppHeader showUploadLink={showsUploadLink(uploadLink, hasStatements)} />
      ) : (
        <LoginHeader />
      )}
      <main
        ref={mainRef}
        id="conteudo"
        tabIndex={-1}
        aria-labelledby={pageTitleId}
        className="flex flex-col gap-6 pt-10 outline-none"
      >
        {need === null ? <Outlet context={context} /> : <LoginPage need={need} />}
      </main>
      <ScrollRestoration />
    </div>
  )
}
