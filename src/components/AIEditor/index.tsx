import React, { useEffect, useRef, type FC } from 'react'
import { Retool } from '@tryretool/custom-component-support'
import EditorJS, { type OutputData, type BlockToolConstructable } from '@editorjs/editorjs'
import Header from '@editorjs/header'
import List from '@editorjs/list'
import { AITransformTune, type OnTransformFn } from './AITransformTune'
import { AIAction, type OnInsertDraftFn } from './AIAction'
import styles from './AIEditor.module.css'

// How long we wait after the last keystroke before syncing editor JSON
// back to Retool. Without this, every character would push state and
// re-render anything bound to editorData.
const DEBOUNCE_MS = 400

// FC = React.FunctionComponent. Just a typed function component with
// no props; this component gets all its input through Retool state.
export const AIEditor: FC = () => {
  // Sets the default size when someone drags this onto the Retool
  // canvas. Width is in grid units; height is in rows.
  Retool.useComponentSettings({ defaultWidth: 6, defaultHeight: 40 })

  // ── Output state (component → Retool) ──
  // Each useStateXxx hook registers a property on the component that
  // the Retool app can read. The setter writes to that property. The
  // `inspector` field controls the right-panel UI: 'text' renders an
  // input, 'hidden' keeps the field internal.
  const [, setEditorData] = Retool.useStateObject({
    name: 'editorData',
    inspector: 'text',
    initialValue: { blocks: [], time: 0, version: '' },
  })
  // The four transform fields below are hidden from the inspector
  // because they're internal wiring. The user's Retool app reads them
  // via {{ AIEditor1.transformType }} etc., not through the inspector.
  const [, setTransformBlockContent] = Retool.useStateString({
    name: 'transformBlockContent',
    inspector: 'hidden',
  })
  const [, setTransformType] = Retool.useStateString({
    name: 'transformType',
    inspector: 'hidden',
  })
  const [transformBlockId, setTransformBlockId] = Retool.useStateString({
    name: 'transformBlockId',
    inspector: 'hidden',
  })
  const [, setTransformScope] = Retool.useStateString({
    name: 'transformScope',
    inspector: 'hidden',
  })

  // ── Input state (Retool → component) ──
  // Same hooks, but we read the value instead of setting it. The user
  // binds these in the inspector to a query result or a toggle.
  const [transformResponse] = Retool.useStateString({
    name: 'transformResponse',
    inspector: 'text',
    label: 'Transform response',
    description: 'Bind to your LLM transform query result.',
  })
  const [readOnly] = Retool.useStateBoolean({
    name: 'readOnly',
    inspector: 'checkbox',
    label: 'Read only',
  })

  // ── Events ──
  // Retool events carry no payload. The pattern is: set state first,
  // then fire. Event handlers in the user's Retool app read the state
  // to get the data.
  const aiTransformRequest = Retool.useEventCallback({ name: 'aiTransformRequest' })
  const editorChange = Retool.useEventCallback({ name: 'editorChange' })

  // ── Refs ──
  // holderRef: where Editor.js mounts its DOM.
  // editorInstance: the EditorJS instance so we can call its API later.
  // debounceTimer: active debounce timer for onChange syncing.
  // lastTransformResponse: guards against re-running the response
  //   effect when transformResponse hasn't actually changed (React
  //   re-renders can fire the effect with the same value).
  // pendingInsertRef: tracks the placeholder block id for in-flight
  //   draft inserts, so we know whether the next response should
  //   replace one block or expand into many.
  const holderRef = useRef<HTMLDivElement>(null)
  const editorInstance = useRef<EditorJS | null>(null)
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastTransformResponse = useRef<string | null>(null)
  const pendingInsertRef = useRef<string | null>(null)

  // Editor.js captures its tool config ONCE at construction. Any
  // function passed in `config` is locked to that render's closure.
  // To keep calls reaching the latest setters and event callbacks, we
  // store handlers in a ref and reassign them on every render. The
  // tool config then reads `handlersRef.current.xxx` at call time.
  type Handlers = {
    onTransform: OnTransformFn
    onInsertDraft: OnInsertDraftFn
    onSync: (data: OutputData) => void
  }
  const handlersRef = useRef<Handlers>({
    onTransform: () => {},
    onInsertDraft: () => {},
    onSync: () => {},
  })

  // Runs on every render. Reassigning is cheap and guarantees we're
  // pointing at this render's closures (fresh setters, fresh event
  // callbacks).
  handlersRef.current.onTransform = (blockId, content, type) => {
    // Order matters: set every state field, then fire the event.
    // Retool batches these and the handler reads the committed values.
    setTransformScope('block')
    setTransformBlockContent(content)
    setTransformType(type)
    setTransformBlockId(blockId)
    aiTransformRequest()
  }
  handlersRef.current.onInsertDraft = (blockId) => {
    // Remember the placeholder id so the response effect knows to
    // replace this block (rather than update-in-place).
    pendingInsertRef.current = blockId
    setTransformScope('insert')
    setTransformType('draft')
    setTransformBlockId(blockId)
    setTransformBlockContent('')
    aiTransformRequest()
  }
  handlersRef.current.onSync = (data) => {
    // Editor.js's OutputData isn't typed as Retool's SerializableObject,
    // but the shape is JSON-compatible, so a cast is safe.
    setEditorData(data as unknown as Retool.SerializableObject)
    editorChange()
  }

  // ── Editor initialization ──
  // Empty dep array: run once on mount. The guard on editorInstance
  // protects against React 18 strict mode double-invoking effects in
  // dev, which would otherwise mount two editors on top of each other.
  useEffect(() => {
    if (!holderRef.current || editorInstance.current) return

    const editor = new EditorJS({
      holder: holderRef.current,
      tools: {
        // The `as unknown as BlockToolConstructable` casts sidestep
        // loose typing in the @editorjs/* packages. The classes work
        // fine at runtime; TypeScript just can't verify the shape.
        header: { class: Header as unknown as BlockToolConstructable, inlineToolbar: true },
        list: { class: List as unknown as BlockToolConstructable, inlineToolbar: true },
        // Our tune and tool. `config` is whatever shape we want; the
        // tune/tool class destructures it in its constructor. We wrap
        // the handler in an arrow so the ref lookup happens at call
        // time, not at init time.
        aiTransform: {
          class: AITransformTune as unknown as BlockToolConstructable,
          config: {
            onTransform: (...args: Parameters<OnTransformFn>) =>
              handlersRef.current.onTransform(...args),
          },
        },
        aiAction: {
          class: AIAction as unknown as BlockToolConstructable,
          config: {
            onInsertDraft: (id: string) => handlersRef.current.onInsertDraft(id),
          },
        },
      },
      // Tunes are registered under `tools` but also listed here to
      // tell Editor.js to apply them to every block.
      tunes: ['aiTransform'],
      placeholder: 'Start writing…',
      onChange: async (api) => {
        // Debounce: clear the previous timer, schedule a fresh save.
        // api.saver.save() serializes the whole doc; we push that JSON
        // up to Retool through onSync.
        if (debounceTimer.current) clearTimeout(debounceTimer.current)
        debounceTimer.current = setTimeout(async () => {
          handlersRef.current.onSync(await api.saver.save())
        }, DEBOUNCE_MS)
      },
    })

    editorInstance.current = editor

    // Cleanup runs on unmount. Without destroy(), Editor.js leaks
    // listeners and the holder div keeps a dangling reference.
    // `new EditorJS(...)` returns before init finishes; methods like
    // destroy are bolted on once `isReady` resolves. If Retool's dev
    // hot-reload (or strict mode) unmounts us mid-init, calling
    // destroy() directly throws "editor.destroy is not a function".
    // Gating on isReady guarantees destroy exists; the catch swallows
    // init failures (e.g., the holder was already removed) so we
    // don't swap one error for another.
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current)
      editor.isReady
        .then(() => editor.destroy())
        .catch(() => {})
      editorInstance.current = null
    }
  }, [])

  // ── Handle AI transform response ─-
  // Fires whenever Retool writes a new transformResponse. Two paths:
  // 1) If a draft insert is pending, split on blank lines and replace
  //    the placeholder with one paragraph block per chunk.
  // 2) Otherwise, update the targeted block's text in place.
  useEffect(() => {
    // The same value triggering the effect twice is common in React
    // (other deps change, or strict mode). Bail if we already applied
    // this exact response.
    if (!transformResponse || transformResponse === lastTransformResponse.current) return
    lastTransformResponse.current = transformResponse

    const editor = editorInstance.current
    if (!editor) return

    const placeholderId = pendingInsertRef.current
    if (placeholderId) {
      pendingInsertRef.current = null
      // Split on one-or-more blank lines so \n\n, \n   \n, and \n\n\n
      // all produce the same paragraph boundaries.
      const paragraphs = transformResponse.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean)
      const index = editor.blocks.getBlockIndex(placeholderId)
      // Block already gone (user deleted it while we waited). Nothing
      // to replace; skip silently.
      if (index < 0) return
      editor.blocks.delete(index)
      // Insert each paragraph at the placeholder's original position,
      // then one slot further for each subsequent chunk.
      paragraphs.forEach((text, i) => {
        editor.blocks.insert('paragraph', { text }, undefined, index + i, false)
      })
      return
    }

    if (transformBlockId) {
      // Update-in-place for block-scope transforms (summarize, rewrite).
      // Passing the block id means we don't need to track an index.
      editor.blocks.update(transformBlockId, { text: transformResponse })
    }
  }, [transformResponse, transformBlockId])

  // ── Handle read-only toggle ──
  // Editor.js exposes readOnly.toggle(bool). The optional chain covers
  // older versions that didn't expose the module.
  useEffect(() => {
    const editor = editorInstance.current
    if (!editor) return
    editor.readOnly?.toggle(!!readOnly)
  }, [readOnly])

  // The editor renders into holderRef. The container div gives us a
  // place to apply module-scoped CSS and a read-only visual state.
  return (
    <div className={`${styles.container} ${readOnly ? styles.readOnly : ''}`}>
      <div ref={holderRef} />
    </div>
  )
}
