/// <reference lib="webworker" />
/**
 * Web Worker for the Crew PDW matrix (Dec 9 2026): runs headless fights off the UI thread. Protocol:
 * { type: 'init', setup } once, then { type: 'job', index, opts } per fight → posts { type: 'result', index, result }.
 */
import { HeadlessRunOptions, HeadlessSetup, runHeadless } from './headless';

let setup: HeadlessSetup | null = null;
const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent) => {
  const msg = ev.data as { type: 'init'; setup: HeadlessSetup } | { type: 'job'; index: number; opts: HeadlessRunOptions };
  if (msg.type === 'init') { setup = msg.setup; return; }
  if (msg.type === 'job' && setup) {
    const result = runHeadless(setup, msg.opts);
    ctx.postMessage({ type: 'result', index: msg.index, result });
  }
};
