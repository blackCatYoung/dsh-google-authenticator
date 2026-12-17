/**
 * Manifest self-check: the package must declare everything the harness reads
 * before it will load the Host half and serve the client bundle.
 */

import { existsSync, readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const root = new URL('..', import.meta.url)
const problems = []

const at = (relative) => new URL(relative, root)

for (const [key, expected] of [['.', './index.js'], ['./client', './client/client.js']]) {
  const target = pkg.exports?.[key]
  if (typeof target !== 'string') problems.push(`exports["${key}"] is missing`)
  else if (target !== expected) problems.push(`exports["${key}"] is ${target}, expected ${expected}`)
  else if (!existsSync(at(target))) problems.push(`exports["${key}"] -> ${target} does not exist`)
}

if (pkg.type !== 'module') problems.push('type must be module')
if (pkg.icon !== './icon.svg') problems.push('icon must be ./icon.svg')
if (!existsSync(at('./icon.svg'))) problems.push('icon.svg does not exist')

const patch = pkg.dsh?.bundle?.patch
if (typeof patch !== 'string') problems.push('dsh.bundle.patch is missing')
else if (!patch.includes('cordis.patch.yml')) problems.push(`dsh.bundle.patch is ${patch}`)
else if (!existsSync(at(patch))) problems.push(`dsh.bundle.patch -> ${patch} does not exist`)

const client = pkg.dsh?.client
if (client === undefined) problems.push('dsh.client is missing (the panel would never load)')
else {
  if (client.platform !== 'web') problems.push('dsh.client.platform must be web')
  if (!Array.isArray(client.inject) || client.inject.length === 0) problems.push('dsh.client.inject must list packages')
  else {
    for (const required of ['@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-ui-sidebar']) {
      if (!client.inject.includes(required)) problems.push(`dsh.client.inject is missing ${required}`)
    }
  }
}

if (!Array.isArray(pkg.files) || !pkg.files.includes('client')) problems.push('files must include client')

for (const relative of ['./locale/en.json', './locale/zh.json']) {
  if (!existsSync(at(relative))) { problems.push(`${relative} does not exist`); continue }
  const dict = JSON.parse(readFileSync(at(relative), 'utf8'))
  for (const key of ['title', 'description', 'detail']) {
    if (typeof dict.meta?.[key] !== 'string') problems.push(`${relative} meta.${key} is missing`)
  }
  const detail = dict.meta?.detail
  if (typeof detail === 'string' && !existsSync(at(`./${detail}`))) problems.push(`${relative} meta.detail -> ${detail} does not exist`)
}

if (problems.length > 0) {
  process.stderr.write(`manifest: ${problems.length} problem(s)\n`)
  for (const problem of problems) process.stderr.write(`  - ${problem}\n`)
  process.exitCode = 1
} else {
  process.stdout.write(`manifest: ok (${pkg.name}@${pkg.version}, client + host + locale)\n`)
}
