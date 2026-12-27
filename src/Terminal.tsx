import { FitAddon } from "@xterm/addon-fit";
import { SerializeAddon } from "@xterm/addon-serialize";
import { maxScreen } from "./snapshot";
import { type IMarker, Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { onSettled } from "solid-js";
import { banner } from "./banner";
import "./terminal.css";

export function showWelcome(terminal: XTerm, system: string) {
  let shown = banner(system, terminal.cols, terminal.rows);
  let prompt: IMarker | undefined;
  let active = true;
  const resize = terminal.onResize(redraw);
  const input = terminal.onData(() => {
    active = false;
    resize.dispose();
    input.dispose();
    prompt?.dispose();
  });

  function mark() {
    if (!active) return;
    prompt = terminal.registerMarker();
    redraw();
  }

  function redraw() {
    const { baseY, cursorX, cursorY } = terminal.buffer.active;
    if (!prompt || prompt.line !== baseY + cursorY) return;
    const next = banner(system, terminal.cols, terminal.rows);
    if (shown === next) return;
    const above = next.split("\n").length - 1;
    if (above >= terminal.rows || terminal.cols < 30) return;
    // Keep the original prompt on screen. Insert blank lines above it so the
    // browser never has to replay output from the guest to redraw the artwork.
    shown = next;
    prompt = undefined;
    terminal.clear();
    terminal.write("\r\x1b[" + above + "L" + next + "\x1b[" + (cursorX + 1) + "G", mark);
  }

  terminal.write(shown, mark);
}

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
    const palette = getComputedStyle(host);
    const terminal = new XTerm({
      allowProposedApi: false,
      cursorBlink: true,
      cursorStyle: "block",
      fontFamily:
        "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 14,
      lineHeight: 1.22,
      screenReaderMode: true,
      scrollback: 10_000,
      theme: {
        background: palette.backgroundColor,
        black: palette.backgroundColor,
        brightBlack: "#69727f",
        brightBlue: "#8dbbff",
        brightCyan: "#82d9e8",
        brightGreen: "#8fe6b2",
        brightMagenta: "#ffc6e7",
        brightRed: "#ff8c8c",
        brightWhite: "#ffffff",
        brightYellow: "#f3d27a",
        cursor: palette.getPropertyValue("--active").trim(),
        cursorAccent: palette.backgroundColor,
        cyan: "#70c6d6",
        foreground: "#eee9f2",
        green: "#7cdbad",
        magenta: "#f59eca",
        red: "#f17878",
        selectionBackground: "#59334e",
        selectionInactiveBackground: "#402c3a",
        white: "#eee9f2",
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
