// Where things live. The hosted preview (window.WALKTHRU_DEMO) runs the whole app in the browser with no server:
// the API is answered by mock.js, the viewer sits next to the app in ./viewer/, and paths are relative.
export const DEMO = !!window.WALKTHRU_DEMO;
export const ASSET = DEMO ? '' : '/app/';
export const viewerBase = (lid) => (DEMO ? 'viewer/' : `/tours/${lid}/`);
export const publicViewerBase = (token) => (DEMO ? 'viewer/' : `/t/${token}/`);
export const shareUrl = (token) => (DEMO ? `${location.href.split('#')[0]}#/s/${token}` : `${location.origin}/s/${token}`);
// postMessage needs a real origin, but a sandboxed preview frame has the opaque origin "null"
export const TARGET = location.origin && location.origin !== 'null' ? location.origin : '*';
export const sameOrigin = (o) => o === location.origin;
