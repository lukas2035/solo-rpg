import type { SlotId, SlotProps } from '@solo-rpg/module-sdk/client'
import { useId, useLayoutEffect, useState } from 'react'
import { useModuleHostInternal, type SlotStore } from './context'

type ModuleSlotProps<S extends SlotId> = { name: S } & SlotProps[S]

/**
 * Místo v UI jádra pro komponenty modulů (docs/ARCHITECTURE_MODULES.md §8.3). Bez zapnutého modulu, který do slotu
 * přispívá, nevykreslí nic. Jinak pro každý takový modul (v pořadí registrace) prázdný obal `display: contents`,
 * do kterého host vykreslí komponentu modulu portálem.
 */
export default function ModuleSlot<S extends SlotId>({ name, ...props }: ModuleSlotProps<S>) {
  const host = useModuleHostInternal()
  const contributors = host?.enabled.filter(module => module.slots?.[name]) ?? []
  if (!host || contributors.length === 0) return null
  return (
    <>
      {contributors.map(module => (
        <SlotPlaceholder key={module.manifest.id} store={host.slots} name={name} moduleId={module.manifest.id} props={props as Record<string, unknown>} />
      ))}
    </>
  )
}

function SlotPlaceholder({ store, name, moduleId, props }: { store: SlotStore; name: SlotId; moduleId: string; props: Record<string, unknown> }) {
  const key = useId()
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  // Registr změnu props pozná sám (mělké porovnání), proto bez závislostí
  useLayoutEffect(() => {
    if (element) store.set({ key, name, moduleId, props, element })
  })
  useLayoutEffect(() => () => store.delete(key), [store, key])
  return <div ref={setElement} data-module-slot={name} className="contents" />
}
