import { dialog, type BrowserWindow, type SaveDialogOptions, type SaveDialogReturnValue } from 'electron'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { MAX_ATTACHMENT_COPY_BYTES, type AttachmentCopy } from '../src/chat-contract'
import { record } from '../src/persistence-contract'

export type AttachmentCopyResult = 'saved' | 'cancelled' | 'error'
type SaveDialog = (window: BrowserWindow, options: SaveDialogOptions) => Promise<SaveDialogReturnValue>

export function validAttachmentCopy(value: unknown): value is AttachmentCopy {
  const copy = record(value)
  const { name, bytes } = copy
  return Object.keys(copy).every(key => key === 'name' || key === 'bytes') &&
    typeof name === 'string' && !!name.trim() && name.length <= 200 && !/[\\/\u0000-\u001f\u007f]/.test(name) &&
    bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= MAX_ATTACHMENT_COPY_BYTES
}

/**
 * Guarda una copia de un adjunto solo donde el usuario lo autorice en el diálogo nativo de guardado.
 * El renderer no elige rutas ni obtiene acceso al sistema de archivos: solo entrega el nombre sugerido y los bytes.
 */
export async function saveAttachmentCopy(window: BrowserWindow, copy: AttachmentCopy, folder: string,
  show: SaveDialog = (owner, options) => dialog.showSaveDialog(owner, options)): Promise<AttachmentCopyResult> {
  if (!validAttachmentCopy(copy) || window.isDestroyed()) return 'error'
  const clean = copy.name.replace(/[<>:"|?*\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '') || 'adjunto'
  const name = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(?:\.|$)/i.test(clean) ? '_' + clean : clean
  const extension = /\.([a-z0-9]{1,10})$/i.exec(name)?.[1]
  try {
    const result = await show(window, {
      title: 'Guardar una copia',
      defaultPath: path.join(folder, name),
      filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }, { name: 'Todos los archivos', extensions: ['*'] }] : undefined,
      properties: ['showOverwriteConfirmation', 'createDirectory'],
    })
    if (result.canceled || !result.filePath || window.isDestroyed()) return 'cancelled'
    await writeFile(result.filePath, copy.bytes)
    return 'saved'
  } catch {
    return 'error'
  }
}
