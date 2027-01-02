import type { RouteObject } from 'react-router'
import { AppLayout, type PageHandle } from '@/components/AppLayout'
import { AnalysisPage } from '@/pages/AnalysisPage'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { CategoriesPage } from '@/pages/CategoriesPage'
import { EnterPage } from '@/pages/EnterPage'
import { ErrorPage } from '@/pages/ErrorPage'
import { IdentityPage } from '@/pages/IdentityPage'
import { NotFoundPage } from '@/pages/NotFoundPage'
import { StatementPage } from '@/pages/StatementPage'
import { UploadPage } from '@/pages/UploadPage'
import { WelcomePage } from '@/pages/WelcomePage'

export const pages: RouteObject[] = [
  {
    index: true,
    element: <AnalysisPage />,
    handle: { uploadLink: 'with-statements' } satisfies PageHandle,
  },
  {
    path: 'analise',
    element: <AnalyticsPage />,
    handle: { uploadLink: 'with-statements' } satisfies PageHandle,
  },
  {
    path: 'extrato',
    element: <StatementPage />,
    handle: { uploadLink: 'always' } satisfies PageHandle,
  },
  {
    path: 'categorias',
    element: <CategoriesPage />,
    handle: { uploadLink: 'always' } satisfies PageHandle,
  },
  {
    path: 'enviar-fatura',
    element: <UploadPage />,
    handle: { uploadLink: 'never' } satisfies PageHandle,
  },
  {
    path: 'boas-vindas',
    element: <WelcomePage />,
    // The last step is the way to Upload.
    handle: { uploadLink: 'never' } satisfies PageHandle,
  },
  {
    path: 'identificacao',
    element: <IdentityPage />,
    handle: { uploadLink: 'always' } satisfies PageHandle,
  },
  {
    path: 'entrar',
    element: <EnterPage />,
    handle: { uploadLink: 'never' } satisfies PageHandle,
  },
  {
    path: '*',
    element: <NotFoundPage />,
    handle: { uploadLink: 'always' } satisfies PageHandle,
  },
]

// The error boundary sits inside the layout, so the header survives a broken page.
export const routes: RouteObject[] = [
  { element: <AppLayout />, children: [{ errorElement: <ErrorPage />, children: pages }] },
]
