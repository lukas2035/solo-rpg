#!/usr/bin/env node
// Hlídá hranice mezi jádrem a moduly (docs/ARCHITECTURE_MODULES.md §3.4, §8.7):
// - pravidla importů 1–4 z §3.4 (pravidlo 5 – modulové typy v packages/shared – strojově ověřit nejde),
// - shodu jmen slotů (`SlotId` v SDK ↔ katalog v §8.3) a hooků (`NarratorHooks` v SDK ↔ §6.3).
// Importy se hledají regexem – stačí na `import … from '…'`, `export … from '…'`, `import('…')` a `require('…')`.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.vite'])
const DOC = 'docs/ARCHITECTURE_MODULES.md'
const SDK_CLIENT = 'packages/module-sdk/src/client.tsx'
const SDK_SERVER = 'packages/module-sdk/src/server.ts'

const errors = []
const fail = (where, message) => errors.push(`${where}  ${message}`)

const posix = (p) => p.split(path.sep).join('/')
const rel = (abs) => posix(path.relative(ROOT, abs))
const read = (relPath) => readFileSync(path.join(ROOT, relPath), 'utf8')

function walk(relDir) {
  const abs = path.join(ROOT, relDir)
  if (!existsSync(abs)) return []
  const out = []
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...walk(`${relDir}/${entry.name}`))
    } else if (CODE_EXT.test(entry.name)) {
      out.push(`${relDir}/${entry.name}`)
    }
  }
  return out
}

