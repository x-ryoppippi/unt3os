const reset = "\x1b[0m";
const rose = "\x1b[35m";
const quiet = "\x1b[38;2;170;160;181m";
const ink: Record<string, string> = {
  l: "255;222;237", h: "255;190;221", p: "245;146;193", m: "201;92;148",
  c: "158;62;112", d: "101;47;87", e: "70;38;68", b: "38;25;44", a: "124;219;173",
};

// A terminal cell is roughly twice as tall as it is wide. Use its background
// for each pixel so font metrics never leave seams between rows.
function paint(line: string) {
  return line.replace(/(.)\1*/g, (run, key: string) => {
    if (key === "+") return rose + "✦" + reset;
    return key === " " ? run : "\x1b[48;2;" + ink[key] + "m" + " ".repeat(run.length) + reset;
  });
}

const computer = [
  "      hhhhhhhhhhhhhhhhhhhhhhhhhc",
  "     lppbbbbbbbbbbbbbbbbbbbbbpmmc",
  "  +  lpbbbbhhbbbbbhhhhhhhbbbbpmmd",
  "     lpbbpppppppbbbbbbbpppbbbpccd",
  "     lpbbbbppbbbbbbppppppbbbbpmmd",
  "     lpbbbbppbbbbbbbbbbpppbbbpccd",
  "     lpbbbbbpppppbpppppppbbbbpmmd",
  "     lpcbbbbbbbbbbbbbbbbbbbbcpmmc",
  "     hpppaappppppppddddddppppmmc  +",
  "      mcccccccccccccccccccccddd",
  "       eedddddddddddddddddddd",
  "    hhphphphphphphphphphphphh",
  "   hpmmpmmpppppppppppmmpmmppm",
];

const mini = [
  "   hhhhhhhhhhhc",
  "  lpbbbbbbbbbpmm",
  "  lpbppbbbbbbpcc",
  "  lpbbbppbbbbpmm",
  "  lpbppbbhhhbpcd",
  "  lpbbbbbbbbbpmm",
  "  hpapppppddpmm",
  "    ccccccccc",
  " hphphphphphph",
];

const swatches = (width: number) => [41, 43, 42, 46, 104, 45, 105, 107]
  .map(bg => "\x1b[" + bg + "m" + " ".repeat(width)).join("") + reset;
const detail = (label: string, value: string) => rose + label.padEnd(10) + reset + value;

export function banner(system: string, cols: number, rows: number) {
  const [os = system, arch = "", kernel = ""] = system.split(" · ");
  const local = "No host mounts · Network off";
  if (cols < local.length || rows < 6) return "";
  const title = "\x1b[1;35mroot" + reset + "@\x1b[1;35munt3os" + reset;
  const hint = rose + "Save machine" + reset + " to resume.";
  let lines: string[];
  const full = cols >= 78 && rows >= 19;
  if (full) {
    const info = [
      "", "", title, quiet + "─".repeat(12) + reset,
      detail("OS", os + " · " + arch),
      detail("Kernel", "Linux " + kernel),
      detail("Runtime", "Unkernel · WebAssembly"),
      detail("Shell", "Bash"),
      detail("Access", local),
      detail("Runs in", "This browser tab"),
      "", swatches(3),
    ];
    lines = computer.map((row, i) => paint(row.padEnd(38)) + (info[i] ?? ""));
    lines.push("", rose + "Save machine" + reset + " stores your files and running processes in one " + rose + ".unt3os" + reset + " file.",
      "Run " + rose + "unt3os demo" + reset + " to compare a fix with the original.");
  } else if (cols >= 36 && rows >= 16) {
    const info = ["", title, os, "Linux " + kernel, arch + " · Bash", "Unkernel", "This browser tab", "", swatches(2)];
    lines = mini.map((row, i) => paint(row.padEnd(18)) + (info[i] ?? ""));
    lines.push("", quiet + local + reset, hint);
  } else {
    lines = [title, cols >= system.length ? system : os, quiet + local + reset];
    if (rows >= 12) lines.push("Runs in this browser tab.", "", hint);
  }
  if (!full && rows >= 17) lines.push("Try " + rose + "unt3os demo" + reset + " for a fix.");
  return lines.join("\r\n") + "\r\n\r\n";
}
