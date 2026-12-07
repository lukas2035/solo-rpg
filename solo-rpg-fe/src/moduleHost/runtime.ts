import type { CampaignEventName, CampaignEvents, EmptySubmitAction, ModuleForm, NarratorGuard, NarratorRequest } from '@solo-rpg/module-sdk/client'
import { useState } from 'react'

/** Sběrnice událostí editoru a hlídače generování (docs/ARCHITECTURE_MODULES.md §8.4) – instanci drží `StoryEditor` */
export class ModuleRuntime {
  private readonly listeners = new Map<CampaignEventName, Set<(payload: never) => void>>()
  private readonly guards = new Set<NarratorGuard>()
  private readonly emptySubmitActions = new Map<string, Set<EmptySubmitAction>>()

  emit<E extends CampaignEventName>(name: E, payload: CampaignEvents[E]): void {
    for (const listener of [...(this.listeners.get(name) ?? [])]) {
      try {
        (listener as (payload: CampaignEvents[E]) => void)(payload)
      } catch (error) {
        console.error(`[moduly] odběr události ${name} selhal`, error)
      }
    }
  }

  subscribe<E extends CampaignEventName>(name: E, handler: (payload: CampaignEvents[E]) => void): () => void {
    const set = this.listeners.get(name) ?? new Set()
    this.listeners.set(name, set)
    const listener = handler as (payload: never) => void
    set.add(listener)
    return () => { set.delete(listener) }
  }

  addGuard(guard: NarratorGuard): () => void {
    this.guards.add(guard)
    return () => { this.guards.delete(guard) }
  }

  addEmptySubmitAction(moduleId: string, action: EmptySubmitAction): () => void {
    const set = this.emptySubmitActions.get(moduleId) ?? new Set()
    this.emptySubmitActions.set(moduleId, set)
    set.add(action)
    return () => { set.delete(action) }
  }

  /** Akce prázdného Enteru prvního modulu z `moduleIds` (zapnuté moduly v pořadí registrace), který ji má; jinak null */
  emptySubmitAction(moduleIds: readonly string[]): EmptySubmitAction | null {
    for (const id of moduleIds) {
      const first = this.emptySubmitActions.get(id)?.values().next()
      if (first && !first.done) return first.value
    }
    return null
  }

  /** true = generovat; hlídač, který vyhodí chybu, generování zastaví a chyba se ohlásí přes `onError` */
  async runGuards(request: NarratorRequest, onError: (message: string) => void): Promise<boolean> {
    for (const guard of [...this.guards]) {
      try {
        if ((await guard(request)) === false) return false
      } catch (error) {
        onError(`Modul zastavil generování chybou: ${error instanceof Error ? error.message : String(error)}`)
        return false
      }
    }
    return true
  }
}

export function useModuleRuntime(): ModuleRuntime {
  const [runtime] = useState(() => new ModuleRuntime())
  return runtime
}

export interface ModuleFormHost {
  /** Předá se slotu formuláře (`form` v props) */
  form: ModuleForm
  /** Zavolá uložení všech sekcí modulů; vrací hlášky chyb (prázdné = vše uloženo) */
  submit(entityId: string): Promise<string[]>
}

/** Formulář jádra se sloty modulů (`scene.form`, `scene.aiSettings`, `entity.form`) – jádro po uložení entity zavolá `submit` */
export function useModuleFormHost(): ModuleFormHost {
  const [host] = useState<ModuleFormHost>(() => {
    const handlers = new Set<(entityId: string) => Promise<void>>()
    return {
      form: {
        onSubmit(fn) {
          handlers.add(fn)
          return () => { handlers.delete(fn) }
        },
      },
      async submit(entityId) {
        const results = await Promise.allSettled([...handlers].map(fn => fn(entityId)))
        return results.flatMap(r => (r.status === 'rejected' ? [r.reason instanceof Error ? r.reason.message : String(r.reason)] : []))
      },
    }
  })
  return host
}
