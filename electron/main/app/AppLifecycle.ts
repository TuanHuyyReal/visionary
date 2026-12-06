import { app } from 'electron'

/** Single-instance handling and the "really quitting" flag that lets windows hide instead of close. */
export class AppLifecycle {
  private quitting = false

  readonly isQuitting = (): boolean => this.quitting

  /** Returns false when another copy of the app already runs; that copy is asked to show itself. */
  acquireSingleInstance(onSecondInstance: () => void): boolean {
    const acquired = app.requestSingleInstanceLock()
    if (acquired) app.on('second-instance', onSecondInstance)
    return acquired
  }

  onQuit(cleanup: () => void): void {
    app.on('before-quit', () => {
      this.quitting = true
    })
    app.on('will-quit', cleanup)
    // The app lives in the tray: closing every window does not quit it.
    app.on('window-all-closed', () => undefined)
  }

  quit(): void {
    this.quitting = true
    app.quit()
  }
}
