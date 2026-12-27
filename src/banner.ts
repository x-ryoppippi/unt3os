const logo = [
  "            ▄▄    ▄▄▄▄▄             ",
  " ▄▄  ▄▄ ▄▄▄▄▄██▄▄     ██ ▄▄▄▄  ▄▄▄▄ ",
  " ██  ████  ████    ▄██▀ ██  ████▄▄  ",
  " ██  ████  ████       ████  ██  ▀██ ",
  "  ▀▀▀▀▀▀▀  ▀▀ ▀▀▀ ▀▀▀▀▀  ▀▀▀▀ ▀▀▀▀  ",
];

export function banner(system: string, cols: number) {
  const title = cols < 40 ? ["unt3os"] : logo;
  const lines = title.map((line, i) =>
    "\x1b[38;2;" + (205 - i * 12) + ";" + (185 - i * 14) + ";255m" + line.trimEnd() + "\x1b[0m",
  );
  return [
    ...lines, "",
    "\x1b[1m" + system + "\x1b[0m",
    "\x1b[90mTemporary guest  ·  No host mounts  ·  Network off\x1b[0m",
    "",
    "Run \x1b[38;2;175;152;255munt3os guide\x1b[0m for commands or open a file to edit.",
    "",
  ].join("\r\n") + "\r\n";
}
