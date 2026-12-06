import { BrowserWindow, screen, nativeImage } from 'electron'
import type { AppPaths } from '../paths'
import iconPath from '../../../resources/icons/icon.png?asset'
import { loadRenderer, lockNavigation, securePreferences } from './webPreferences'

export const FLOATING_SIZE = { width: 440, height: 620, minWidth: 360, minHeight: 480 } as const

/** The always-on-top assistant window. Frameless; the renderer draws its own title bar. */
export function createFloatingWindow(paths: AppPaths, isDev: boolean): BrowserWindow {
  const { workArea } = screen.getPrimaryDisplay()
  const margin = 16
  const win = new BrowserWindow({
    width: FLOATING_SIZE.width,
    height: FLOATING_SIZE.height,
    minWidth: FLOATING_SIZE.minWidth,
    minHeight: FLOATING_SIZE.minHeight,
    x: workArea.x + workArea.width - FLOATING_SIZE.width - margin,
    y: workArea.y + workArea.height - FLOATING_SIZE.height - margin,
    show: false,
    frame: false,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    backgroundColor: '#17181d',
    title: 'Visionary',
    icon: nativeImage.createFromPath(iconPath),
    webPreferences: securePreferences(paths, isDev)
  })
  win.setAlwaysOnTop(true, 'floating')
  lockNavigation(win, paths)
  void loadRenderer(win, 'floating', paths)
  return win
}
