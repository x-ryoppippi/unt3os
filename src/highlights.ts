import { createHighlighter, type Theme } from "@pierre/highlights/core";
import css from "@pierre/highlights/langs/css";
import diff from "@pierre/highlights/langs/diff";
import html from "@pierre/highlights/langs/html";
import json from "@pierre/highlights/langs/json";
import markdown from "@pierre/highlights/langs/markdown";
import python from "@pierre/highlights/langs/python";
import shell from "@pierre/highlights/langs/shellscript";
import typescript from "@pierre/highlights/langs/typescript";

const theme = {
  name: "unt3os",
  appearance: "dark",
  style: {
    foreground: "#f4f0f6",
    syntax: {
      comment: "#b1a3bb",
      keyword: "#ff9ecb",
      function: "#93c6ff",
      string: "#83deb4",
      number: "#ffc590",
      operator: "#ffc590",
      variable: "#d0adff",
      property: "#93c6ff",
      constant: "#ffc590",
      type: "#d0adff",
      tag: "#ff9ecb",
      attribute: "#93c6ff",
      title: "#ff9ecb",
      selector: "#d0adff",
      boolean: "#ffc590",
      "text.literal": "#83deb4",
      "diff.plus": "#83deb4",
      "diff.minus": "#ff9ecb",
    },
  },
} satisfies Theme;

const langs = [shell, python, json, markdown, html, css, typescript, diff];
const highlighter = await createHighlighter({ langs, themes: [theme] });
const groups = new Map<string, Highlight>();
const sheet = new CSSStyleSheet();
for (const colour of new Set(Object.values(theme.style.syntax))) {
  const name = "unt3os-" + colour.slice(1);
  const group = new Highlight();
  groups.set(colour, group);
  CSS.highlights.set(name, group);
  sheet.insertRule(`textarea::highlight(${name}) { color: ${colour} }`);
}
document.adoptedStyleSheets.push(sheet);

type ValueRange = AbstractRange & { disconnect(): void };
export type CodeArea = HTMLTextAreaElement & {
  createValueRange(start: number, end: number): ValueRange;
};

export function highlight(area: CodeArea, text: string, lang: string) {
  if (text.length > 32 * 1024 || !text.isWellFormed()) return;
  if (!langs.some(language => Object.hasOwn(language.aliases, lang))) return;
  const { tokens } = highlighter.codeToTokens(text, {
    lang, theme, tokenizeMaxLineLength: 4096,
  });
  // Thousands of live ranges make every textarea edit expensive, even outside the viewport.
  if (tokens.reduce((count, line) => count + line.length, 0) > 1500) return;

  const ranges: [Highlight, ValueRange][] = [];
  const clear = () => {
    for (const [group, range] of ranges) {
      group.delete(range);
      range.disconnect();
    }
  };

  try {
    for (const line of tokens) {
      for (const token of line) {
        const group = token.color && groups.get(token.color);
        if (!group || !token.content.trim()) continue;
        const range = area.createValueRange(token.offset, token.offset + token.content.length);
        group.add(range);
        ranges.push([group, range]);
      }
    }
  } catch (error) {
    clear();
    throw error;
  }
  return clear;
}
