import { JSDOM } from 'jsdom'

export const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://console.example.org',
  pretendToBeVisual: true
})
for (const name of [
  'window',
  'document',
  'customElements',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLMediaElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'HTMLFormElement',
  'HTMLFieldSetElement',
  'HTMLLabelElement',
  'HTMLAnchorElement',
  'HTMLIFrameElement',
  'HTMLSlotElement',
  'SVGElement',
  'Event',
  'EventTarget',
  'CustomEvent',
  'KeyboardEvent',
  'MouseEvent',
  'InputEvent',
  'FocusEvent',
  'MutationObserver',
  'DOMRect',
  'Document',
  'DocumentFragment',
  'ShadowRoot',
  'Text',
  'Comment',
  'AbortController',
  'AbortSignal'
]) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: dom.window[name as keyof typeof dom.window]
  })
}
for (const name of [
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame'
] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: dom.window[name].bind(dom.window)
  })
}
Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} })
Object.assign(Element.prototype, {
  getAnimations: () => [],
  scrollIntoView() {},
  checkVisibility: () => true
})
Object.defineProperty(globalThis, 'ResizeObserver', {
  configurable: true,
  value: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

declare global {
  var __UI_SDK_STRICT__: boolean | undefined
}
globalThis.__UI_SDK_STRICT__ = true
