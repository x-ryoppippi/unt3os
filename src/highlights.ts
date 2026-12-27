import { createHighlighter, type Theme } from "@pierre/highlights/core";
import shell from "@pierre/highlights/langs/shellscript";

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
    },
  },
} satisfies Theme;

const highlighter = await createHighlighter({ langs: [shell], themes: [theme] });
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

export function highlight(area: CodeArea, text: string) {
  if (text.length > 32 * 1024 || !text.isWellFormed()) return;
  const { tokens } = highlighter.codeToTokens(text, {
    lang: "shellscript", theme, tokenizeMaxLineLength: 4096,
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

  for (const line of tokens) {
    for (const token of line) {
      const group = token.color && groups.get(token.color);
      if (!group || !token.content.trim()) continue;
      const range = area.createValueRange(token.offset, token.offset + token.content.length);
      group.add(range);
      ranges.push([group, range]);
    }
  }
  return clear;
}
