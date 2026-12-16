import { dialog, type BrowserWindow, type SaveDialogOptions, type SaveDialogReturnValue } from 'electron'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { MAX_ATTACHMENT_COPY_BYTES, type AttachmentCopy } from '../src/chat-contract'
import { record } from '../src/persistence-contract'

export type AttachmentCopyResult = 'saved' | 'cancelled' | 'error'
type SaveDialog = (window: BrowserWindow, options: SaveDialogOptions) => Promise<SaveDialogReturnValue>

export function validAttachmentCopy(value: unknown): value is AttachmentCopy {
  const { name, bytes } = record(value)
  return typeof name === 'string' && !!name.trim() && name.length <= 200 && !/[\\/\u0000-\u001f\u007f]/.test(name) &&
    bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= MAX_ATTACHMENT_COPY_BYTES
}

/**
 * Guarda una copia de un adjunto solo donde el usuario lo autorice en el diálogo nativo de guardado.
 * El renderer no elige rutas ni obtiene acceso al sistema de archivos: solo entrega el nombre sugerido y los bytes.
 */
export async function saveAttachmentCopy(window: BrowserWindow, copy: AttachmentCopy, folder: string,
  show: SaveDialog = (owner, options) => dialog.showSaveDialog(owner, options)): Promise<AttachmentCopyResult> {
  const name = copy.name.replace(/[<>:"|?*]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '') || 'adjunto'
  const extension = path.extname(name).slice(1)
  const result = await show(window, {
    title: 'Guardar una copia',
    defaultPath: path.join(folder, name),
    filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }, { name: 'Todos los archivos', extensions: ['*'] }] : undefined,
    properties: ['showOverwriteConfirmation', 'createDirectory'],
  })
  if (result.canceled || !result.filePath) return 'cancelled'
  try {
    await writeFile(result.filePath, copy.bytes)
    return 'saved'
  } catch {
    return 'error'
  }
}
