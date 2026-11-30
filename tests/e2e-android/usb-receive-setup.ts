import globalSetup from "./global-setup";
import { usbReceiveSettings } from "./helpers/usb-serial-peer";

/** Reject incomplete test settings before installing or launching the app. */
export default async function usbReceiveSetup(): Promise<void> {
  usbReceiveSettings();
  await globalSetup();
}
