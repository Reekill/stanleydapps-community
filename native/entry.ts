import { restorePreferences } from "./preferences";
void restorePreferences().then(() => import("./main"));
