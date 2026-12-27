import { FitAddon } from "@xterm/addon-fit";
import { SerializeAddon } from "@xterm/addon-serialize";
import { maxScreen } from "./snapshot";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { onSettled } from "solid-js";
import "./terminal.css";

export function saveScreen(terminal: XTerm) {
  const addon = new SerializeAddon();
  terminal.loadAddon(addon);
  try {
    const recent = addon.serialize({ scrollback: 50 });
    if (recent.length <= maxScreen) return recent;
    const viewport = addon.serialize({ scrollback: 0 });
    return viewport.length <= maxScreen ? viewport : "";
  } finally { addon.dispose(); }
}

export async function restoreScreen(terminal: XTerm, saved: { screen: string; cols: number; rows: number }) {
  const { cols, rows } = terminal;
  // Reflow from the original size without letting a file create an unbounded grid.
  if (saved.cols <= 512 && saved.rows <= 256) terminal.resize(saved.cols, saved.rows);
  await new Promise<void>(resolve => terminal.write(saved.screen, resolve));
  terminal.resize(cols, rows);
}

export type TerminalProps = {
  label?: string;
  onReady: (terminal: XTerm) => void;
  onInput: (data: string) => void;
  onResize: (cols: number, rows: number) => void;
};

export function Terminal(props: TerminalProps) {
  let host!: HTMLDivElement;

  onSettled(() => {
    const terminal = new XTerm({
      allowProposedApi: false,
      cursorBlink: true,
      cursorStyle: "bar",
      fontFamily:
        "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 14,
      lineHeight: 1.35,
      screenReaderMode: true,
      scrollback: 10_000,
      theme: {
        background: "#101216",
        black: "#101216",
        brightBlack: "#69727f",
        brightBlue: "#8dbbff",
        brightCyan: "#82d9e8",
        brightGreen: "#8fe6b2",
        brightMagenta: "#d6adff",
        brightRed: "#ff8c8c",
        brightWhite: "#ffffff",
        brightYellow: "#f3d27a",
        cursor: "#8fe6b2",
        cursorAccent: "#101216",
        cyan: "#70c6d6",
        foreground: "#e1e5eb",
        green: "#8fe6b2",
        magenta: "#c79af5",
        red: "#f17878",
        selectionBackground: "#344450",
        selectionInactiveBackground: "#29323b",
        white: "#e1e5eb",
        yellow: "#e7c56f",
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host);

    let disposed = false;
    let frame = 0;
    const input = terminal.onData((data) => props.onInput(data));
    const resized = terminal.onResize(({ cols, rows }) =>
      props.onResize(cols, rows),
    );
    const resizeObserver = new ResizeObserver(() => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!disposed && host.clientWidth > 0 && host.clientHeight > 0) {
          fit.fit();
        }
      });
    });

    resizeObserver.observe(host);
    if (host.clientWidth > 0 && host.clientHeight > 0) fit.fit();
    props.onReady(terminal);

    void document.fonts?.ready.then(() => {
      if (!disposed && host.clientWidth > 0 && host.clientHeight > 0) {
        fit.fit();
      }
    });

    return () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      input.dispose();
      resized.dispose();
      terminal.dispose();
    };
  });

  return (
    <div
      aria-label={props.label ?? "Guest terminal"}
      class="terminal-host"
      ref={host}
      role="region"
    />
  );
}
