import type { SessionManager } from '@earendil-works/pi-coding-agent'
import type { Model, Api } from '@earendil-works/pi-ai/compat'
import { modelRoute } from './chat-attachments'
import type { WorkspaceFolderScope } from './workspaces'

const entryType = 'cas.execution.context-destination'
export const hasProtectedContext = (manager: SessionManager, leaf?: string) => manager.getBranch(leaf).some(entry => entry.type === 'custom' && entry.customType === entryType || entry.type === 'message' && entry.message.role === 'toolResult')

/** Main-owned, per-send authorization. Pi stores only the destination and scope references. */
export function contextDestination(scopes: readonly WorkspaceFolderScope[], sessionId: string, stillActive: () => void, allowUnmarkedChat = false) {
  const roots = scopes.map(scope => scope.root.folderId).sort()
  let generation = 0
  let grant: { manager: SessionManager; route: string } | undefined
  const verify = async () => {
    stillActive()
    await Promise.all(scopes.map(scope => scope.verify()))
    stillActive()
  }
  function checkHistory(manager: SessionManager, route: string) {
    let marked = false
    for (const entry of manager.getBranch()) {
      if (entry.type === 'custom' && entry.customType === entryType) {
        const data = entry.data as { route?: unknown; roots?: unknown } | undefined
        if (data?.route !== route || !Array.isArray(data.roots) || !data.roots.length || !data.roots.every(id => typeof id === 'string' && roots.includes(id))) {
          throw new Error('El historial contiene contexto de otro destino o de carpetas fuera de la selección. Iniciá una sesión nueva.')
        }
        marked = true
      } else if ((entry.type === 'message' || entry.type === 'compaction') && !marked && (!allowUnmarkedChat || entry.type === 'compaction' || entry.message.role === 'toolResult')) {
        throw new Error('No se puede verificar el destino del contexto anterior. Iniciá una sesión nueva.')
      }
    }
  }
  async function assertDestination(model: Model<Api>) {
    const current = grant
    if (!current || current.route !== modelRoute(model)) throw new Error('El envío de contexto no está autorizado para este destino.')
    await verify()
    if (grant !== current) throw new Error('La autorización de envío dejó de estar vigente.')
    checkHistory(current.manager, current.route)
  }
  return {
    /** Called only by Main when handling an explicit Send, after resolving the model through ModelRuntime. */
    async authorizeSend(manager: SessionManager, model: Model<Api>) {
      const attempt = ++generation
      grant = undefined
      if (manager.getSessionId() !== sessionId || !roots.length || !model.provider || !model.baseUrl) throw new Error('Destino o sesión no válidos.')
      const route = modelRoute(model)
      await verify()
      if (attempt !== generation) throw new Error('La autorización de envío dejó de estar vigente.')
      checkHistory(manager, route)
      manager.appendCustomEntry(entryType, { route, roots })
      grant = { manager, route }
    },
    /** Gate each native Pi provider call, including follow-up calls with tool results. */
    assertDestination,
    guardStream<Args extends unknown[], Result>(stream: (model: Model<Api>, ...args: Args) => Result) {
      return async (model: Model<Api>, ...args: Args): Promise<Awaited<Result>> => {
        await assertDestination(model)
        return await stream(model, ...args)
      }
    },
    finishSend() { generation++; grant = undefined },
  }
}
