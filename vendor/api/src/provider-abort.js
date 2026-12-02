'use strict';

function abortError(signal) {
  const error = new Error('upstream request cancelled');
  error.name = 'AbortError';
  error.code = 'ABORT_ERR';
  error.statusCode = 499;
  if (signal && signal.reason !== undefined) error.cause = signal.reason;
  return error;
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw abortError(signal);
}

function isAborted(error, signal) {
  return !!((signal && signal.aborted)
    || (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR')));
}

function sleep(ms, signal) {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, Math.max(0, Number(ms) || 0));
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(abortError(signal));
    };
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    // Close the narrow race between the initial check and listener registration.
    if (signal && signal.aborted) onAbort();
  });
}

module.exports = { abortError, throwIfAborted, isAborted, sleep };
