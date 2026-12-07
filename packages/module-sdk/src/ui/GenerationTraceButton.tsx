import { useCampaignActions } from '../client.js'

export interface GenerationTraceButtonProps {
  /** Id běhu generování (`GenerationResult.runId`) */
  runId: string
}

/** Tlačítko 🔍 otevírající stopu běhu generování – stejné ve všech dialozích generátorů */
export function GenerationTraceButton({ runId }: GenerationTraceButtonProps) {
  const { showGenerationRun } = useCampaignActions()
  return (
    <button
      type="button"
      onClick={() => showGenerationRun(runId)}
      title="Zobrazit stopu běhu (co odešlo AI a co přišlo zpět)"
      aria-label="Zobrazit stopu běhu"
      className="shrink-0 w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm hover:bg-black/80 hover:border-[var(--accent)] transition-all"
    >
      🔍
    </button>
  )
}
