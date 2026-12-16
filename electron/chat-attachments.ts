import { resizeImage, type ResizedImage } from '@earendil-works/pi-coding-agent'
import type { Model, ImageContent } from '@earendil-works/pi-ai/compat'
import { createHash } from 'node:crypto'
import { MAX_CHAT_TEXT_FILE_BYTES, binaryTextPattern, chatImageTypes, chatTextExtension, unsupportedChatFile, type ChatImageType, type ChatUpload } from '../src/chat-contract'

// Pi's CLI supplies UTF-8 files as text and images as native ImageContent. CAS already has
// the user-selected bytes, so it does not need the CLI's path resolution or filesystem access.
export const chatAttachmentsEntry = 'cas.chat.attachments'
export interface AttachmentManifest {
  input: string
  route: string
  textLength: number
  /** chars: longitud del contenido de cada documento, para recuperarlo del mensaje de Pi sin ambigüedad. */
  files: { name: string; image: boolean; chars?: number }[]
}

export const modelRoute = (model: Model<any>) =>
  createHash('sha256').update(JSON.stringify([model.provider, model.baseUrl])).digest('hex')
export const attachmentInput = (text: string, images: number) =>
  createHash('sha256').update(JSON.stringify([text, images])).digest('hex')

export const isChatImage = (mimeType: string): mimeType is ChatImageType =>
  chatImageTypes.some(type => type === mimeType)

function imageMime(bytes: Uint8Array): ChatImageType | undefined {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (data.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'image/jpeg'
  if (/^GIF8[79]a$/.test(data.toString('ascii', 0, 6))) return 'image/gif'
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
}

export class AttachmentError extends Error {}

// Pi conserva cada documento dentro del texto del mensaje del usuario, a continuación del texto escrito.
const fileOpening = (name: string) =>
  `<file name="${name.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}">\n`
const fileClosing = '\n</file>'

/**
 * Recupera el contenido de los documentos persistidos por Pi en el mensaje del usuario, en el orden del manifiesto.
 * Devuelve undefined para un documento cuyo contenido no se puede delimitar con certeza.
 */
export function documentContents(fullText: string, textLength: number, files: AttachmentManifest['files']) {
  const documents = files.filter(file => !file.image)
  const contents: (string | undefined)[] = []
  let at = textLength
  for (const [index, file] of documents.entries()) {
    if (at > 0) {
      if (!fullText.startsWith('\n\n', at)) break
      at += 2
    }
    const opening = fileOpening(file.name)
    if (!fullText.startsWith(opening, at)) break
    const start = at + opening.length
    const next = documents[index + 1]
    let end: number
    if (typeof file.chars === 'number' && Number.isSafeInteger(file.chars) && file.chars >= 0) {
      end = start + file.chars
    } else if (next) {
      const delimiter = fileClosing + '\n\n' + fileOpening(next.name)
      end = fullText.indexOf(delimiter, start)
      // Legacy manifests have no lengths. The separator can also occur inside a document.
      if (end >= 0 && fullText.indexOf(delimiter, end + delimiter.length) !== -1) break
    } else {
      end = fullText.length - fileClosing.length
    }
    if (end < start || !fullText.startsWith(fileClosing, end) || (!next && end + fileClosing.length !== fullText.length)) break
    contents.push(fullText.slice(start, end))
    at = end + fileClosing.length
  }
  return documents.map((_, index) => contents[index])
}

export async function prepareChatAttachments(text: string, uploads: ChatUpload[], model: Model<any>, signal: AbortSignal) {
  const images: ImageContent[] = []
  const files: AttachmentManifest['files'] = []
  const documents: string[] = []
  for (const { name, mimeType, bytes } of uploads) {
    signal.throwIfAborted()
    const mime = imageMime(bytes)
    if (mime) {
      if (!model.input.includes('image')) throw new AttachmentError('El modelo seleccionado no admite imágenes o no declara esa capacidad.')
      if (mimeType && mimeType !== mime && mimeType !== 'application/octet-stream') {
        throw new AttachmentError('El tipo de la imagen no coincide con su contenido.')
      }
      let resized: ResizedImage | null = null
      try { resized = await resizeImage(bytes, mime, model.inputLimits?.images?.resize) } catch { /* Reject the whole submission. */ }
      signal.throwIfAborted()
      if (!resized || !isChatImage(resized.mimeType)) throw new AttachmentError('No se pudo procesar una imagen adjunta.')
      images.push({ type: 'image', mimeType: resized.mimeType, data: resized.data })
      files.push({ name, image: true })
      continue
    }
    if (!chatTextExtension.test(name) || (mimeType && mimeType !== 'application/octet-stream' &&
        !/^(text\/[^;]+|application\/(json|xml|yaml))$/i.test(mimeType))) throw new AttachmentError(unsupportedChatFile)
    if (bytes.byteLength > MAX_CHAT_TEXT_FILE_BYTES) throw new AttachmentError('Cada archivo de texto puede pesar hasta 64 KiB.')
    let content: string
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    catch { throw new AttachmentError('El archivo de texto no está codificado en UTF-8.') }
    if (!content.trim() || binaryTextPattern.test(content)) {
      throw new AttachmentError('El archivo está vacío o contiene datos binarios.')
    }
    documents.push(`${fileOpening(name)}${content}${fileClosing}`)
    files.push({ name, image: false, chars: content.length })
  }
  return { text: [text, ...documents].filter(Boolean).join('\n\n'), images, files }
}
