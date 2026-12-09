import { registerSystemFields } from "../setup/default-schema";

/** F7: maintained by recordInteraction() when activities are logged; users cannot edit them. */
registerSystemFields("routing", "lead", [
  { key: "first_touch_at", label: "First touch", type: "datetime", readOnly: true, showInTable: false },
  { key: "first_response_seconds", label: "First response (s)", type: "number", readOnly: true, showInTable: false },
  { key: "last_activity_at", label: "Last activity", type: "datetime", readOnly: true, showInTable: false },
]);
