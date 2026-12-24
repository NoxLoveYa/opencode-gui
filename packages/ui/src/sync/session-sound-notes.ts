import type { Part } from "@/lib/opencode/model"
import type { SyncEvent } from "@/lib/opencode/events"
import { agentActivity, toolSoundOf } from "@/lib/sounds/agentActivity"
import { pendingInDirectoryStore, setReminderPendingChecker, setReminderViewChecker } from "@/lib/sounds/reminders"
import { soundSignals } from "@/lib/sounds/signals"
import { isSquadWorkerRecord, setSquadWorkerChecker } from "@/lib/sounds/squadWorkers"
import { setSubagentChecker } from "@/lib/sounds/turnEnd"
import { isBtwSession } from "@/lib/sessionBtwMetadata"
import { useGlobalSessionsStore } from "@/stores/useGlobalSessionsStore"
import type { ChildStoreManager } from "./child-store"
import type { DirectoryEventBatch } from "./directory-event-batch"
import { getDirectoryState } from "./sync-refs"
import { isSquadWorkerSession, isSubagentSession } from "./sync-request-notifications"
import { isViewedInCurrentSession } from "./viewed-sessions"

// A reminder for a request that waits for the user ends once the user sees its session.
setReminderViewChecker((directory, sessionId) => isViewedInCurrentSession(directory, sessionId))

// A complete directory store is authoritative for its permissions and forms: its reply
// and reconnect paths clear the ones the cross-directory index keeps after a lost event.
// Pages live only in the index, and a store still loading knows live requests only.
setReminderPendingChecker((request) => pendingInDirectoryStore(getDirectoryState(request.directory), request))

// A subagent's end sounds differently from a session's. A `/btw` side conversation is a fork the user talks to, so it ends like a main session.
setSubagentChecker((sessionId) => {
  const session = useGlobalSessionsStore.getState().entityById.get(sessionId)
  return Boolean(session?.parentID) && !isBtwSession(session)
})

setSquadWorkerChecker((sessionId) => isSquadWorkerRecord(useGlobalSessionsStore.getState().entityById.get(sessionId)))

/**
 * The "agent starts working" sounds. A turn begins at the status event OpenCode
 * stamps `live`; a main session then announces itself with its first output,
 * a subagent at once. Runs next to the streaming path, so a delta costs one
 * `Set` size read while no turn waits for its first output.
 */
export const noteAgentActivity = (
  payload: SyncEvent,
  directory: string,
  childStores: ChildStoreManager,
  batch?: DirectoryEventBatch,
): void => {
  switch (payload.type) {
    case "message.part.delta":
    case "message.tool.transition":
      agentActivity.outputSeen(payload.properties.sessionID, payload.properties.messageID)
      return
    case "session.status": {
      const { sessionID, turnStart } = payload.properties
      if (turnStart?.source !== "live") return
      if (soundSignals.turnStartsWanted() && isSquadWorkerSession(sessionID, directory, childStores, batch)) return
      agentActivity.turnStarted(sessionID, { isSubagent: () => isSubagentSession(sessionID, directory, childStores, batch) })
      return
    }
  }
}

/**
 * Tool ticks and file edit sounds belong to the session the user is looking at;
 * background sessions would make constant noise. Only live tool transitions
 * count, never a snapshot of a part.
 */
export const noteToolSound = (directory: string, previous: Part | undefined, next: Part): void => {
  if (!soundSignals.toolSoundsWanted()) return
  const sound = toolSoundOf(previous, next)
  if (!sound || !isViewedInCurrentSession(directory, next.sessionID)) return
  if (sound === "toolTick") soundSignals.toolStarted()
  else soundSignals.fileEdited()
}
