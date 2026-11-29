#!/usr/bin/env node
/**
 * Gate de regresiones UI/chat. Fallar acá = no ship.
 * - IntersectionObserver rootMargin debe tener unidades en los 4 lados
 * - jump-pill no debe vivir dentro del elemento con mask-image del timeline
 */
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const errors = []

function read(rel) {
  return readFileSync(resolve(root, rel), 'utf8')
}

const timeline = read('src/chat/Timeline.tsx')
const css = read('src/index.css')

// 1) rootMargin: cada token debe terminar en px o %
const marginMatches = [
  ...timeline.matchAll(/rootMargin\s*:\s*['"`]([^'"`]+)['"`]/g),
]
if (marginMatches.length === 0) {
  errors.push('Timeline.tsx: no se encontró rootMargin (¿se borró el observer?)')
}
for (const m of marginMatches) {
  const value = m[1].trim()
  const parts = value.split(/\s+/)
  if (parts.length !== 4) {
    errors.push(
      `rootMargin inválido "${value}": se esperan 4 valores (top right bottom left)`,
    )
    continue
  }
  for (const part of parts) {
    if (!/^-?\d+(\.\d+)?(px|%)$/.test(part)) {
      errors.push(
        `rootMargin token inválido "${part}" en "${value}" — IntersectionObserver exige px o %`,
      )
    }
  }
}

// 2) jump-pill fuera del <main className="timeline"> (evita mask fade)
const jumpIdx = timeline.indexOf('className="jump-pill"')
const mainClose = timeline.lastIndexOf('</main>')
if (jumpIdx === -1) {
  errors.push('Timeline.tsx: falta jump-pill')
} else if (mainClose !== -1 && jumpIdx < mainClose) {
  errors.push(
    'Timeline.tsx: jump-pill está dentro de <main class="timeline"> — el mask lo opaca',
  )
}

if (!css.includes('.timeline-wrap')) {
  errors.push('index.css: falta .timeline-wrap (contenedor del pill fuera del mask)')
}

if (errors.length) {
  console.error('verify-ui FAILED:\n' + errors.map((e) => `  - ${e}`).join('\n'))
  process.exit(1)
}

console.log('verify-ui OK (rootMargin + jump-pill placement)')
