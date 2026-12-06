import { BrowserWindow, type Display } from 'electron'
import type { AppPaths } from '../paths'
import { loadRenderer, lockNavigation, securePreferences } from './webPreferences'

/**
 * Fullscreen, frameless, transparent overlay covering one display. It stays hidden until the
 * renderer reports that the screenshot has been decoded, so the user never sees an empty overlay.
 */
export function createCaptureWindow(
  display: Display,
  paths: AppPaths,
  isDev: boolean
): BrowserWindow {
  const { x, y, width, height } = display.bounds
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    enableLargerThanScreen: true,
    webPreferences: securePreferences(paths, isDev)
  })
  // Above the floating window and ordinary application windows.
  win.setAlwaysOnTop(true, 'screen-saver')
  // Window bounds can drift at fractional DPI scaling; pin them to the display.
  win.setBounds(display.bounds)
  lockNavigation(win, paths)
  void loadRenderer(win, 'capture', paths)
  return win
}
