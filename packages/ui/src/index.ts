// The React interface, shared by the web app and the desktop app (platform.ts tells them apart).
import "./theme";

export { App } from "./App";
export { refresh } from "./accounts";
export { tr } from "./i18n";
export { unsynced } from "./replicas";
export { notify } from "./ui/toasts";
export { setInstalledChanges, setUpdate, setUpdateCheck } from "./update";
