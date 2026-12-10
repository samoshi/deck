// What xterm writes back to the program on its own, never from a keystroke:
// focus in/out (mode 1004), cursor position, device attributes, mode reports,
// and OSC/DCS replies such as the background colour query.
const REPORT = String.raw`\x1b\[[IO]|\x1b\[\d+;\d+R|\x1b\[[?>=][\d;]*c|\x1b\[\??[\d;]*\$y|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\`;
const ONLY_REPORTS = new RegExp(`^(?:${REPORT})+$`);

/** True when terminal input is only the terminal answering the program,
 *  so it says nothing about the user being at the keyboard. */
export function isTerminalReport(data: string): boolean {
  return ONLY_REPORTS.test(data);
}
