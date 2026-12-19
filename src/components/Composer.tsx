import { ModelSelector } from './ModelSelector'
import { ContextMeter } from './Context'
import { ModeChip } from './ModeChip'
import { ChatModeSelector } from './ChatModeSelector'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { chooseWorktree, useEligibility, useFolderDefault, type WorktreeChoice } from '../worktree'
import { Icon } from '../icons'
import { middleEllipsis } from '../middle-ellipsis'
import { BRANCHES, PERMS, PLUGINS, SLASH } from '../data'
import { getState, openMenu, openModal, set, setPref, stop, toast, updateConv, useS, type ChatDraftFile } from '../store'
import { chatPermissionMode, codePermissionMode, looksLikeChatImage, chatTextExtension, MAX_CHAT_FILES, MAX_CHAT_IMAGE_BYTES, MAX_CHAT_MESSAGE_CHARS, MAX_CHAT_TEXT_FILE_BYTES, MAX_CHAT_UPLOAD_BYTES,
  unsupportedChatFile, binaryTextPattern, isLongPaste, PASTED_TEXT_NAME, type ChatAttachment, type ChatUpload } from '../chat-contract'
import { DocumentCard, lineCount, openAttachmentPreview, type PreviewItem } from './Attachments'
import { toggleEnvPin, savedEnvs, THIS_COMPUTER, type SavedEnv } from './EnvParts'
import { authorizeLocalFolders, folderIsTrusted, folderRegistry, folderStatusLabel, onFolderTrustInvalidated, pickLocalFolder, resolveWorkspaceSelection, workspaceOperation } from '../environment'
import type { Conv, Kind, MenuItem } from '../types'
import type { WorkspaceSelection } from '../environment-contract'

