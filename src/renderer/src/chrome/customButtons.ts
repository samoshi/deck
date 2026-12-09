import type { CustomButton } from "../../../shared/settings.js";
import type { OpenOptions } from "../store.js";

// Running one of the user's own buttons. A button marked inTab opens a
// terminal tab running its command, which is what a login needs: aws sso,
// gcloud and az print a code or wait on the browser, and a hidden run with a
// timeout would cut them off. The rest run hidden in the login shell.

export async function runCustomButton(button: CustomButton, newTab: (opts?: OpenOptions) => Promise<void>): Promise<string | undefined> {
  if (button.inTab) {
    await newTab({ command: button.command });
    return undefined;
  }
  const result = await window.deck.customButton.run(button.id);
  return result.ok ? undefined : result.error ?? `${button.label} failed`;
}

/** Ready-made buttons for the cloud logins people press every morning. */
export const BUTTON_PRESETS: Omit<CustomButton, "id">[] = [
  { label: "AWS SSO", icon: "dot", command: "aws sso login", opensUrl: false, inTab: true },
  { label: "GCP login", icon: "dot", command: "gcloud auth login --update-adc", opensUrl: false, inTab: true },
  { label: "Azure login", icon: "dot", command: "az login", opensUrl: false, inTab: true },
];
