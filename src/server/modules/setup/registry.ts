/**
 * The one place system-field and upgrade-step declarations are wired in. Each feature adds a single
 * side-effect import of its setup file (which calls registerSystemFields / registerUpgradeStep).
 * One line per feature, kept sorted, so parallel branches merge cleanly.
 */
import "../capture/setup";

export {};
