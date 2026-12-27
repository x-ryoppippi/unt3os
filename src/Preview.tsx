import { Eye, RefreshCw, X } from "@lucide/solid";
import { Show } from "solid-js";
import "./preview.css";

export interface Output {
  name: string;
  html: string;
  report?: boolean;
}

const policy = "default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'";

const elements = [
  "article", "aside", "b", "blockquote", "br", "caption", "code", "dd", "details", "div", "dl", "dt",
  "em", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "i",
  "kbd", "li", "main", "mark", "meter", "nav", "ol", "p", "pre", "progress", "s", "section", "small",
  "span", "strong", "style", "sub", "summary", "sup", "table", "tbody", "td", "th", "thead", "time",
  "tr", "u", "ul",
];
const attributes = ["aria-label", "aria-labelledby", "class", "id", "style", "colspan", "rowspan", "lang", "dir", "max", "min", "value", "open"];

function sanitise(html: string) {
  const template = document.createElement("template");
  if (typeof template.setHTML !== "function") {
    return "<p>Use a browser with the HTML Sanitizer API to view this document.</p>";
  }
  // A sandbox alone still lets a document navigate its own frame.
  template.setHTML(html, { sanitizer: { elements, attributes } });
  return template.innerHTML;
}

export function GuestFrame(props: { html: string }) {
  const content = () => '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy +
    '"><meta name="referrer" content="no-referrer"><title>Guest output</title>' + sanitise(props.html);
  return <iframe title="Guest output" sandbox="" referrerpolicy="no-referrer" srcdoc={content()} />;
}

export function Preview(props: { output: Output; refresh: () => void; close: () => void; busy: boolean }) {
  return (
    <section class="preview" aria-label="Guest preview">
      <div class="preview-title">
        <Eye /> Preview
        <span>{props.output.name}</span>
        <div class="spacer" />
        <Show when={props.output.report}>
          <button class="icon" aria-label="Refresh report" title="Run sh report.sh again"
            disabled={props.busy} onClick={props.refresh}><RefreshCw /></button>
        </Show>
        <button class="icon" aria-label="Close preview" title="Close preview" onClick={props.close}><X /></button>
      </div>
      <GuestFrame html={props.output.html} />
    </section>
  );
}
