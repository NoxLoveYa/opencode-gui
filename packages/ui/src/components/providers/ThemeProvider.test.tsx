import React, { act } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { ThemeProvider } from './ThemeProvider';
import { useUIStore } from '@/stores/useUIStore';
import { claimZoomCommands } from '@/lib/zoomCommands';

test('zoom works without App menu listeners and routes by focused content', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom, document: dom.document, navigator: dom.navigator,
    Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node,
    Event: dom.Event, CustomEvent: dom.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import('react-dom/client');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  useUIStore.setState({ fontSize: 100, terminalFontSize: 14, editorFontSize: 13 });
  const zoom = (action: string) => window.dispatchEvent(new CustomEvent('openchamber:zoom', { detail: action }));
  try {
    await act(async () => root.render(<ThemeProvider><input aria-label="composer" /></ThemeProvider>));
    await act(async () => { zoom('zoom-in'); zoom('zoom-in'); });
    expect(useUIStore.getState().fontSize).toBe(120);
    expect(document.documentElement.style.fontSize).toBe('120%');

    const terminal = document.createElement('input');
    terminal.dataset.terminalOwner = 'test-terminal';
    container.append(terminal);
    terminal.focus();
    await act(async () => zoom('zoom-in'));
    expect(useUIStore.getState().terminalFontSize).toBe(15);
    expect(useUIStore.getState().fontSize).toBe(120);
    await act(async () => zoom('zoom-reset'));
    expect(useUIStore.getState().terminalFontSize).toBe(14);
    useUIStore.setState({ terminalFontSize: 32 });
    await act(async () => zoom('zoom-in'));
    expect(useUIStore.getState().terminalFontSize).toBe(32);
    await act(async () => zoom('zoom-out'));
    expect(useUIStore.getState().terminalFontSize).toBe(31);

    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    const editorInput = document.createElement('textarea');
    editor.append(editorInput);
    container.append(editor);
    editorInput.focus();
    await act(async () => zoom('zoom-out'));
    expect(useUIStore.getState().editorFontSize).toBe(12);
    expect(useUIStore.getState().fontSize).toBe(120);

    const browser = document.createElement('webview');
    browser.tabIndex = 0;
    container.append(browser);
    browser.focus();
    expect(document.activeElement).toBe(browser);
    await act(async () => zoom('zoom-in'));
    expect(useUIStore.getState().fontSize).toBe(120);

    browser.blur();
    await act(async () => zoom('zoom-reset'));
    expect(useUIStore.getState().fontSize).toBe(100);
    expect(document.documentElement.style.fontSize).toBe('');
    const composer = document.createElement('div');
    composer.dataset.chatInput = 'true';
    composer.className = 'cm-editor';
    const composerInput = document.createElement('textarea');
    composer.append(composerInput);
    container.append(composer);
    composerInput.focus();
    await act(async () => zoom('zoom-in'));
    expect(useUIStore.getState().fontSize).toBe(110);
    expect(useUIStore.getState().editorFontSize).toBe(12);

    const pictureCommands: string[] = [];
    const release = claimZoomCommands((command) => { pictureCommands.push(command); });
    await act(async () => { zoom('zoom-in'); zoom('zoom-reset'); });
    release();
    expect(pictureCommands).toEqual(['zoom-in', 'zoom-reset']);
    expect(useUIStore.getState().fontSize).toBe(110);
    await act(async () => zoom('zoom-reset'));
    await act(async () => root.unmount());
    zoom('zoom-in');
    expect(useUIStore.getState().fontSize).toBe(100);
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    await dom.happyDOM.close();
  }
});

test('desktop ctrl+wheel zooms the UI font and leaves handled events alone', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom, document: dom.document, navigator: dom.navigator,
    Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node,
    Event: dom.Event, CustomEvent: dom.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  Object.assign(dom, { __OPENCHAMBER_ELECTRON__: { runtime: 'electron' } });
  const { createRoot } = await import('react-dom/client');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  useUIStore.setState({ fontSize: 100 });
  const wheel = (deltaY: number, ctrlKey = true, target: InstanceType<typeof dom.HTMLElement> = dom.document.body) => {
    const event = new dom.WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
    // happy-dom's WheelEvent drops the modifier flags from its init dict.
    Object.defineProperty(event, 'ctrlKey', { value: ctrlKey });
    target.dispatchEvent(event);
    return event;
  };
  try {
    await act(async () => root.render(<ThemeProvider><div /></ThemeProvider>));
    const zoomIn = wheel(-100);
    expect(zoomIn.defaultPrevented).toBe(true);
    expect(useUIStore.getState().fontSize).toBe(110);

    wheel(-100, false);
    expect(useUIStore.getState().fontSize).toBe(110);

    const handler = (event: Event) => event.preventDefault();
    document.body.addEventListener('wheel', handler);
    wheel(-100);
    document.body.removeEventListener('wheel', handler);
    expect(useUIStore.getState().fontSize).toBe(110);

    // Small trackpad-pinch deltas accumulate: 40px makes one step.
    wheel(-10); wheel(-10); wheel(-10);
    expect(useUIStore.getState().fontSize).toBe(110);
    wheel(-10);
    expect(useUIStore.getState().fontSize).toBe(120);

    // The wheel target picks the font, not the focused element.
    const editor = dom.document.createElement('div');
    editor.className = 'cm-editor';
    dom.document.body.append(editor);
    useUIStore.setState({ editorFontSize: 13 });
    wheel(-100, true, editor);
    expect(useUIStore.getState().editorFontSize).toBe(14);
    expect(useUIStore.getState().fontSize).toBe(120);
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    await dom.happyDOM.close();
  }
});
