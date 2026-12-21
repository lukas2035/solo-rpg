// ==UserScript==
// @name         Solo RPG – most do D&D Beyond
// @namespace    solo-rpg
// @version      1.0
// @description  Sheet D&D Beyond otevřený z aplikace Solo RPG posílá aplikaci HP a AC a na její pokyn ubere nebo přidá HP.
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

  function readState() {
    const box = document.querySelector('.ct-quick-info__health')
    const ac = number(document.querySelector('.ddbc-armor-class-box__value')?.textContent.trim())
    const name = document.querySelector('.ddbc-character-tidbits__heading h1, [class*="characterName"]')?.textContent.trim()
      || document.title.replace(/'s Character Sheet.*$/, '')
    if (!box) return { name, ac, hp: null }
    return {
      name,
      ac,
      hp: { current: hpItem(box, 'Current'), max: hpItem(box, 'Max'), temp: hpItem(box, 'Temp') ?? 0 },
    }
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
})()
