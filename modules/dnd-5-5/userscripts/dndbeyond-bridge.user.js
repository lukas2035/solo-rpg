// ==UserScript==
// @name         Solo RPG – most do D&D Beyond
// @namespace    solo-rpg
// @version      1.1
// @description  Sheet D&D Beyond otevřený z aplikace Solo RPG posílá aplikaci HP, AC, útoky, kouzla a sloty a na její pokyn ubere nebo přidá HP.
// @match        https://www.dndbeyond.com/characters/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(function () {
  'use strict'

  // Adresy aplikace Solo RPG, se kterými smí sheet mluvit (vývojový server Vite)
  const APP_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173']
  const HEARTBEAT_MS = 5000

  const app = window.opener
  // Jen sheet otevřený z aplikace – ručně otevřený tab zůstává beze změny
  if (!app) return

  const characterId = (location.pathname.match(/\/characters\/(\d+)/) || [])[1]
  if (!characterId) return

  const send = message => {
    for (const origin of APP_ORIGINS) {
      try {
        app.postMessage({ source: 'solo-rpg-ddb', characterId, ...message }, origin)
      } catch {
        // aplikace mezitím zavřená
      }
    }
  }

  const number = text => {
    const match = (text || '').match(/(\d+)\s*$/)
    return match ? Number(match[1]) : null
  }

  /** Hodnota položky boxu HP podle popisku (Current / Max / Temp) */
  function hpItem(box, label) {
    const item = Array.from(box.querySelectorAll('[class*="item"]')).find(i => {
      const l = i.querySelector('label, [class*="label"]')
      return l && l.textContent.trim() === label
    })
    return item ? number(item.textContent.trim()) : null
  }

  /** Text prvku se slitými mezerami */
  const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim()

  /** Text prvku s mezerou mezi jednotlivými kousky („150“ „(600)“ → „150 (600)“, „wis“ „14“ → „wis 14“) */
  function spaced(el) {
    if (!el) return ''
    const parts = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const part = walker.currentNode.nodeValue.trim()
      if (part) parts.push(part)
    }
    return parts.join(' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
  }

  /** „+ 10“ → „+10“, „wis 14“ → „DC 14 WIS“, „--“ → „“ */
  function hitOrDc(el) {
    const value = spaced(el).replace(/^([+-])\s+/, '$1')
    if (/^-+$/.test(value)) return ''
    const dc = value.match(/^(str|dex|con|int|wis|cha)\s*(\d+)$/i)
    return dc ? `DC ${dc[2]} ${dc[1].toUpperCase()}` : value
  }

  // Obsah záložek hlavního boxu (Actions, Spells…) je v DOM jen u otevřené záložky – co jsme jednou přečetli,
  // držíme, dokud se záložka znovu neukáže. null = ještě nepřečteno.
  const details = { attacks: null, spells: null, slots: null, casting: null }

  function readActions() {
    const panel = document.querySelector('.ct-primary-box__tab--actions')
    if (!panel) return
    const seen = new Set()
    details.attacks = []
    for (const attack of panel.querySelectorAll('.ddbc-combat-attack')) {
      const name = text(attack.querySelector('.ddbc-combat-attack__label'))
      if (!name || seen.has(name)) continue
      seen.add(name)
      details.attacks.push({
        name,
        toHit: hitOrDc(attack.querySelector('[class*="combat-attack__tohit"], [class*="combat-attack__save"]')),
        damage: text(attack.querySelector('.ddbc-combat-attack__damage')),
        range: spaced(attack.querySelector('.ddbc-combat-attack__range')),
        notes: text(attack.querySelector('.ddbc-combat-attack__notes')),
      })
    }
  }

  function readSpells() {
    const panel = document.querySelector('.ct-primary-box__tab--spells')
    if (!panel) return
    const casting = text(panel.querySelector('.ct-spells__casting'))
      .match(/([+-]\d+)\s*Modifier\s*([+-]\d+)\s*Spell Attack\s*(\d+)\s*Save DC/)
    details.casting = casting ? { modifier: casting[1], attack: casting[2], dc: Number(casting[3]) } : null
    details.slots = []
    details.spells = []
    const seen = new Set()
    for (const group of panel.querySelectorAll('.ct-content-group')) {
      if (!group.querySelector('.ct-spells-level')) continue
      const heading = text(group.querySelector('.ct-content-group__header-content'))
      const level = /cantrip/i.test(heading) ? 0 : parseInt(heading, 10)
      if (Number.isNaN(level)) continue
      const slots = group.querySelectorAll('.ct-content-group__header .ct-slot-manager__slot')
      if (slots.length > 0) {
        const used = Array.from(slots).filter(s => s.getAttribute('aria-checked') === 'true').length
        details.slots.push({ level, total: slots.length, used })
      }
      // Vyšší úrovně opakují kouzla nižších (seslání vyšším slotem) – bereme každé kouzlo jen na jeho úrovni
      for (const spell of group.querySelectorAll('.ct-spells-spell')) {
        const name = text(spell.querySelector('.ct-spells-spell__label'))
        if (!name || seen.has(name)) continue
        seen.add(name)
        details.spells.push({
          name,
          level,
          activation: text(spell.querySelector('.ct-spells-spell__activation')),
          range: spaced(spell.querySelector('.ct-spells-spell__range')),
          hit: hitOrDc(spell.querySelector('.ct-spells-spell__attacking')),
          damage: text(spell.querySelector('.ct-spells-spell__damage')),
          notes: text(spell.querySelector('.ct-spells-spell__notes')),
        })
      }
    }
  }

  const tabButton = id => document.querySelector(`.ct-primary-box button[data-testid="${id}"]`)
  const activeTab = () => document.querySelector('.ct-primary-box button[data-testid][aria-checked="true"]')?.dataset.testid

  /** Přepne záložku hlavního boxu a počká, až se vykreslí (tab na pozadí má časovače zpomalené) */
  async function showTab(id, panelSelector) {
    const button = tabButton(id)
    if (!button) return false
    if (!document.querySelector(panelSelector)) button.click()
    for (let waited = 0; waited < 10000; waited += 100) {
      if (document.querySelector(panelSelector)) return true
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    return false
  }

  let scanning = false
  /** Projde záložky Spells a Actions (kouzla a útoky) a vrátí sheet na záložku, kde byl */
  async function scanTabs() {
    if (scanning) return
    scanning = true
    try {
      const before = activeTab()
      if (await showTab('SPELLS', '.ct-primary-box__tab--spells')) readSpells()
      else if (!tabButton('SPELLS')) {
        // postava bez kouzel
        details.spells = []
        details.slots = []
        details.casting = null
      }
      if (await showTab('ACTIONS', '.ct-primary-box__tab--actions')) readActions()
      if (before && before !== 'ACTIONS' && before !== activeTab()) tabButton(before)?.click()
    } finally {
      scanning = false
    }
    sendState(true)
  }

  function readState() {
    readActions()
    readSpells()
    const box = document.querySelector('.ct-quick-info__health')
    const ac = number(document.querySelector('.ddbc-armor-class-box__value')?.textContent.trim())
    const name = document.querySelector('.ddbc-character-tidbits__heading h1, [class*="characterName"]')?.textContent.trim()
      || document.title.replace(/'s Character Sheet.*$/, '')
    const hp = box ? { current: hpItem(box, 'Current'), max: hpItem(box, 'Max'), temp: hpItem(box, 'Temp') ?? 0 } : null
    return { name, ac, hp, ...details }
  }

  let lastSent = ''
  function sendState(force) {
    const state = readState()
    const key = JSON.stringify(state)
    if (!force && key === lastSent) return
    lastSent = key
    send({ type: 'state', state })
  }

  /** Zapíše číslo do políčka React (přímé `value =` by React nezaregistroval) */
  function setReactInput(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, String(value))
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }

  function adjustHp(mode, amount) {
    const box = document.querySelector('.ct-quick-info__health')
    if (!box) throw new Error('Na sheetu není box s HP (postava na 0 HP nebo jiné rozložení stránky)')
    const input = box.querySelector('input[aria-label="Hit Points Adjustment"]')
    const label = mode === 'heal' ? 'Heal' : 'Damage'
    const button = Array.from(box.querySelectorAll('button')).find(b => b.textContent.trim() === label)
    if (!input || !button) throw new Error(`Na sheetu chybí políčko nebo tlačítko ${label}`)
    setReactInput(input, amount)
    button.click()
  }

  window.addEventListener('message', event => {
    if (event.source !== app || !APP_ORIGINS.includes(event.origin)) return
    const data = event.data
    if (!data || data.source !== 'solo-rpg') return
    if (data.type === 'hp') {
      try {
        const amount = Math.floor(Number(data.amount))
        if (!(amount > 0)) throw new Error('Neplatné množství HP')
        adjustHp(data.mode, amount)
        send({ type: 'result', requestId: data.requestId, ok: true })
      } catch (error) {
        send({ type: 'result', requestId: data.requestId, ok: false, error: String(error && error.message || error) })
      }
      // stav pošle observer, až D&D Beyond sheet překreslí
    } else if (data.type === 'ping') {
      sendState(true)
    } else if (data.type === 'scan') {
      void scanTabs()
    }
  })

  let pending = null
  new MutationObserver(() => {
    if (pending) return
    pending = setTimeout(() => {
      pending = null
      sendState(false)
    }, 300)
  }).observe(document.body, { childList: true, subtree: true, characterData: true })

  // Ohlašování i bez změn: aplikace po svém obnovení pozná, které sheety jsou otevřené
  setInterval(() => sendState(true), HEARTBEAT_MS)
  sendState(true)

  // Po načtení sheetu jednou projít záložky, ať aplikace má útoky i kouzla
  ;(async () => {
    for (let waited = 0; waited < 60000 && !tabButton('ACTIONS'); waited += 250) {
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    if (tabButton('ACTIONS')) await scanTabs()
  })()
})()
