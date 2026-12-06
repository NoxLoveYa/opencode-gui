/**
 * A parent session wakes (busy) while a status snapshot started before the wake
 * is still in flight. The snapshot cannot name the parent, and applying it
 * unchanged took the parent's running mark off the sidebar while the chat, which
 * reads the directory store, still showed the turn.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { create, type StoreApi } from "zustand"
import type { SessionStatus } from "@/lib/opencode/model"
import type { SyncEvent } from "@/lib/opencode/events"
import { INITIAL_STATE } from "../types"
import type { DirectoryStore } from "../child-store"

type StatusSnapshot = Record<string, SessionStatus>

let respond: () => Promise<StatusSnapshot | null> = () => Promise.resolve({})

mock.module("@/lib/opencode/client", () => ({
  opencodeClient: {
    getSdkClient: () => ({}),
    getActiveSessionStatuses: mock(() => respond()),
  },
}))

mock.module("@/lib/runtime-switch", () => ({
  getRuntimeKey: () => "test-runtime",
}))

import { resyncDirectorySessionStatuses } from "../session-status-recovery"
import {
  applyGlobalSessionStatusEvents,
  replaceGlobalSessionStatusById,
  setSessionParentResolver,
  useGlobalSessionStatusStore,
} from "../global-session-status"

const DIRECTORY = "/repo"

const session = (id: string, parentID?: string) => ({
  id, directory: DIRECTORY, projectID: "project", title: id,
  time: { created: 1, updated: 1 }, cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  ...(parentID ? { parentID } : {}),
})

const createStore = (overrides: Partial<DirectoryStore> = {}): StoreApi<DirectoryStore> => create<DirectoryStore>()((set) => ({
  ...INITIAL_STATE,
  session: [session("parent"), session("child", "parent")],
  session_status: { child: { type: "busy" } },
  sessionStatusReady: true,
  ...overrides,
  patch: (partial) => set(partial),
  replace: (next) => set(next),
}))

const busy = (sessionID: string): SyncEvent => ({ type: "session.status", properties: { sessionID, status: { type: "busy" } } })
const idle = (sessionID: string): SyncEvent => ({ type: "session.status", properties: { sessionID, status: { type: "idle" } } })

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

describe("a status snapshot read while a parent session wakes", () => {
  beforeEach(() => {
    setSessionParentResolver((id) => (id === "child" ? "parent" : undefined))
    replaceGlobalSessionStatusById(new Map())
  })

  afterEach(() => {
    setSessionParentResolver(() => undefined)
    replaceGlobalSessionStatusById(new Map())
  })

  const running = (id: string) => useGlobalSessionStatusStore.getState().activeSessionIds.has(id)

  test("keeps the parent running when its busy event arrived after the server answered", async () => {
    const store = createStore()
    applyGlobalSessionStatusEvents(DIRECTORY, [busy("child")])

    const answer = deferred<StatusSnapshot | null>()
    respond = () => answer.promise
    // The child's last message completed, so the poll reads the active list for the child.
    const resync = resyncDirectorySessionStatuses(DIRECTORY, store, ["child"], "authoritative")

    // The child ends and the parent wakes while the read is still out.
    applyGlobalSessionStatusEvents(DIRECTORY, [idle("child"), busy("parent")])
    expect(running("parent")).toBe(true)

    // The server computed its answer before the parent woke: it lists nobody.
    answer.resolve({})
    await resync

    expect(running("parent")).toBe(true)
  })

  test("still settles a session whose idle event fell into a gap", async () => {
    const store = createStore()
    applyGlobalSessionStatusEvents(DIRECTORY, [busy("child")])
    respond = () => Promise.resolve({})

    await resyncDirectorySessionStatuses(DIRECTORY, store, ["child"], "authoritative")

    expect(running("child")).toBe(false)
  })

  test("does not bring back a session that settled while the read was out", async () => {
    const store = createStore()
    applyGlobalSessionStatusEvents(DIRECTORY, [busy("child")])

    const answer = deferred<StatusSnapshot | null>()
    respond = () => answer.promise
    const resync = resyncDirectorySessionStatuses(DIRECTORY, store, ["child"], "authoritative")

    applyGlobalSessionStatusEvents(DIRECTORY, [idle("child")])
    answer.resolve({ child: { type: "busy" } })
    await resync

    expect(running("child")).toBe(false)
  })

  test("leaves a session running in another directory filed there", async () => {
    const store = createStore()
    const answer = deferred<StatusSnapshot | null>()
    respond = () => answer.promise
    const resync = resyncDirectorySessionStatuses(DIRECTORY, store, ["child"], "authoritative")

    applyGlobalSessionStatusEvents("/other", [busy("elsewhere")])
    answer.resolve({})
    await resync

    const filed = () => useGlobalSessionStatusStore.getState().statusById.get("elsewhere")
    expect(filed()).toEqual({ status: { type: "busy" }, directory: "/other" })

    // The next resync of this directory does not own the session, so it keeps it.
    respond = () => Promise.resolve({})
    await resyncDirectorySessionStatuses(DIRECTORY, store, ["child"], "authoritative")
    expect(running("elsewhere")).toBe(true)
    expect(filed()?.directory).toBe("/other")
  })

  test("settles the directory store when only the global index was written during the read", async () => {
    // The gap reconcile and the boot seed write the global index alone.
    const store = createStore({
      session_status: { parent: { type: "busy" } },
      sessionStatusInvalidated: { parent: true },
    })
    applyGlobalSessionStatusEvents(DIRECTORY, [busy("parent")])
    const answer = deferred<StatusSnapshot | null>()
    respond = () => answer.promise
    const resync = resyncDirectorySessionStatuses(DIRECTORY, store, ["parent"], "authoritative")

    applyGlobalSessionStatusEvents(DIRECTORY, [idle("parent")])
    answer.resolve({})
    await resync

    expect(store.getState().session_status?.parent).toEqual({ type: "idle" })
    expect(store.getState().sessionStatusInvalidated?.parent).toBeUndefined()
  })

  test("an overlapping resync of one session does not hold back the others in the directory store", async () => {
    const store = createStore({ session_status: { parent: { type: "busy" }, child: { type: "busy" } } })
    applyGlobalSessionStatusEvents(DIRECTORY, [busy("parent"), busy("child")])
    const answers = [deferred<StatusSnapshot | null>(), deferred<StatusSnapshot | null>()]
    respond = () => answers.shift()!.promise
    const read = (ids: string[]) => resyncDirectorySessionStatuses(DIRECTORY, store, ids, "authoritative")
    const first = answers[0]
    const second = answers[1]

    // A materialization of the child starts its read first, the directory's resync second.
    const materialization = read(["child"])
    const resync = read(["parent", "child"])
    first.resolve({ parent: { type: "busy" }, child: { type: "busy" } })
    await materialization
    second.resolve({})
    await resync

    expect(store.getState().session_status?.parent).toEqual({ type: "idle" })
  })

  test("keeps the newer read's answer over an older read that landed meanwhile", async () => {
    applyGlobalSessionStatusEvents(DIRECTORY, [busy("parent")])
    const store = createStore({ session_status: { parent: { type: "busy" } } })
    const answers = [deferred<StatusSnapshot | null>(), deferred<StatusSnapshot | null>()]
    respond = () => answers.shift()!.promise
    const first = answers[0]
    const second = answers[1]

    const older = resyncDirectorySessionStatuses(DIRECTORY, store, ["child"], "authoritative")
    const newer = resyncDirectorySessionStatuses(DIRECTORY, store, ["parent"], "authoritative")
    // The older read's answer still lists the parent, and lands after the newer read began.
    first.resolve({ parent: { type: "busy" } })
    await older
    second.resolve({})
    await newer

    expect(running("parent")).toBe(false)
  })
})
