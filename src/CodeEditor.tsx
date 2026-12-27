import { createEffect } from "solid-js";
import type { CodeArea } from "./highlights";

function supportsRanges(area: HTMLTextAreaElement): area is CodeArea {
  return "createValueRange" in area && typeof area.createValueRange === "function"
    && "highlights" in CSS && typeof Highlight === "function";
}

export function CodeEditor(props: {
  id: string;
  value: string;
  onInput: (value: string) => void;
}) {
  let area!: HTMLTextAreaElement;
  createEffect(() => props.value, text => {
    if (!text || !supportsRanges(area)) return;
    const target = area;
    let disposed = false;
    let clear: (() => void) | undefined;
    void import("./highlights").then(({ highlight }) => {
      if (!disposed && target.value === text) clear = highlight(target, text);
    }, () => {
      // Editing must still work if the optional Wasm module is unavailable.
    });
    return () => {
      disposed = true;
      clear?.();
    };
  });

  return (
    <textarea ref={area} id={props.id} spellcheck={false} autocomplete="off" autocapitalize="off"
      autocorrect="off" wrap="off" value={props.value} onInput={e => props.onInput(e.currentTarget.value)} />
  );
}
