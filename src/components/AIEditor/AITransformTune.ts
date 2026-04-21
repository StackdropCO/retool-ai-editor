import type { BlockAPI, BlockTune } from '@editorjs/editorjs'

// Derived from TRANSFORMS below. Add a row and the union widens
// automatically, keeping menu data and downstream switch statements
// in sync from one source.
export type TransformType = (typeof TRANSFORMS)[number]['type']

// Callback the editor wrapper passes in (see index.tsx).
// blockId: targets the right block when the response comes back.
// content: text we're transforming, feeds the LLM.
// type:    tells Retool which prompt to pick.
export type OnTransformFn = (blockId: string, content: string, type: TransformType) => void

// Menu items for the per-block tune menu. Icons are inline HTML strings
// because Editor.js paints them raw, not as React nodes. `as const` locks
// the literal types so the union above can read them back.
const TRANSFORMS = [
  {
    title: 'Summarize',
    type: 'summarize',
    icon: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="21" y1="10" x2="3" y2="10"/><line x1="21" y1="6" x2="3" y2="6"/><line x1="14" y1="14" x2="3" y2="14"/><line x1="14" y1="18" x2="3" y2="18"/></svg>',
  },
  {
    title: 'Rewrite',
    type: 'rewrite',
    icon: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
  },
] as const

// Block Tune: hooks into the per-block settings (the gear icon that
// appears when you hover a block). Tunes modify existing blocks; they
// don't create new ones. Compare with AIAction, which is a Block Tool.
//
// `implements BlockTune` is a TypeScript contract: the compiler checks
// this class matches the shape BlockTune describes (mainly a render()
// method). No code is inherited; it's a type-level promise, not
// `extends`. If you misspell `render` or return the wrong shape, the
// compiler catches it before Editor.js ever sees the class.
export class AITransformTune implements BlockTune {
  // Static getter: lives on the class itself, not instances. Editor.js
  // reads `AITransformTune.isTune` before construction to decide
  // whether to register this as a tune (gear menu) or a tool (+ menu).
  static get isTune() {
    return true
  }

  // `private` blocks outside code from touching these fields. They
  // hold per-instance state; Editor.js creates one instance per block
  // on the page.
  private block: BlockAPI
  private onTransform: OnTransformFn

  // Editor.js instantiates with { api, block, config, data, ... }.
  // `block` is the API for this specific block (id, save, etc.).
  // `config` is whatever we passed when registering the tune in
  // index.tsx; here it carries the callback up to the React wrapper.
  constructor({ block, config }: { block: BlockAPI; config: { onTransform: OnTransformFn } }) {
    this.block = block
    this.onTransform = config.onTransform
  }

  // One row per transform. We return { title, icon, onActivate }
  // and Editor.js paints the menu chrome itself.
  render() {
    return TRANSFORMS.map(({ title, type, icon }) => ({
      title,
      icon,
      // block.save() flushes current editable text into the block's
      // canonical data shape. Typing doesn't write to state synchronously,
      // so skipping save() gives you stale content. Once we have the text,
      // we hand it up; the wrapper sets Retool state and fires the query.
      onActivate: async () => {
        const { data } = await this.block.save() ?? {}
        const text = (data as { text?: string })?.text ?? ''
        this.onTransform(this.block.id, text, type)
      },
    }))
  }
}
