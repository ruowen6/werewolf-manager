import { useCallback, useEffect, useRef, useState } from 'react';

import { getErrorMessage } from './room-error-messages';

interface PrivateRevealOptions<T> {
  /** Must be stable. Runs on every reveal so nothing private is kept around. */
  load: () => Promise<T>;
  timeoutMs: number;
  initialMessage: string;
  revealedMessage: string;
  timeoutMessage: string;
}

/**
 * Fetches private content only when someone asks for it, and drops it on
 * timeout, blur or when the page goes to the background.
 */
export function usePrivateReveal<T>({
  load,
  timeoutMs,
  initialMessage,
  revealedMessage,
  timeoutMessage,
}: PrivateRevealOptions<T>) {
  const [content, setContent] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState(initialMessage);
  /** Zero while covered; otherwise the ID of the current reveal. */
  const activeRequest = useRef(0);
  const lastRequest = useRef(0);

  const hide = useCallback((nextMessage: string) => {
    if (activeRequest.current === 0) return;
    activeRequest.current = 0;
    setContent(null);
    setIsLoading(false);
    setMessage(nextMessage);
  }, []);

  const reveal = useCallback(async () => {
    lastRequest.current += 1;
    const request = lastRequest.current;
    activeRequest.current = request;
    setIsLoading(true);

    try {
      const loaded = await load();
      if (activeRequest.current !== request) return;
      setContent(loaded);
      setIsLoading(false);
      setMessage(revealedMessage);
    } catch (error) {
      if (activeRequest.current === request) hide(getErrorMessage(error));
    }
  }, [hide, load, revealedMessage]);

  /** Replaces what is shown; does nothing while covered. */
  const refresh = useCallback(async () => {
    const request = activeRequest.current;
    if (request === 0) return;
    try {
      const loaded = await load();
      if (activeRequest.current === request) setContent(loaded);
    } catch (error) {
      if (activeRequest.current === request) hide(getErrorMessage(error));
    }
  }, [hide, load]);

  const isRevealed = content !== null;

  useEffect(() => {
    if (!isRevealed) return;
    const timeoutId = window.setTimeout(() => hide(timeoutMessage), timeoutMs);
    return () => window.clearTimeout(timeoutId);
  }, [hide, isRevealed, timeoutMessage, timeoutMs]);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        hide('页面进入后台，身份已自动隐藏。');
      }
    }

    function handleWindowBlur() {
      hide('窗口失去焦点，身份已自动隐藏。');
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      activeRequest.current = 0;
    };
  }, [hide]);

  return { content, isLoading, message, reveal, refresh, hide };
}
