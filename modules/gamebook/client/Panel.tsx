import { useMemo } from 'react'
import { useCampaign, type SlotProps } from '@solo-rpg/module-sdk/client'
import { proseDocToMarkdown } from '@solo-rpg/shared'
import type { Decision, Draft } from '../shared/index.js'
import { Choices } from './Choices.js'
import { useGamebook } from './gamebookContext.js'
import { boxClass, buttonClass, primaryButtonClass, rollText } from './labels.js'
import { StartForm } from './StartForm.js'
import { TurnActions } from './TurnActions.js'

/** Slot `scene.proseEnd`: hra hned pod textem scény */
export function GamebookPanel({ sceneId }: SlotProps['scene.proseEnd']) {
  const { currentScene, currentProse } = useCampaign()
  const game = useGamebook()
  const { view, activity, error } = game
  const written = useMemo(() => (currentProse ? proseDocToMarkdown(currentProse, () => null).trim() !== '' : null), [currentProse])
  if (game.sceneId !== sceneId || currentScene?.id !== sceneId) return null
  if (!view) {
    return error ? (
      <div className={boxClass}>
        <ErrorLine text={error} />
        <button type="button" onClick={game.refresh} className={`${buttonClass} self-start`}>Zkusit znovu</button>
      </div>
    ) : null
  }

  const { turns, pending, draft } = view.state
  const writing = activity === 'write' || view.running
  const last = turns.at(-1)

  if (draft && !activity) return <DraftNotice draft={draft} error={error} />
  if (pending) return <PendingChoice decision={pending} writing={writing} error={error} />
  if (!last) {
    if (written ?? view.hasText) {
      return (
        <div className={boxClass}>
          {error && <ErrorLine text={error} />}
          {writing ? (
            <Writing />
          ) : (
            <button type="button" onClick={game.suggestChoices} disabled={!!activity} title="Gamebook: AI navrhne, jak od konce textu pokračovat" className={`${buttonClass} self-start`}>
              🎲 Navrhnout varianty
            </button>
          )}
        </div>
      )
    }
    return (
      <div className="flex flex-col gap-2">
        {error && <div className={boxClass}><ErrorLine text={error} /></div>}
        <StartForm key={sceneId} scene={currentScene} />
      </div>
    )
  }

  return (
    <div className={boxClass}>
      {last.decision && <DecisionLine decision={last.decision} />}
      {error && <ErrorLine text={error} />}
      {last.ending && (
        <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-lg border border-[var(--accent)] bg-[var(--accent)]/15">
          <p className="flex-1 min-w-48">
            <span className="font-semibold">Scéna dospěla ke konci.</span> {last.ending}
          </p>
          <button type="button" onClick={game.endScene} disabled={!!activity} title="AI napíše shrnutí scény, na které další scéna naváže" className={primaryButtonClass}>
            🏁 Ukončit scénu
          </button>
        </div>
      )}
      {last.choices.length === 0 && <p className="opacity-70">AI tentokrát žádné varianty nenabídla – nech je navrhnout, nebo napiš vlastní.</p>}
      <Choices key={last.id} choices={last.choices} disabled={!!activity || view.running} />
      {view.textOmitted && <p className="text-xs text-yellow-200">AI už nevidí začátek scény – zvaž její ukončení.</p>}
      {writing ? <Writing /> : <TurnActions turn={last} disabled={!!activity} />}
    </div>
  )
}

const ErrorLine = ({ text }: { text: string }) => <p role="alert" className="text-red-300">{text}</p>
const Writing = () => <p role="status" className="animate-pulse">📖 AI píše…</p>

/** Volba s výsledkem hodu */
function DecisionLine({ decision }: { decision: Decision }) {
  const roll = rollText(decision)
  return (
    <p>
      <span className="opacity-60">Zvoleno:</span> {decision.text}
      {roll && <span className={`block font-semibold ${decision.success ? 'text-emerald-300' : 'text-red-300'}`}>{roll}</span>}
    </p>
  )
}

/** Volba padla, čeká se na text */
function PendingChoice({ decision, writing, error }: { decision: Decision; writing: boolean; error: string | null }) {
  const { activity, retry, cancelPending } = useGamebook()
  return (
    <div className={boxClass}>
      <DecisionLine decision={decision} />
      {error && <ErrorLine text={error} />}
      {writing ? (
        <Writing />
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={retry} disabled={!!activity} title="AI napíše pokračování; volba i hod zůstávají" className={primaryButtonClass}>Zkusit znovu</button>
          <button type="button" onClick={cancelPending} disabled={!!activity} className={buttonClass}>Zpět k variantám</button>
        </div>
      )}
    </div>
  )
}

/** Text vygenerovaný, když byla otevřená jiná scéna (nebo se ho nepodařilo vložit) */
function DraftNotice({ draft, error }: { draft: Draft; error: string | null }) {
  const { insertDraft, discardDraft } = useGamebook()
  return (
    <div className={boxClass}>
      <p className="font-semibold">Vygenerovaný text ještě není ve scéně.</p>
      {draft.decision && <DecisionLine decision={draft.decision} />}
      {error && <ErrorLine text={error} />}
      <p className="max-h-60 overflow-y-auto whitespace-pre-wrap opacity-80">{draft.text}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={insertDraft} className={primaryButtonClass}>Vložit</button>
        <button type="button" onClick={() => { if (window.confirm('Zahodit vygenerovaný text?')) discardDraft() }} className={buttonClass}>Zahodit</button>
      </div>
    </div>
  )
}
