import { BrowserWindow, nativeImage } from 'electron'
import type { AppPaths } from '../paths'
import iconPath from '../../../resources/icons/icon.png?asset'
import { loadRenderer, lockNavigation, securePreferences } from './webPreferences'

export function createSettingsWindow(paths: AppPaths, isDev: boolean): BrowserWindow {
  const win = new BrowserWindow({
    width: 820,
    height: 620,
    minWidth: 680,
    minHeight: 500,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#17181d',
    title: 'Visionary settings',
    icon: nativeImage.createFromPath(iconPath),
    // Native minimise/maximise/close buttons drawn over the app's own header.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#17181d', symbolColor: '#e6e6ec', height: 44 },
    webPreferences: securePreferences(paths, isDev)
  })
  lockNavigation(win, paths)
  void loadRenderer(win, 'settings', paths)
  win.once('ready-to-show', () => win.show())
  return win
}
