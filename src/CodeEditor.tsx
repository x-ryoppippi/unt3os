import type { Language } from "@pierre/highlights/core";
import { createEffect } from "solid-js";
import type { CodeArea } from "./highlights";

function syntax(extensions: string[], load: () => Promise<{ default: Language }>) {
  const prepare = async () => {
    const [module, lexer] = await Promise.all([import("./highlights"), load()]);
    return module.createPainter(lexer.default);
  };
  let ready: ReturnType<typeof prepare> | undefined;
  return { extensions, load: () => ready ??= prepare() };
}

const languages = [
  syntax(["sh", "bash", "zsh"], () => import("@pierre/highlights/langs/shellscript")),
  syntax(["py", "python"], () => import("@pierre/highlights/langs/python")),
  syntax(["json", "jsonc"], () => import("@pierre/highlights/langs/json")),
  syntax(["md", "markdown", "mdc"], () => import("@pierre/highlights/langs/markdown")),
  syntax(["html", "htm"], () => import("@pierre/highlights/langs/html")),
  syntax(["css", "postcss"], () => import("@pierre/highlights/langs/css")),
  syntax(["js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts"], () => import("@pierre/highlights/langs/typescript")),
  syntax(["diff", "patch"], () => import("@pierre/highlights/langs/diff")),
];

function extension(filename: string) {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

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
  filename: string;
  inputRef?: (element: HTMLTextAreaElement) => void;
  value: string;
  onInput: (value: string) => void;
}) {
  let area!: HTMLTextAreaElement;
  createEffect(() => ({ text: props.value, ext: extension(props.filename) }), ({ text, ext }) => {
    if (!text || text.length > 32 * 1024 || !supportsRanges(area) || !text.isWellFormed()) return;
    const language = languages.find(item => item.extensions.includes(ext));
    if (!language) return;
    const target = area;
    let disposed = false;
    let clear: (() => void) | undefined;
    void language.load().then(highlight => {
      if (!disposed && target.value === text) clear = highlight(target, text, ext);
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
