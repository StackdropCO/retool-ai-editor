import type { BlockAPI, BlockTool, ToolboxConfig } from '@editorjs/editorjs'
import styles from './AIEditor.module.css'

// Callback the editor wrapper passes in (see index.tsx). Only blockId
// because the placeholder has no content to forward; the LLM response
// will replace this block entirely.
export type OnInsertDraftFn = (blockId: string) => void

const TOOLBOX_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>'

// Block Tool: adds a "Draft reply" entry to the slash (+) menu. Tools
// create new blocks; tunes modify existing ones. Compare with
// AITransformTune, which is a tune.
//
// `implements BlockTool` is a TypeScript contract: the compiler checks
// this class matches the shape BlockTool describes (render, save, and
// friends). No code is inherited; it's a type-level promise, not
// `extends`. Misspell a required method and the compiler catches it
// before Editor.js ever runs the class.
export class AIAction implements BlockTool {
  // Static getter: lives on the class, not instances. Editor.js reads
  // `AIAction.isReadOnlySupported` before construction. Without this
  // flag, toggling the editor to read-only would strip the placeholder;
  // declaring support keeps drafts visible through the mode switch.
  static get isReadOnlySupported() {
    return true
  }

  // Another static getter Editor.js reads at registration time to build
  // the + menu. `title` shows in the list; `icon` renders next to it.
  static get toolbox(): ToolboxConfig {
    return { title: 'Draft reply', icon: TOOLBOX_ICON }
  }

  // `private` blocks outside code from touching these fields. They
  // hold per-instance state; Editor.js creates one instance per block
  // the user inserts from the + menu.
  private block: BlockAPI
  private onInsertDraft: OnInsertDraftFn

  // Same constructor shape as the tune. Editor.js passes
  // { api, block, config, data, readOnly, ... }; we pull the two we
  // need. `config` is whatever we set when registering the tool in
  // index.tsx, which is how the callback reaches the React wrapper.
  constructor({
    block,
    config,
  }: {
    block: BlockAPI
    config: { onInsertDraft: OnInsertDraftFn }
  }) {
    this.block = block
    this.onInsertDraft = config.onInsertDraft
  }

  // Unlike the tune's render() (which returns menu data), a tool's
  // render() returns the actual DOM node for the block. contentEditable
  // is off so users can't type over the placeholder while we wait.
  render() {
    const wrapper = document.createElement('div')
    wrapper.className = styles.placeholder
    wrapper.contentEditable = 'false'
    wrapper.textContent = 'Drafting reply...'
    return wrapper
  }

  // Lifecycle hook. Fires after render() AND after the DOM lands in the
  // editor. Deleting the block we're still mounting would race Editor.js
  // and throw. queueMicrotask defers one tick so the mount settles first;
  // then the wrapper swaps this placeholder for the real paragraphs.
  rendered() {
    const { id } = this.block
    if (!id) return
    queueMicrotask(() => this.onInsertDraft(id))
  }

  // Nothing to persist. The placeholder is ephemeral; the LLM response
  // replaces it with real paragraphs, and those paragraphs are their own
  // blocks with their own state.
  save() {
    return {}
  }
}
