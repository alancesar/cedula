import { FirstStatement } from '@/components/FirstStatement'

/** For who skipped the welcome and has no statement yet. */
export function EmptyAnalysis({ title }: { title: string }) {
  return (
    <FirstStatement
      isBranded
      heading={
        <>
          <p className="font-display text-[72px]/[76px] font-extrabold tracking-[-0.025em]">
            {title}
          </p>
          <p className="text-[18px]/7">
            Envie a fatura fechada do cartão para ver para onde foi o dinheiro.
          </p>
        </>
      }
    />
  )
}
