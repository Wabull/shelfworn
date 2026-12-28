import { join } from 'node:path'

export const PROGRAMS = {
  powershell: join(process.env.SystemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}
