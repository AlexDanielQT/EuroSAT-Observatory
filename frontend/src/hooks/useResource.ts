import { useCallback, useEffect, useRef, useState } from 'react';

export function useResource<T>(load: () => Promise<T>, initial: T) {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const version = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++version.current;
    setLoading(true);
    setError('');
    try {
      const value = await load();
      if (current === version.current) setData(value);
    } catch (e) {
      if (current === version.current) setError((e as Error).message);
    } finally {
      if (current === version.current) setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    void refresh();
    return () => { version.current++; };
  }, [refresh]);

  return { data, loading, error, refresh };
}
