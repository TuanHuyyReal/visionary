import { Menu, Tray, nativeImage } from 'electron'
import trayIconPath from '../../../resources/icons/tray.png?asset'
import trayIcon2xPath from '../../../resources/icons/tray@2x.png?asset'

export interface TrayActions {
  openAssistant(): void
  captureScreen(): void
  openSettings(): void
  quit(): void
}

/** System tray icon: the way back to the assistant after it has been closed. */
export class TrayManager {
  private tray: Tray | null = null

  constructor(private readonly actions: TrayActions) {}

  create(): void {
    const icon = nativeImage.createFromPath(trayIconPath)
    icon.addRepresentation({
      scaleFactor: 2,
      buffer: nativeImage.createFromPath(trayIcon2xPath).toPNG()
    })
    this.tray = new Tray(icon)
    this.tray.setToolTip('Visionary')
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Assistant', click: () => this.actions.openAssistant() },
        { label: 'Capture Screen', click: () => this.actions.captureScreen() },
        { label: 'Settings', click: () => this.actions.openSettings() },
        { type: 'separator' },
        { label: 'Quit', click: () => this.actions.quit() }
      ])
    )
    this.tray.on('click', () => this.actions.openAssistant())
  }

  destroy(): void {
    this.tray?.destroy()
    this.tray = null
  }
}
