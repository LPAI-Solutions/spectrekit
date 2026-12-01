/**
 * apps/haunted-mirror/sw.js — service worker of this app (REQ-HM-42).
 *
 * The worker lives in the app folder so that it controls this app's pages;
 * a worker under kit/offline/ would only control /kit/offline/. All logic is
 * in the kit worker, which reads shell-manifest.json next to this file.
 */
import '../../kit/offline/sw.js';
