// Rebuilds public/models/case.glb from blender/case.py, with the installed Blender and no window.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const blender = process.env.BLENDER || join(process.env.LOCALAPPDATA ?? '', 'Programs/Blender/blender.exe')
const { stdout, stderr, status, error } = spawnSync(blender, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', 'blender/case.py', '--', 'public/models/case.glb'], { encoding: 'utf8', windowsHide: true })
if (error) throw error
console.log(stdout.split('\n').filter((l) => /^PART/.test(l)).join('\n') || stdout + stderr)
process.exit(status ?? 1)
