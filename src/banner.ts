const logo = [
  "            ##    ####            ",
  "            ##       ##           ",
  "#  #  ###  ####    ###   ###  ####",
  "#  #  #  #  ##       ## #   # ##  ",
  "#  #  #  #  ##       ## #   #   ##",
  " ###  #  #   ##   ####   ###  ####",
];

function wordmark(cols: number) {
  if (cols < 45) return ["\x1b[1;38;2;194;173;255munt3os\x1b[0m"];
  const space = cols < 70 ? " " : "  ";
  return logo.map((line, i) => {
    const fill = "\x1b[48;2;" + (209 - i * 11) + ";" + (194 - i * 12) + ";255m";
    return line.trimEnd().replace(/#+| +/g, run => {
      const width = space.repeat(run.length);
      return run[0] === "#" ? fill + width + "\x1b[0m" : width;
    });
  });
}

export function banner(system: string, cols: number) {
  const accent = "\x1b[38;2;195;172;255m";
  return [
    ...wordmark(cols), "",
    "\x1b[1m" + system + "\x1b[0m",
    "\x1b[38;2;151;158;177mTemporary guest  ·  No host mounts  ·  Network off\x1b[0m",
    "",
    "Try " + accent + "unt3os doctor\x1b[0m to check the guest tools.",
    "Open " + accent + "Repro lab\x1b[0m to share a failing script.",
    "",
  ].join("\r\n") + "\r\n";
}
