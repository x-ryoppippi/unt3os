export type LineEnding = "\n" | "\r\n";

export function lineEnding(text: string): LineEnding {
  const rest = text.replaceAll("\r\n", "");
  if (rest.includes("\r") || (rest !== text && rest.includes("\n"))) {
    throw new Error("Mixed line endings or a lone carriage return control character. Use consistent LF or CRLF endings.");
  }
  return rest === text ? "\n" : "\r\n";
}

export function forEditor(text: string) {
  return text.replaceAll("\r\n", "\n");
}

export function fromEditor(text: string, ending: LineEnding) {
  return ending === "\n" ? text : text.replaceAll("\n", "\r\n");
}
