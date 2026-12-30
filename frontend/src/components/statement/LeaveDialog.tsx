import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

/** While edits are being saved. The page leaves by itself when they end well. */
export function LeaveDialog({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  return (
    <Dialog open onOpenChange={onStay}>
      <DialogContent showCloseButton={false} className="gap-5 p-6 ring-foreground sm:max-w-120">
        <div className="flex flex-col gap-2">
          <DialogTitle className="text-xl/7 font-bold">Salvando antes de sair…</DialogTitle>
          <DialogDescription>
            Ainda há mudanças sem resposta. Se você sair sem esperar, a que já foi enviada pode ser
            salva ou não, e as outras não serão enviadas.
          </DialogDescription>
        </div>
        <div className="flex justify-end gap-2.5">
          {/* First, so that it has the focus and Enter loses nothing. */}
          <Button variant="outline" className="border-foreground bg-card" onClick={onStay}>
            Ficar nesta fatura
          </Button>
          <Button onClick={onLeave}>Sair sem esperar</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
