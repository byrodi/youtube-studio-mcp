import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { windows, mac, profileName } from "../platform.ts";

// No parameter in a tool request can skip local confirmation.
export async function confirmAction(action: string, ids: string[]) {
  if (!ids.length || ids.some((id) => !/^[\w.=-]{1,250}$/.test(id)))
    throw new Error("Invalid target ID.");
  const message =
    "Profile " + profileName + "\n" + action + "?\n\n" + ids.join("\n");
  const run = promisify(execFile),
    options = { timeout: 95000, windowsHide: true };
  let confirmed = false;
  if (mac) {
    const script = `on run argv
    set answer to display dialog (item 1 of argv) with title "YouTube Studio MCP" buttons {"Cancel", "Confirm"} default button "Cancel" cancel button "Cancel" with icon caution giving up after 90
    if gave up of answer then error number -128
    return button returned of answer
   end run`;
    const res = await run(
      "/usr/bin/osascript",
      ["-e", script, message],
      options,
    ).catch(() => null);
    confirmed = res?.stdout.trim() === "Confirm";
  } else if (windows) {
    const script =
      "Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.MessageBox]::Show($env:YT_CONFIRM_TEXT,'YouTube Studio MCP','YesNo','Warning','Button2')";
    const res = await run(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { ...options, env: { ...process.env, YT_CONFIRM_TEXT: message } },
    ).catch(() => null);
    confirmed = res?.stdout.trim() === "Yes";
  } else {
    confirmed = await run(
      "zenity",
      [
        "--question",
        "--default-cancel",
        "--no-markup",
        "--timeout=90",
        "--title=YouTube Studio MCP",
        "--text=" + message,
      ],
      options,
    ).then(
      () => true,
      () => false,
    );
  }
  if (!confirmed)
    throw new Error(
      "Local confirmation declined or unavailable. No change was made.",
    );
}
