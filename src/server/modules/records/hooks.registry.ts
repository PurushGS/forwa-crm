/**
 * The one place record hooks are wired in. Each feature adds a single side-effect import of its
 * hook file, which calls registerRecordHook() (see ./hooks.ts). Keep one line per feature and
 * keep them sorted, so parallel branches merge without conflicts. Order comes from `order`, not
 * from the import order here.
 */
import "../capture/record-hooks";

export {};