const thumb = (file: File) => new Promise<string>((resolve, reject) => {
  const source = URL.createObjectURL(file)
  const image = new Image()
  image.onload = () => {
    URL.revokeObjectURL(source)
    const scale = Math.min(1, 1200 / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d')
    if (!context) { reject(new Error('No se pudo crear la miniatura.')); return }
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    resolve(canvas.toDataURL('image/jpeg', .85))
  }
  image.onerror = () => { URL.revokeObjectURL(source); reject(new Error('No se pudo abrir la imagen.')) }
  image.src = source
})

const noFiles: ChatDraftFile[] = []
// Los documentos del borrador se leen para mostrar sus líneas y su vista previa, sin alterar el archivo que se envía.
const PREVIEW_TEXT_BYTES = 1024 * 1024
const readableText = (file: File, name: string) => !looksLikeChatImage(name, file.type) && file.size <= PREVIEW_TEXT_BYTES &&
  (chatTextExtension.test(name) || file.type.startsWith('text/'))
const fileBytes = async (file: File) => new Uint8Array(await file.arrayBuffer())
const readUtf8 = async (file: File) => new TextDecoder('utf-8', { fatal: true }).decode(await fileBytes(file))

const Wave = () => <Icon n="wave" s={16} />

interface Props { kind: Kind; conv?: Conv; draftKey: string; home?: boolean; placeholder?: string; busy?: boolean; onSubmit: (t: string, images?: string[]) => void | boolean
  onAttachmentSubmit?: (text: string, uploads: ChatUpload[], attachments: ChatAttachment[], rejected: (id: string) => void) => boolean
  local?: any; setLocal?: (p: any) => void }
export function Composer({ kind, conv, draftKey, home, placeholder, busy, onSubmit, onAttachmentSubmit, local, setLocal }: Props) {
  const piChat = kind === 'chat' && (home || conv?.runtime === 'pi' || (conv?.runtime !== 'prototype' && !conv?.projectId))
  const piCode = kind === 'code' && (home || conv?.runtime === 'pi')
  const piRuntime = piChat || piCode
  const pending = (items: MenuItem[]) => piChat
    ? items.map(item => item.sep || item.header || item.search ? item : { ...item, disabled: true })
    : items
  const draft = useS(s => s.drafts[draftKey] ?? ''); const defs = useS(s => s.defaults); const plugins = useS(s => s.plugins)
  const ta = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [prototypeFiles, setPrototypeFiles] = useState<ChatDraftFile[]>([])
  const chatFiles = useS(s => s.chatDraftFiles[draftKey] ?? noFiles)
  const files = onAttachmentSubmit ? chatFiles : prototypeFiles
  const readingFiles = useRef(false)
  const setFiles = (update: (current: ChatDraftFile[]) => ChatDraftFile[]) => {
    if (onAttachmentSubmit) set(s => ({ chatDraftFiles: { ...s.chatDraftFiles, [draftKey]: update(s.chatDraftFiles[draftKey] ?? noFiles) } }))
    else setPrototypeFiles(update)
  }
  useEffect(() => setPrototypeFiles([]), [draftKey])

  const addFiles = (list: File[], pasted?: string) => {
    if (!list.length) return
    const incoming: ChatDraftFile[] = list.map(file => ({ file, id: crypto.randomUUID(), name: file.name || 'imagen.png',
      ...(pasted !== undefined ? { text: pasted } : {}) }))
    if (onAttachmentSubmit && (getState().chatDraftFiles[draftKey]?.length ?? 0) + incoming.length > MAX_CHAT_FILES) {
      toast('Podés adjuntar hasta cuatro archivos por mensaje.')
      return
    }
    setFiles(current => [...current, ...incoming])
    for (const { file, id } of incoming) {
      if (onAttachmentSubmit ? !looksLikeChatImage(file.name, file.type) || file.size > MAX_CHAT_IMAGE_BYTES
        : !file.type.startsWith('image/')) continue
      void thumb(file).then(url => {
        setFiles(current => current.map(attachment => attachment.id === id ? { ...attachment, url } : attachment))
      }).catch(() => {})
    }
    if (onAttachmentSubmit) for (const { file, id, name, text } of incoming) {
      if (text !== undefined || !readableText(file, name)) continue
      void readUtf8(file).then(content => {
        setFiles(current => current.map(attachment => attachment.id === id ? { ...attachment, text: content } : attachment))
      }).catch(() => {})
    }
  }
  // Un texto extenso pegado se convierte en el adjunto «Texto pegado.txt» del sistema de adjuntos existente.
  // Si no se puede adjuntar, el pegado sigue su curso normal y el texto queda en el mensaje.
  const pasteLongText = (event: React.ClipboardEvent, text: string) => {
    if (!onAttachmentSubmit || !isLongPaste(text)) return
    const current = getState().chatDraftFiles[draftKey] ?? noFiles
    const bytes = new Blob([text]).size
    const reason = current.length >= MAX_CHAT_FILES ? 'Ya hay cuatro adjuntos'
      : bytes > MAX_CHAT_TEXT_FILE_BYTES ? 'El texto supera los 64 KiB que admite un adjunto de texto'
      : current.reduce((total, file) => total + file.file.size, 0) + bytes > MAX_CHAT_UPLOAD_BYTES ? 'Los adjuntos superarían los 12 MiB en total'
      : !text.trim() || binaryTextPattern.test(text) ? 'El texto contiene caracteres que no se pueden adjuntar' : undefined
    if (reason) { toast(reason + '. Lo pegué en el mensaje.'); return }
    event.preventDefault()
    addFiles([new File([text], PASTED_TEXT_NAME, { type: 'text/plain' })], text)
  }
  const openFile = (target: ChatDraftFile, opener: HTMLElement) => {
    const item = (draft: ChatDraftFile): PreviewItem => draft.url
      ? { name: draft.name, kind: 'image', src: draft.url, blob: draft.file, mimeType: draft.file.type, size: draft.file.size, bytes: () => fileBytes(draft.file) }
      : { name: draft.name, kind: 'document', text: draft.text, size: draft.file.size, bytes: () => fileBytes(draft.file),
        readText: readableText(draft.file, draft.name) ? () => readUtf8(draft.file) : undefined,
        unavailable: draft.text === undefined && !readableText(draft.file, draft.name)
          ? looksLikeChatImage(draft.name, draft.file.type) ? 'La imagen todavía no está lista o no se puede mostrar.' : 'No hay vista previa para este formato.' : undefined }
    if (target.url) {
      const images = files.filter(file => file.url)
      openAttachmentPreview(images.map(item), images.indexOf(target), opener)
    } else openAttachmentPreview([item(target)], 0, opener)
  }
  const pickFiles = () => picker.current?.click()
  const codePref = useS(s => codePermissionMode(s.prefs.codePermission))
  const src: any = conv ?? (kind === 'code' ? { ...defs, perm: codePref, ...local } : local) ?? defs
  const chatSessionId = piChat ? conv?.id ?? local?.id : undefined
  const selectedFolderId = typeof src.folderId === 'string' ? src.folderId : undefined
  const workspaceList = useS(s => s.prefs.envs as SavedEnv[] | undefined)
  const selectedWorkspace = !piChat ? workspaceList?.find(env => env.id === src.workspaceId) : undefined
  const selectedIds: string[] = selectedWorkspace ? Object.values(selectedWorkspace.folderIds) : Array.isArray(src.folderIds) ? src.folderIds : selectedFolderId ? [selectedFolderId] : []
  const selectionKey = selectedIds.join(',')
  // Worktree (new Code sessions only). The effective choice combines the user's explicit selection with saved preferences; Main re-validates everything at send time.
  const worktreeHome = home && kind === 'code'
  const worktreeSelection: WorkspaceSelection | undefined = worktreeHome ? (selectedWorkspace ? { workspaceId: selectedWorkspace.id } : selectedIds.length ? { folderIds: selectedIds } : undefined) : undefined
  const eligibility = useEligibility(worktreeSelection)
  const folderDefault = useFolderDefault(worktreeHome && !selectedWorkspace ? selectedIds : [])
  const environmentBases = Object.values(selectedWorkspace?.worktrees ?? {})
  const worktreeChoiceFor = (explicitOn?: boolean, explicitBase?: string): WorktreeChoice => chooseWorktree({ eligibility, explicitOn, explicitBase, environmentOn: environmentBases.length > 0, environmentBase: environmentBases[0], folderDefault })
  const worktreeChoice = worktreeChoiceFor(src.worktreeChoice, src.worktreeBase)
  useEffect(() => {
    if (!worktreeHome || !setLocal) return
    const base = worktreeChoice.on ? worktreeChoice.base : undefined
    if (!!src.worktree !== worktreeChoice.on || src.branch !== base) setLocal({ worktree: worktreeChoice.on, branch: base })
  }, [worktreeChoice.on, worktreeChoice.base])
  const [folderWarning, setFolderWarning] = useState<string>()
  useEffect(() => {
    setFolderWarning(undefined)
    const references = selectedWorkspace ? selectedWorkspace.folders.map(path => ({ path, folderId: selectedWorkspace.folderIds[path] })) :
      selectedIds.map(folderId => ({ path: undefined, folderId }))
    if (!references.length) return
    let current = true
    let generation = 0
    const inspect = () => {
      const request = ++generation
      void folderRegistry(chatSessionId).then(items => {
        if (!current || request !== generation) return
        const unauthorized = references.flatMap(ref => {
          const status = items.find(item => item.folderId === ref.folderId && (!ref.path || item.path === ref.path))?.status
          return folderIsTrusted(status) ? [] : [folderStatusLabel(status)]
        })
        setFolderWarning(unauthorized.length ? `Carpetas sin autorización: ${unauthorized.join(', ')}` : undefined)
      }, () => { if (current && request === generation) setFolderWarning('No se pudo verificar la confianza de las carpetas.') })
    }
    inspect()
    const unsubscribe = onFolderTrustInvalidated(inspect)
    return () => { current = false; unsubscribe?.() }
  }, [selectionKey, selectedWorkspace, src.folder, chatSessionId])
  const put = (p: any) => conv ? updateConv(conv.id, p) : setLocal ? setLocal(p) : set({ defaults: { ...defs, ...p } })
  // The in-session composer stays compact for one line. Once the text needs more, the controls move to their own bottom row (same layout as with attachments)
  // and stay there until the draft is emptied, so typing never makes the layout jump back and forth.
  const [wide, setWide] = useState(false)
  useLayoutEffect(() => {
    const t = ta.current
    if (!t) return
    t.style.height = 'auto'
    const needed = t.scrollHeight
    t.style.height = Math.min(needed, 240) + 'px'
    if (!draft) setWide(false)
    else if (!wide && (needed > 30 || draft.includes('\n'))) setWide(true)
  }, [draft, wide])
  const setDraft = (v: string) => set(s => ({ drafts: { ...s.drafts, [draftKey]: v } }))
  const has = !!(draft.trim() || files.length)
  const submit = async () => {
    if (!has || busy || readingFiles.current) return
    if (piChat && draft.length > MAX_CHAT_MESSAGE_CHARS) {
      toast('El mensaje supera el límite de 100.000 caracteres. Acortalo para enviarlo.')
      return
    }
    if (onAttachmentSubmit && files.length) {
      let size = 0
      for (const { file, name } of files) {
        const image = looksLikeChatImage(name, file.type)
        if (!image && !chatTextExtension.test(name)) { toast(unsupportedChatFile); return }
        if (!file.size || file.size > (image ? MAX_CHAT_IMAGE_BYTES : MAX_CHAT_TEXT_FILE_BYTES)) {
          toast('Cada imagen puede pesar hasta 5 MiB y cada archivo de texto hasta 64 KiB. No se admiten archivos vacíos.')
          return
        }
        size += file.size
      }
      if (size > MAX_CHAT_UPLOAD_BYTES) { toast('Los adjuntos pueden pesar hasta 12 MiB en total.'); return }
      readingFiles.current = true
      try {
        const uploads = await Promise.all(files.map(async ({ name, file }) => ({
          name, mimeType: file.type, bytes: new Uint8Array(await file.arrayBuffer()),
        })))
        const current = getState()
        if ((current.drafts[draftKey] ?? '') !== draft ||
            current.chatDraftFiles[draftKey]?.map(file => file.id).join() !== files.map(file => file.id).join()) return
        const attachments = files.map(({ name, url, file }, index): ChatAttachment => ({
          name, ...(url ? { image: { mimeType: 'image/jpeg', data: url.slice('data:image/jpeg;base64,'.length) } }
            : looksLikeChatImage(name, file.type) ? {} : { text: new TextDecoder().decode(uploads[index].bytes) }),
        }))
        const restore = (target: string) => set(s => {
          if (!s.convs.some(c => c.id === target)) return {}
          const newer = s.drafts[target]
          const remaining = s.chatDraftFiles[target] ?? noFiles
          return {
            drafts: { ...s.drafts, [target]: newer && newer !== draft ? [draft, newer].filter(Boolean).join('\n\n') : draft },
            chatDraftFiles: { ...s.chatDraftFiles, [target]: [...files.filter(file => !remaining.some(item => item.id === file.id)), ...remaining] },
          }
        })
        if (onAttachmentSubmit(draft, uploads, attachments, restore)) {
          setDraft('')
          setFiles(() => [])
        }
      } catch { toast('No se pudieron leer los archivos adjuntos. Volvé a intentar.') }
      finally { readingFiles.current = false }
      return
    }
    const images = files.flatMap(file => file.url ? [file.url] : [])
    if (files.length && piChat) {
      toast('El envío de adjuntos todavía no está disponible en Chat. Quitalos para enviar solo el texto.')
      return
    }
    if (images.length !== files.length) {
      toast('Hay adjuntos que no se pueden enviar todavía. Quitalos o esperá a que aparezca la miniatura.')
      return
    }
    if (onSubmit(draft, images) === false) return
    setDraft('')
    setFiles(() => [])
  }
  const model = src.model ?? defs.model; const effort = src.effort ?? defs.effort; const perm = piChat ? chatPermissionMode(src.perm ?? defs.perm) : kind === 'code' ? codePermissionMode(src.perm ?? codePref) : src.perm ?? defs.perm
  const col = !home && (files.length > 0 || wide)
  const slash = draft.startsWith('/') && !draft.includes(' ') && kind === 'code'
  // Code lists the modes in Claude Desktop's order and wording; stored identifiers are unchanged.
  const CODE_PERMS = ['Automático', 'Manual', 'Aceptar ediciones', 'Plan']
  const permName = (id: string) => id === 'Plan' ? 'Planificación' : id
  const permItem: MenuItem = { icon: 'shieldLock', label: 'Modo de permisos', trail: permName(perm), submenuWidth: 385, items: [
    ...CODE_PERMS.map(id => ({ label: permName(id), sub: id === 'Plan' ? 'Explora y presenta un plan antes de editar' : PERMS.find(p => p.id === id)?.d, checked: id === perm, onClick: () => { if (conv) updateConv(conv.id, { perm: id }); setPref('codePermission', id) } })),
    { sep: true }, { label: 'Permitir “Omitir permisos” en Configuración', disabled: true }] }
  const chooseWorkspace = async (selection: WorkspaceSelection) => {
    if (home && !conv && kind === 'code') return workspaceOperation({ action: 'select-workspace', selection })
    const selected = await resolveWorkspaceSelection(selection)
    if (!selected) return
    put({ workspaceId: selected.workspaceId, folderId: selected.folderId, folderIds: selected.folderIds, folder: selected.folder, env: selected.env, where: 'Local' })
  }
  const chooseFolders = async (ids: string[]) => {
    if (!piChat) return chooseWorkspace({ folderIds: ids })
    if (!chatSessionId || busy) return
    const selected = await authorizeLocalFolders(ids, chatSessionId)
    if (!selected) return
    put({ workspaceId: undefined, folderId: selected[0]?.selection.folderId, folderIds: ids, folder: selected[0]?.path })
  }
  const addChatFolder = async () => { const selected = await pickLocalFolder(true); if (selected) await chooseFolders([...new Set([...selectedIds, selected.selection.folderId])]) }
  const attach = (e: React.MouseEvent<HTMLButtonElement>) => {
    const anchor = e.currentTarget
    // Chat's menu follows its own reference. What CAS does not do yet is shown disabled, and nothing is listed that does not exist.
    if (piChat) return openMenu(anchor, [
      { icon: 'upload', label: 'Subir', kbd: 'Ctrl+U', onClick: pickFiles },
      { icon: 'at', label: 'Tus artefactos', disabled: true },
      { icon: 'drive', label: 'Agregar desde Google Drive', button: 'Conectar', disabled: true },
      { icon: 'folderPlus', label: 'Agregar carpeta', disabled: !!busy, onClick: addChatFolder },
      { icon: 'video', label: 'Grabar una Skill', disabled: true },
      { sep: true },
      { icon: 'palette', label: 'Sistema de diseño', submenuWidth: 280, items: [{ icon: 'extern', label: 'Administrar sistemas de diseño', disabled: true }, { icon: 'plus', label: 'Nuevo sistema de diseño', disabled: true, items: [] }] },
      { icon: 'plugin', label: 'Plugins', submenuWidth: 280, items: [{ search: true, label: 'Buscar plugins' }, { icon: 'connectors', label: 'Conectores', disabled: true, items: [] }, { sep: true }, { icon: 'plugin', label: 'Agregar o administrar plugins', disabled: true, ext: true }] },
      { sep: true },
      { icon: 'research', label: 'Investigación', disabled: true },
      ...(home ? [{ icon: 'brain', label: 'Memoria', disabled: true }] : []),
    ], 320)
    openMenu(anchor, [{ icon: 'paperclip', label: 'Agregar archivos o fotos', kbd: 'Ctrl+U', onClick: pickFiles }, ...pending(kind === 'code' ? [
    { icon: 'folder', label: 'Agregar carpeta', onClick: async () => {
      const selected = await pickLocalFolder()
      if (selected) {
        await chooseFolders([...new Set([...selectedIds, selected.selection.folderId])])
        toast('Carpeta agregada.')
      }
    } },
    { icon: 'github', label: 'Importar incidencia de GitHub', disabled: piCode, onClick: () => toast('Conecta GitHub primero') },
    { icon: 'slash', label: 'Comandos de barra', onClick: () => setDraft('/') },
    { icon: 'plugin', label: 'Plugins', disabled: piCode, items: plugins.map(p => ({ label: p.name, checked: p.on, keep: true, onClick: () => set(s => ({ plugins: s.plugins.map(x => x.id === p.id ? { ...x, on: !x.on } : x) })) })) }, permItem,
  ] : [
    { icon: 'folder', label: 'Agregar a un proyecto', onClick: () => toast('Elige un proyecto en el selector inferior') },
    { icon: 'globe', label: 'Búsqueda web', toggle: getState().prefs.webSearch, keep: true, onToggle: v => set(s => ({ prefs: { ...s.prefs, webSearch: v } })) },
    { icon: 'plugin', label: 'Plugins', items: plugins.map(p => ({ label: p.name, checked: p.on, onClick: () => set(s => ({ plugins: s.plugins.map(x => x.id === p.id ? { ...x, on: !x.on } : x) })) })) },
  ])], kind === 'code' ? 340 : 280)
  }
  const micMenu = (e: React.MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, (piCode ? (items: MenuItem[]) => items.map(item => item.sep || item.header ? item : { ...item, disabled: true }) : pending)([{ header: 'Micrófono' }, { label: 'Predeterminado del sistema', checked: true }, { label: 'Realtek Audio' }, { sep: true }, { label: 'Configuración de voz', onClick: () => openModal({ k: 'settings', s: 'desktop' }) }]), 240)
  const mic = <><button className="ib" data-tip="Dictar" aria-disabled={piRuntime || undefined} onClick={piRuntime ? undefined : () => toast('Dictado simulado')}><Icon n="mic" s={16} /></button></>
  const chev = <button className="ib" style={{ width: 16 }} aria-label="Opciones de dictado" onClick={micMenu}><Icon n="chevD" s={10} /></button>
  const trig = (el: HTMLButtonElement, items: MenuItem[], w: number, compact = false) => { el.classList.add('open'); openMenu(el, items, w, false, compact); const off = () => { el.classList.remove('open'); removeEventListener('mouseup', off) }; setTimeout(() => { const i = setInterval(() => { if (!getState().menu) { el.classList.remove('open'); clearInterval(i) } }, 150) }, 0) }
  const proj = (src.projectId && getState().projects.find(p => p.id === src.projectId)?.name) || null
  const envLabel = selectedWorkspace?.name ?? (selectedIds.length > 1 ? `${selectedIds.length} carpetas` : src.env ?? defs.env)
  const startsFromScratch = !src.workspaceId && !src.folder && !src.folderId && (!envLabel || envLabel === 'Sin proyecto')
  const envs = savedEnvs()
  const envItem = (workspace: SavedEnv): MenuItem => ({ icon: 'cube', label: workspace.name, find: true, checked: workspace.id === src.workspaceId, disabled: workspace.kind !== 'Local' || workspace.machine !== THIS_COMPUTER,
    onClick: () => chooseWorkspace({ workspaceId: workspace.id }),
    actions: [{ icon: 'gear2', label: 'Editar entorno ' + workspace.name, onClick: () => openModal({ k: 'editEnv', workspaceId: workspace.id }) },
      { icon: 'star', label: 'Fijar ' + workspace.name, activeLabel: 'Desfijar ' + workspace.name, toggle: true, active: workspace.favorite, isActive: () => !!savedEnvs().find(item => item.id === workspace.id)?.favorite, onClick: () => toggleEnvPin(workspace.id) }] })
  const envMenu = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const anchor = e.currentTarget
    const folders = (await folderRegistry().catch(() => [])).filter(item => item.status.availability?.status === 'available' || item.status.trust === 'revoked' && item.status.availability?.reason === 'revoked')
    const folderItem = (f: typeof folders[number], icon = 'folder'): MenuItem => ({ icon, label: f.path.split(/[\\/]/).pop() || f.path, title: f.path, checked: selectedIds.includes(f.folderId), find: true,
      onClick: () => void chooseFolders([f.folderId]), actions: [{ icon: selectedIds.includes(f.folderId) ? 'x' : 'plus', label: selectedIds.includes(f.folderId) ? 'Quitar de esta sesión' : 'Agregar a esta sesión', onClick: () => void chooseFolders(selectedIds.includes(f.folderId) ? selectedIds.filter(id => id !== f.folderId) : [...selectedIds, f.folderId]) }] })
    const openFolder = async () => { const selected = await pickLocalFolder(true); if (selected) await chooseFolders([selected.selection.folderId]) }
    const selectedFolders = selectedIds.flatMap(id => folders.filter(folder => folder.folderId === id))
    const recentFolders = [...selectedFolders, ...folders.filter(folder => !selectedIds.includes(folder.folderId) && folder.status.trust === 'granted')].slice(0, Math.max(3, selectedFolders.length))
    const recentEnvs = selectedWorkspace ? [selectedWorkspace, ...envs.filter(env => env.id !== selectedWorkspace.id).slice(0, 1)] : envs.slice(0, 2)
    const recentItems = [...recentFolders.map(folder => folderItem(folder)), ...recentEnvs.map(envItem)]
    const repositoryItems = [...new Set(envs.flatMap(env => env.repos))].map(label => ({ label, disabled: true }))
    if (!anchor.isConnected) return
    trig(anchor, [{ search: true, label: 'Buscar', searchItems: [...folders.map(folder => folderItem(folder)), ...envs.map(envItem)] }, { header: 'Recientes' }, { icon: 'edit', label: 'Empezar desde cero', checked: startsFromScratch, onClick: () => chooseWorkspace({}) },
    ...recentItems, { sep: true }, { icon: 'folder', label: 'Carpetas', submenuWidth: 280, items: [{ search: true, label: 'Buscar carpetas' }, ...(folders.length ? folders.map(folder => folderItem(folder, '')) : [{ label: 'Sin carpetas disponibles', disabled: true }]), { sep: true }, { label: 'Abrir una carpeta', onClick: openFolder }] }, { icon: 'repository', label: 'Repositorios', submenuWidth: 280, items: [...repositoryItems, { icon: 'github', label: 'Conectar GitHub', disabled: true }] }, { icon: 'cube', label: 'Entornos', submenuWidth: 300, items: [{ search: true, label: 'Buscar entornos', searchItems: envs.map(envItem) }, ...envs.slice(0, 3).map(envItem), ...(envs.length > 3 ? [{ icon: 'chevD', label: 'Mostrar ' + (envs.length - 3) + ' más', expand: envs.slice(3).map(envItem) }] : []),
      { icon: 'plus', label: 'Nuevo entorno', sub: 'Guarda carpetas y una rama para volver a usarlas', onClick: () => openModal({ k: 'newEnv', onCreate: id => chooseWorkspace({ workspaceId: id }) }) },
      { sep: true }, { header: 'Otras máquinas' }, { icon: 'terminal', label: 'Ubuntu', disabled: true }, { icon: 'desktop', label: 'CHRIS-PC', disabled: true },
      { icon: 'plus', label: 'Agregar conexión SSH', disabled: true }, { icon: 'plus', label: 'Agregar una computadora', onClick: () => openModal({ k: 'newEnv' }) }] }, { icon: 'folderOpen', label: 'Abrir una carpeta', onClick: openFolder }], 300, true)
  }
  // «Se ejecuta en»: Worktree es una modalidad de Local, no otro entorno. Activarlo o elegir la rama base solo cambia la selección; el worktree se crea al enviar el primer mensaje.
  const openWhere = (anchor: HTMLButtonElement, explicit: { on?: boolean; base?: string }) => {
    const current = worktreeChoiceFor(explicit.on, explicit.base)
    const ok = eligibility?.ok ? eligibility : undefined
    const reason = !worktreeSelection ? 'Elegí una carpeta para usar Worktree.' : !eligibility ? 'Comprobando el repositorio…' : current.blocked
    const change = (patch: { on?: boolean; base?: string }) => {
      const next = { on: patch.on ?? explicit.on ?? current.on, base: patch.base ?? explicit.base }
      setLocal?.({ worktreeChoice: next.on, worktreeBase: next.base })
      queueMicrotask(() => openWhere(anchor, next))
    }
    trig(anchor, [{ header: 'Se ejecuta en' }, { icon: 'laptop', label: 'Local', title: 'Se ejecuta con los permisos de tu usuario del sistema operativo.', checked: (src.where ?? 'Local') === 'Local', onClick: () => put({ where: 'Local' }) }, { icon: 'cloud', label: 'Nube', checked: src.where === 'Nube', disabled: true },
      { icon: 'plus', label: 'Agregar conexión SSH', disabled: true }, { icon: 'terminal', label: 'Otras máquinas', items: [{ label: 'devbox (dev@devbox.internal)', disabled: true }, { label: 'WSL · Ubuntu', disabled: true }] },
      { sep: true },
      { icon: 'branch', label: 'Rama', trail: current.on ? current.base : ok?.repository.current ?? undefined, disabled: !current.on || !ok, submenuWidth: 360, items: ok ? [{ search: true, label: 'Buscar ramas…' }, { header: 'Comenzar desde' },
        ...ok.repository.branches.map(name => ({ label: name, find: true, checked: name === current.base, onClick: () => change({ base: name }) }))] : [{ label: 'Sin ramas disponibles', disabled: true }] },
      { icon: 'worktree', label: 'Worktree', toggle: current.on, disabled: !ok, keep: true, tip: reason ?? 'Trabaja en una copia aislada del repositorio', onToggle: on => change({ on }) }], 300, true)
  }
  const whereMenu = (e: React.MouseEvent<HTMLButtonElement>) => openWhere(e.currentTarget, { on: src.worktreeChoice, base: src.worktreeBase })
  // The home selector lists only projects and the folders already in this chat's context, never the whole registry.
  async function chatFolderItems(): Promise<MenuItem[]> {
    const folders = await folderRegistry(chatSessionId).catch(() => [])
    const visible = folders.filter(item => selectedIds.includes(item.folderId))
    const folderItem = (f: typeof folders[number]): MenuItem => ({ icon: 'folder', label: f.path.split(/[\\/]/).pop() || f.path, title: f.path, checked: selectedIds.includes(f.folderId),
      onClick: () => void chooseFolders(selectedIds.includes(f.folderId) && folderIsTrusted(f.status) ? selectedIds.filter(id => id !== f.folderId) : [...new Set([...selectedIds, f.folderId])]),
      actions: [{ icon: 'star', label: 'Establecer como predeterminado', activeLabel: 'Quitar predeterminado', toggle: true, active: getState().prefs.chatDefaultFolderId === f.folderId,
        isActive: () => getState().prefs.chatDefaultFolderId === f.folderId, onClick: () => setPref('chatDefaultFolderId', getState().prefs.chatDefaultFolderId === f.folderId ? null : f.folderId) }] })
    const projects: MenuItem[] = getState().projects.map(p => ({ icon: 'projects', label: p.name, find: true, disabled: true }))
    const listed = projects.length && visible.length ? [...projects, { sep: true }, ...visible.map(folderItem)] : [...visible.map(folderItem), ...projects]
    return [{ search: true, label: 'Buscar proyectos' }, ...listed, ...(listed.length ? [{ sep: true }] : []),
      { icon: 'plus', label: 'Nuevo proyecto', disabled: true }, { icon: 'folderPlus', label: 'Agregar carpeta', onClick: addChatFolder }]
  }
  const projMenu = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const anchor = e.currentTarget
    if (piChat) {
      if (busy) return
      const items = await chatFolderItems()
      if (anchor.isConnected) trig(anchor, items, 260)
      return
    }
    trig(anchor, [{ search: true, label: 'Buscar' }, ...getState().projects.map(p => ({ icon: 'projects', label: p.name, find: true, checked: src.projectId === p.id, onClick: () => put({ projectId: p.id }) })), { sep: true }, { icon: 'plus', label: 'Nuevo proyecto', onClick: () => openModal({ k: 'newProject' }) }, { icon: 'folderPlus', label: 'Agregar carpeta', onClick: async () => { const selected = await pickLocalFolder(); if (selected) await chooseFolders([...new Set([...selectedIds, selected.selection.folderId])]) } }], 254)
  }
  return <>
    <div className={'composer' + (col ? ' col' : '')}
      onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'u') {
          event.preventDefault()
          pickFiles()
        }
      }}
      onDragOver={event => {
        if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault()
      }}
      onDrop={event => {
        if (!event.dataTransfer.files.length) return
        event.preventDefault()
        addFiles(Array.from(event.dataTransfer.files))
      }}
      onPaste={event => {
        const clipboard = event.clipboardData
        const listed = Array.from(clipboard.files).filter(file => file.type.startsWith('image/'))
        const images = listed.length ? listed : Array.from(clipboard.items).flatMap(item => {
          const file = item.kind === 'file' && item.type.startsWith('image/') ? item.getAsFile() : null
          return file ? [file] : []
        })
        if (!images.length) { pasteLongText(event, clipboard.getData('text/plain')); return }
        if (!clipboard.getData('text/plain')) event.preventDefault()
        addFiles(images)
      }}>
      <input ref={picker} type="file" multiple hidden onChange={event => {
        addFiles(Array.from(event.currentTarget.files ?? []))
        event.currentTarget.value = ''
      }} />
      {slash && <div className="menu" style={{ position: 'absolute', bottom: 'calc(100% + 6px)', left: 0, width: 300 }}>{SLASH.filter(s => s[0].startsWith(draft)).map(s => <button key={s[0]} className="mi" onClick={() => setDraft(s[0] + ' ')}><b>{s[0]}</b><span className="gray" style={{ color: 'var(--muted)' }}>{s[1]}</span></button>)}</div>}
      {files.length > 0 && <div className="atts">{files.map(f => {
        const remove = () => setFiles(current => current.filter(attachment => attachment.id !== f.id))
        if (onAttachmentSubmit && !f.url) return <DocumentCard key={f.id} name={f.name} variant="composer"
          lines={f.text === undefined ? undefined : lineCount(f.text)} onOpen={opener => openFile(f, opener)} onRemove={remove} />
        return <span key={f.id} className={f.url ? 'att img' : 'att'}>{f.url
          ? onAttachmentSubmit ? <button type="button" className="att-open" aria-label={'Abrir vista previa de ' + f.name} title={f.name}
            onClick={event => openFile(f, event.currentTarget)}><img src={f.url} alt={f.name} /></button> : <img src={f.url} alt={f.name} />
          : <><Icon n="file" s={13} />{f.name}</>}<button className="att-x" aria-label={'Quitar ' + f.name} onClick={remove}><Icon n="x" s={12} /></button></span>
      })}</div>}
      {!home && !col && <span className="lplus"><button className="ib" data-tip="Adjuntar" data-kbd="Ctrl+U" onClick={attach}><Icon n="plus" s={16} /></button></span>}
      <textarea ref={ta} rows={1} value={draft} autoFocus placeholder={placeholder} aria-label="Mensaje" onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} />
      <div className="comp-act">
        {(home || col) && <button className="ib" data-tip="Adjuntar" data-kbd="Ctrl+U" onClick={attach}><Icon n="plus" s={16} /></button>}<div className="sp" />
        {has ? <><button className="ib" data-tip="Modo de voz" aria-disabled={piRuntime || undefined}><Wave /></button>{mic}{chev}</> : kind === 'code' ? <>{mic}<button className="ib" data-tip="Modo de voz" aria-disabled={piRuntime || undefined} onClick={piRuntime ? undefined : () => toast('Modo de voz simulado')}><Wave /></button>{chev}</> : <>{mic}{chev}<button className="ib" data-tip="Modo de voz" aria-disabled={piRuntime || undefined} onClick={piRuntime ? undefined : () => toast('Modo de voz simulado')}><Wave /></button></>}
        {busy ? <button className="send stop" aria-label="Detener" onClick={() => conv && stop(conv.id)}><Icon n="stop" s={13} /></button>
          : has && <button className="send" aria-label="Enviar" onClick={submit}><Icon n="send" s={16} /></button>}
      </div>
    </div>
    {home && (kind === 'code' ? <div className="selrow code-selectors">
      <button className="sel" onClick={envMenu} title={folderWarning}><Icon n={startsFromScratch ? 'edit' : selectedWorkspace ? 'cube' : 'folder'} s={16} />{startsFromScratch ? 'Empezar desde cero' : envLabel}{folderWarning && <span data-folder-warning role="status" aria-label={folderWarning} title={folderWarning} style={{ display: 'inline-flex', color: 'var(--red)' }}><Icon n="warn" s={14} /></span>}<Icon n="chevD" s={13} /></button>
      <button className="sel" onClick={whereMenu}><Icon n={src.where === 'Nube' ? 'cloud' : worktreeChoice.on ? 'worktree' : 'laptop'} s={16} />{worktreeChoice.on ? 'Worktree' : src.where ?? 'Local'}<Icon n="chevD" s={13} /></button><div className="sp" />
      <ModelSelector className="sel model-select" model={model} effort={effort} onChange={put} />
      <ModeChip mode={codePermissionMode(perm)} onClear={() => { if (conv) updateConv(conv.id, { perm: 'Automático' }); else put({ perm: 'Automático' }); setPref('codePermission', 'Automático') }} /></div>
      : <div className="selrow">
        <button className="sel plain" onClick={projMenu} title={folderWarning ?? src.folder}>{proj ?? (piChat && selectedIds.length ? `${middleEllipsis(src.folder?.split(/[\\/]/).pop() ?? 'Carpeta')}${selectedIds.length > 1 ? ' +' + (selectedIds.length - 1) : ''}` : selectedIds.length > 1 ? `${selectedIds.length} carpetas` : src.folder ? middleEllipsis(src.folder.split('\\').pop() ?? '') : 'Proyecto o carpeta')}{folderWarning && <span data-folder-warning role="status" aria-label={folderWarning} title={folderWarning} style={{ display: 'inline-flex', color: 'var(--red)' }}><Icon n="warn" s={14} /></span>}<Icon n="chevD" s={13} /></button><div className="sp" />
        <ModelSelector className="sel model-select" model={model} effort={effort} onChange={put} />
        <ChatModeSelector mode={chatPermissionMode(perm)} onChange={next => put({ perm: next })} /></div>)}
  </>
}
