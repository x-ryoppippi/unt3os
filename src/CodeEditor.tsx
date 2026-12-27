import { createEffect } from "solid-js";
import type { CodeArea } from "./highlights";

function supportsRanges(area: HTMLTextAreaElement): area is CodeArea {
  return "createValueRange" in area && typeof area.createValueRange === "function"
    && "highlights" in CSS && typeof Highlight === "function";
}

export function CodeEditor(props: {
  id?: string;
  label?: string;
  class?: string;
  wrap?: "off" | "soft";
  readonly?: boolean;
  language: string;
  inputRef?: (element: HTMLTextAreaElement) => void;
  value: string;
  onInput: (value: string) => void;
}) {
  let area!: HTMLTextAreaElement;
  createEffect(() => ({ text: props.value, language: props.language }), ({ text, language }) => {
    if (!text || !supportsRanges(area)) return;
    const target = area;
    let disposed = false;
    let clear: (() => void) | undefined;
    void import("./highlights").then(({ highlight }) => {
      if (!disposed && target.value === text) clear = highlight(target, text, language);
    }).catch(() => {
      // Editing must still work if the optional Wasm module is unavailable.
    });
    return () => {
      disposed = true;
      clear?.();
    };
  });

  return (
    <textarea ref={node => { area = node; props.inputRef?.(node); }}
      id={props.id} aria-label={props.label} class={props.class} readonly={props.readonly}
      spellcheck={false} autocomplete="off" autocapitalize="off" autocorrect="off" wrap={props.wrap}
      value={props.value} onInput={e => props.onInput(e.currentTarget.value)} />
  );
}
