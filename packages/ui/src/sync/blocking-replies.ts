import { savePermissionDraft } from "@/components/chat/permissionDrafts"
import { opencodeClient } from "@/lib/opencode/client"
import { captureRuntimeInstance, getRuntimeKey } from "@/lib/runtime-switch"
import { isPermissionRequestNotFoundError, isRequestSettledError } from "./form-request-error"
import { settleBlockingRequest } from "./global-blocking-requests"

export function captureReplyRuntime() {
  const isCurrentRuntime = captureRuntimeInstance()
  const assertRuntimeCurrent = () => {
    if (!isCurrentRuntime()) throw new Error("The reply was cancelled because the runtime changed.")
  }
  return { isCurrentRuntime, assertRuntimeCurrent }
}

type PermissionReplySources = {
  waitForConnection: () => Promise<void>
  resolveDirectory: (sessionId: string, requestId: string) => Promise<string | undefined>
  removeRequest: (sessionId: string, requestId: string) => void
}

export function createPermissionReplies({ waitForConnection, resolveDirectory, removeRequest }: PermissionReplySources) {
  const send = async (
    failure: string,
    sessionId: string,
    requestId: string,
    response: "once" | "always" | "reject",
    directoryOverride?: string,
    message?: string,
  ): Promise<void> => {
    const { isCurrentRuntime, assertRuntimeCurrent } = captureReplyRuntime()
    await waitForConnection()
    assertRuntimeCurrent()
    const directory = directoryOverride || (await resolveDirectory(sessionId, requestId))
    assertRuntimeCurrent()
    try {
      const feedback = response === "reject" ? message?.trim() || undefined : undefined
      if (await opencodeClient.replyToPermission(sessionId, requestId, response, { directory, message: feedback }) !== true) {
        throw new Error(failure)
      }
      if (isCurrentRuntime()) savePermissionDraft(getRuntimeKey(), sessionId, requestId, "")
    } catch (error) {
      if (!isCurrentRuntime()) throw error
      if (isPermissionRequestNotFoundError(error)) {
        removeRequest(sessionId, requestId)
        savePermissionDraft(getRuntimeKey(), sessionId, requestId, "")
      }
      if (error instanceof Error && isRequestSettledError(error)) settleBlockingRequest("permissions", sessionId, requestId)
      throw error
    }
  }

  return {
    respondToPermission: (
      sessionId: string,
      requestId: string,
      response: "once" | "always" | "reject",
      directoryOverride?: string,
      message?: string,
    ): Promise<void> => send("Permission reply failed", sessionId, requestId, response, directoryOverride, message),
    dismissPermission: (sessionId: string, requestId: string): Promise<void> => (
      send("Permission dismissal failed", sessionId, requestId, "reject")
    ),
  }
}