const IMPORT_PATTERNS = [
  /^\s*(?:import|export)\b[^'"]*?\bfrom\s*(['"])([^'"]+)\1/gm,
  /^\s*import\s*(['"])([^'"]+)\1/gm,
  /\bimport\s*\(\s*(['"])([^'"]+)\1/g,
  /\brequire\s*\(\s*(['"])([^'"]+)\1/g,
]

function importsOf(relPath) {
  const text = read(relPath)
  const found = new Map()
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const specifier = match[2]
      const at = match.index + match[0].lastIndexOf(specifier)
      const line = text.slice(0, at).split('\n').length
      found.set(at, { specifier, line })
    }
  }
  return [...found.values()]
}

const packageName = (specifier) =>
  specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]

const isBuiltin = (specifier) => specifier.startsWith('node:') || builtinModules.includes(packageName(specifier))

/** Relativní import → cesta od kořene repa (posix), jinak null */
const resolveRelative = (fromFile, specifier) =>
  specifier.startsWith('.') ? rel(path.resolve(path.join(ROOT, path.dirname(fromFile)), specifier)) : null

const stripExt = (p) => p.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/, '').replace(/\/index$/, '')

// ---------------------------------------------------------------------------------------------------------------
// Jádro (§3.4 pravidlo 4)

const AGGREGATES = { manifests: 'modules/manifests', server: 'modules/server', client: 'modules/client' }
const CORE = [
  { dir: 'solo-rpg-be', allowed: ['manifests', 'server'] },
  { dir: 'solo-rpg-fe', allowed: ['manifests', 'client'] },
  { dir: 'packages', allowed: [] },
]

for (const { dir, allowed } of CORE) {
  for (const file of walk(dir)) {
    for (const { specifier, line } of importsOf(file)) {
      const where = `${file}:${line}`
      const target = resolveRelative(file, specifier)
      let aggregate = null
      if (specifier === '@solo-rpg/modules' || specifier.startsWith('@solo-rpg/modules/')) {
        aggregate = specifier.slice('@solo-rpg/modules/'.length) || '(kořen)'
      } else if (target && (target === 'modules' || target.startsWith('modules/'))) {
        aggregate = Object.keys(AGGREGATES).find((key) => AGGREGATES[key] === stripExt(target)) ?? target
      } else {
        continue
      }
      if (!allowed.includes(aggregate)) {
        const hint = allowed.length
          ? `jádro smí z modules/ jen ${allowed.map((a) => `@solo-rpg/modules/${a}`).join(' a ')}`
          : 'packages/* nesmí importovat nic z modules/'
        fail(where, `import '${specifier}' – ${hint} (§3.4.4)`)
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Moduly (§3.4 pravidla 1–3)

const modulesPkg = JSON.parse(read('modules/package.json'))
const modulePackages = new Set([
  ...Object.keys(modulesPkg.dependencies ?? {}),
  ...Object.keys(modulesPkg.devDependencies ?? {}),
])
const SDK_ENTRIES = ['@solo-rpg/module-sdk', '@solo-rpg/module-sdk/server', '@solo-rpg/module-sdk/client', '@solo-rpg/module-sdk/ui']
const ISOMORPHIC_FORBIDDEN_PACKAGES = new Set(['react', 'react-dom', 'fastify'])

const moduleIds = existsSync(path.join(ROOT, 'modules'))
  ? readdirSync(path.join(ROOT, 'modules'), { withFileTypes: true })
      .filter((e) => e.isDirectory() && !SKIP_DIRS.has(e.name))
      .map((e) => e.name)
  : []

function requiresOf(id) {
  const manifest = `modules/${id}/manifest.ts`
  if (!existsSync(path.join(ROOT, manifest))) return []
  const list = read(manifest).match(/requires\s*:\s*\[([^\]]*)\]/)
  return list ? [...list[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]) : []
}

/** Část modulu podle cesty uvnitř `modules/<id>/` */
function partOf(insidePath) {
  if (stripExt(insidePath) === 'manifest') return 'manifest'
  const top = insidePath.split('/')[0]
  return ['shared', 'server', 'client', 'test', 'scripts'].includes(top) ? top : 'other'
}
const isIsomorphic = (part) => part === 'shared' || part === 'manifest'

// Agregační soubory: smí jen SDK a odpovídající vstupní bod modulů
const AGGREGATE_TARGET = { manifests: 'manifest', server: 'server', client: 'client' }
for (const [name, part] of Object.entries(AGGREGATE_TARGET)) {
  const file = `modules/${name}.ts`
  if (!existsSync(path.join(ROOT, file))) {
    fail(file, 'chybí agregační soubor (§3.2)')
    continue
  }
  for (const { specifier, line } of importsOf(file)) {
    if (SDK_ENTRIES.includes(specifier)) continue
    const target = resolveRelative(file, specifier)
    const ok = target && new RegExp(`^modules/[^/]+/${part}$`).test(stripExt(target))
    if (!ok) fail(`${file}:${line}`, `import '${specifier}' – ${file} smí importovat jen ./<id>/${part} a SDK (§3.2)`)
  }
}

for (const id of moduleIds) {
  const requires = requiresOf(id)
  for (const file of walk(`modules/${id}`)) {
    const part = partOf(file.slice(`modules/${id}/`.length))
    for (const { specifier, line } of importsOf(file)) {
      const where = `${file}:${line}`
      const target = resolveRelative(file, specifier)

      if (target) {
        if (target.startsWith(`modules/${id}/`)) {
          const targetPart = partOf(target.slice(`modules/${id}/`.length))
          if (isIsomorphic(part) && ['server', 'client', 'test', 'scripts'].includes(targetPart)) {
            fail(where, `import '${specifier}' – ${part} musí být izomorfní, nesmí importovat ${targetPart}/ (§3.4.2)`)
          } else if (part === 'scripts' && ['server', 'client', 'test'].includes(targetPart)) {
            fail(where, `import '${specifier}' – scripts/ nesmí importovat ${targetPart}/ (§3.4.7)`)
          } else if (targetPart === 'scripts' && part !== 'scripts') {
            fail(where, `import '${specifier}' – scripts/ nikdo jiný importovat nesmí (§3.4.7)`)
          } else if (
            (part === 'server' && targetPart === 'client') ||
            (part === 'client' && targetPart === 'server')
          ) {
            fail(where, `import '${specifier}' – ${part}/ nesmí importovat ${targetPart}/ (§3.4.2)`)
          }
          continue
        }
        const other = target.match(/^modules\/([^/]+)\/shared(\/|$)/)
        if (other && moduleIds.includes(other[1])) {
          if (!requires.includes(other[1])) {
            fail(where, `import '${specifier}' – shared/ modulu „${other[1]}“ jen s requires: ['${other[1]}'] v manifestu (§3.4.3)`)
          }
          continue
        }
        if (part === 'test' && target.startsWith('solo-rpg-be/src/')) continue
        fail(where, `import '${specifier}' – modul smí relativně importovat jen ze své složky (§3.4.1, §3.4.3)`)
        continue
      }

      if (isBuiltin(specifier)) {
        if (part !== 'server' && part !== 'test' && part !== 'scripts') {
          fail(where, `import '${specifier}' – Node API jen v server/, test/ a scripts/ (§3.4.2, §3.4.7)`)
        }
        continue
      }
      if (specifier === '@solo-rpg/shared') continue
      if (SDK_ENTRIES.includes(specifier)) {
        if (isIsomorphic(part) && specifier !== '@solo-rpg/module-sdk') {
          fail(where, `import '${specifier}' – ${part} smí z SDK jen izomorfní '@solo-rpg/module-sdk' (§3.4.2)`)
        } else if (part === 'server' && specifier !== '@solo-rpg/module-sdk' && specifier !== '@solo-rpg/module-sdk/server') {
          fail(where, `import '${specifier}' – server/ nesmí klientskou část SDK (§3.4.2)`)
        } else if (part === 'client' && specifier === '@solo-rpg/module-sdk/server') {
          fail(where, `import '${specifier}' – client/ nesmí serverovou část SDK (§3.4.2)`)
        }
        continue
      }
      const pkg = packageName(specifier)
      if (pkg.startsWith('@solo-rpg/') || !modulePackages.has(pkg)) {
        fail(where, `import '${specifier}' – modul smí jen @solo-rpg/shared, SDK a balíčky z modules/package.json (§3.4.1)`)
        continue
      }
      if (isIsomorphic(part) && ISOMORPHIC_FORBIDDEN_PACKAGES.has(pkg)) {
        fail(where, `import '${specifier}' – ${part} musí být izomorfní, nesmí '${pkg}' (§3.4.2)`)
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Katalog slotů a hooků (§8.7)

const doc = read(DOC)
function docSection(number) {
  const start = doc.indexOf(`\n### ${number} `)
  if (start < 0) {
    fail(DOC, `chybí sekce ${number}`)
    return ''
  }
  const end = doc.indexOf('\n### ', start + 1)
  return doc.slice(start, end < 0 ? undefined : end)
}
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

function compare(label, codeFile, codeNames, docNames, docOnlyAllowed = new Set()) {
  for (const name of codeNames) {
    if (docOnlyAllowed.has(name)) {
      fail(codeFile, `${label} '${name}' je v SDK, ale v ${DOC} je označený „zatím nevloženo“ – poznámku odstraň`)
    } else if (!docNames.has(name)) {
      fail(codeFile, `${label} '${name}' chybí v katalogu ${DOC}`)
    }
  }
  for (const name of docNames) {
    if (!codeNames.has(name)) fail(DOC, `${label} '${name}' je v katalogu, ale chybí v ${codeFile}`)
  }
}

{
  const table = docSection('8.3')
  const docSlots = new Set()
  const notInserted = new Set()
  for (const row of table.matchAll(/^\|\s*`([^`]+)`([^|]*)\|/gm)) {
    if (/zatím nevloženo/.test(row[2])) notInserted.add(row[1])
    else docSlots.add(row[1])
  }
  const sdk = stripComments(read(SDK_CLIENT))
  const declaration = sdk.match(/export type SlotId\s*=((?:\s*\|?\s*'[^']+')+)/)
  const sdkSlots = new Set(declaration ? [...declaration[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [])
  if (!declaration) fail(SDK_CLIENT, 'chybí `export type SlotId`')
  compare('slot', SDK_CLIENT, sdkSlots, docSlots, notInserted)
}

{
  const hookNames = (code) => {
    const body = code.match(/export interface NarratorHooks\s*\{([\s\S]*?)\n\}/)
    return body ? new Set([...stripComments(body[1]).matchAll(/^\s*(\w+)\??\s*\(/gm)].map((m) => m[1])) : null
  }
  const docHooks = hookNames(docSection('6.3'))
  const sdkHooks = hookNames(read(SDK_SERVER))
  if (!docHooks) fail(DOC, 'v §6.3 chybí `export interface NarratorHooks`')
  if (!sdkHooks) fail(SDK_SERVER, 'chybí `export interface NarratorHooks`')
  if (docHooks && sdkHooks) compare('hook', SDK_SERVER, sdkHooks, docHooks)
}

if (errors.length) {
  console.error(`Hranice modulů porušeny (${errors.length}):`)
  for (const error of errors) console.error(`  ${error}`)
  console.error(`Pravidla: ${DOC} §3.4 a §8.7`)
  process.exit(1)
}
console.log(`Hranice modulů v pořádku (moduly: ${moduleIds.length ? moduleIds.join(', ') : 'žádné'}).`)
