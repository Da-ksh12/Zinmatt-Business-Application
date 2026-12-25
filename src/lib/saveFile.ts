// One way to hand a generated file (CSV, Excel, PDF, bill, receipt, slip) to the
// person. A browser downloads it. Inside the Android app a download link does
// nothing, so the file is written to the app's cache and the phone's share
// sheet opens, where it can be opened, saved to Drive or sent on WhatsApp.
import { Capacitor } from '@capacitor/core'

export const isNativeApp = (): boolean => Capacitor.isNativePlatform()

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read the file.'))
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.readAsDataURL(blob)
  })
}

export async function saveBlob(blob: Blob, filename: string): Promise<void> {
  if (isNativeApp()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')])
    const safe = filename.replace(/[^\w.\-() ]+/g, '_')
    const written = await Filesystem.writeFile({ path: safe, data: await toBase64(blob), directory: Directory.Cache })
    try {
      await Share.share({ title: safe, url: written.uri, dialogTitle: 'Open or save' })
    } catch (err) {
      // Closing the sheet is not a failure.
      if (!/cancel/i.test(String((err as Error)?.message ?? err))) throw err
    }
    return
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
