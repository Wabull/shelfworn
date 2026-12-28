// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const configName = 'antumi-library.json'
const refused = reason => Object.assign(new Error(reason), { code: 'unavailable' })

export async function identifyFolder(path) {
  const record = await lstat(path, { bigint: true })
  if (!record.isDirectory() || record.isSymbolicLink()) throw refused('folder_replaced')
  if (record.ino <= 0n || record.dev <= 0n || record.birthtimeNs <= 0n) throw refused('folder_identity_unavailable')
  return createHash('sha256')
    .update(JSON.stringify([await realpath(path), String(record.dev), String(record.ino), String(record.birthtimeNs)]))
    .digest('hex')
}

export async function assertFolder(path, expected) {
  if (!/^[a-f0-9]{64}$/.test(expected ?? '') || await identifyFolder(path) !== expected) {
    throw refused('folder_replaced')
  }
}

export async function readSavedLibraryConfig(dir) {
  if (!dir) return { folderPath: null }
  try {
    const saved = JSON.parse(await readFile(join(dir, configName), 'utf8'))
    if (saved.version !== 1 || typeof saved.folderPath !== 'string' || !saved.folderPath ||
        !/^[a-f0-9]{64}$/.test(saved.identity ?? '')) throw refused('folder_config_invalid')
    return saved
  } catch (error) {
    if (error.code === 'ENOENT') return { folderPath: null }
    throw refused('folder_config_unreadable')
  }
}

export async function writeSavedLibraryConfig(dir, folderPath, identity) {
  await assertFolder(folderPath, identity)
  await mkdir(dir, { recursive: true })
  const pending = join(dir, randomUUID() + '.tmp')
  try {
    await writeFile(pending, JSON.stringify({ version: 1, folderPath, identity }), { flag: 'wx' })
    await rename(pending, join(dir, configName))
  } finally {
    await rm(pending, { force: true }).catch(() => {})
  }
}

export async function clearSavedLibraryConfig(dir) {
  if (dir) await rm(join(dir, configName), { force: true })
}
