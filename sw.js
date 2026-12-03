/**
 * sw.js (repository root): service worker of the landing page (REQ-LP-22).
 *
 * The worker lives in the site root so that it controls the landing page
 * (a worker only controls pages under its own folder). All logic is in the
 * kit worker, which reads shell-manifest.json next to this file. That
 * manifest lists only "./" and "./index.html" and has its own cache prefix,
 * so this worker answers the landing page from its cache, passes every other
 * request through, and never touches the caches of the two apps (REQ-42).
 */
import './kit/offline/sw.js';
