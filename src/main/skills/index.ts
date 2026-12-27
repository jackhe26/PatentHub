/**
 * Skills Module Entry - 注册 IPC handlers
 */

import { ipcMain } from 'electron'
import { initializeDatabase } from './database'
import { skillService } from './SkillService'
import { searchSkills } from './search'

export async function initializeSkillsModule() {
  // 初始化数据库（Windows 7 等环境下 libsql 原生绑定可能不可用 -> 降级）
  const client = await initializeDatabase()
  if (!client) {
    console.warn('[Skills] 本地数据库不可用，跳过 skills IPC 注册（基础功能不受影响）')
    return
  }

  // 注册 IPC handlers
  ipcMain.handle('skills:list', async () => {
    return skillService.list()
  })

  ipcMain.handle('skills:getById', async (_, id: string) => {
    return skillService.getById(id)
  })

  ipcMain.handle('skills:install', async (_, installSource: string) => {
    return skillService.install(installSource)
  })

  ipcMain.handle('skills:installFromZip', async (_, zipPath: string) => {
    return skillService.installFromZip(zipPath)
  })

  ipcMain.handle('skills:installFromDirectory', async (_, dirPath: string) => {
    return skillService.installFromDirectory(dirPath)
  })

  ipcMain.handle('skills:uninstall', async (_, skillId: string) => {
    return skillService.uninstall(skillId)
  })

  ipcMain.handle('skills:search', async (_, query: string) => {
    return searchSkills(query)
  })

  console.log('[Skills] Module initialized')
}