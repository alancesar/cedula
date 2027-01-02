import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router'
import { InklessNote } from '@/components/cedula/Cedula'
import { Notice } from '@/components/Notice'
import { PageTitle } from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { loginAddress, type LoginNeed } from '@/lib/login'

const texts: Record<LoginNeed, string> = {
  start: 'Cada pessoa vê só os próprios dados. Entre com a sua conta do Pocket ID.',
  ended:
    'Sua sessão terminou. Entre de novo para continuar de onde parou. A última alteração pode não ter sido salva.',
  'signed-out':
    'Você saiu da Cédula. A sessão do Pocket ID continua aberta neste navegador: em um computador de outras pessoas, encerre-a também.',
}

const failures: Record<string, string> = {
  recusado:
    'O Pocket ID não autorizou a entrada. Confira com quem cuida dele se a sua conta tem acesso à Cédula.',
  expirou: 'A entrada demorou demais ou foi aberta também em outra aba. Tente de novo.',
  indisponivel: 'O Pocket ID não respondeu. Tente de novo em alguns minutos.',
}
const unknownFailure =
  'A Cédula não aceitou a resposta do Pocket ID. Tente de novo. Se continuar, o motivo está no registro do servidor.'

/** In place of any page, while the API asks for a login. */
export function LoginPage({ need }: { need: LoginNeed }) {
  const { pathname, search } = useLocation()
  const isEntrance = pathname === '/entrar'
  const failure = isEntrance ? new URLSearchParams(search).get('falha') : null
  // After signing out, the next person should not land on this one's search.
  const next = isEntrance || need === 'signed-out' ? '/' : pathname + search

  // What was read belongs to who was signed in.
  const queryClient = useQueryClient()
  useEffect(() => queryClient.clear(), [queryClient])

  // The address can have what this person was looking for. Only from here: a page that
  // is saving a change would hold it while it is open.
  const navigate = useNavigate()
  useEffect(() => {
    if (need === 'signed-out') void navigate('/', { replace: true })
  }, [need, navigate])

  return (
    <>
      <PageTitle>Entrar</PageTitle>
      {failure !== null && (
        <Notice role="alert" title="Não foi possível entrar">
          <p>{failures[failure] ?? unknownFailure}</p>
        </Notice>
      )}
      <InklessNote isBranded>
        <p className="text-[18px]/7">{texts[need]}</p>
        <Button asChild size="lg">
          <a href={loginAddress(next)}>Entrar com Pocket ID</a>
        </Button>
      </InklessNote>
    </>
  )
}
