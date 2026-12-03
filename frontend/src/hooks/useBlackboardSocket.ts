import {useCallback, useEffect, useRef, useState} from 'react';
import type {RestaurantBlackboard} from '../types/swarm.ts';
import {createMockStore, isMockRequested} from '../mocks/mockApi.ts';

const CACHE_KEY = 'swarmdining_cached_blackboard_v1';

export type SocketStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'mock';

const mockStore = isMockRequested() ? createMockStore() : null;

export function useBlackboardSocket() {
  const [state, setState] = useState<RestaurantBlackboard | null>(() => {
    if (mockStore) return mockStore.get();
    try {
      const saved = localStorage.getItem(CACHE_KEY);
      return saved ? (JSON.parse(saved) as RestaurantBlackboard) : null;
    } catch {
      return null;
    }
  });
  const [socketStatus, setSocketStatus] = useState<SocketStatus>(mockStore ? 'mock' : 'connecting');
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

  const persistState = useCallback((next: RestaurantBlackboard) => {
    setState(next);
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota issues
    }
  }, []);

  const fetchFallbackState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (res.ok) {
        const data = (await res.json()) as RestaurantBlackboard;
        persistState(data);
        setError(null);
      }
    } catch {
      setError('Connection interrupted — showing last cached restaurant board.');
    }
  }, [persistState]);

  useEffect(() => {
    if (mockStore) return; // mock mode: no network at all
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      setSocketStatus((prev) => (prev === 'connected' ? 'connected' : 'connecting'));

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmounted) return;
        setSocketStatus('connected');
        setError(null);
        ws.send(JSON.stringify({type: 'state:request'}));
      };

      ws.onmessage = (event) => {
        if (unmounted) return;
        try {
          const msg = JSON.parse(event.data as string) as {
            type?: string;
            payload?: RestaurantBlackboard;
          };
          if (msg.type === 'state:sync' && msg.payload) {
            persistState(msg.payload);
          }
        } catch {
          // Ignore invalid socket messages
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setSocketStatus(navigator.onLine ? 'reconnecting' : 'offline');
        reconnectTimerRef.current = window.setTimeout(connect, 2000);
      };

      ws.onerror = () => {
        if (unmounted) return;
        ws.close();
      };
    };

    fetchFallbackState();
    connect();

    return () => {
      unmounted = true;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [fetchFallbackState, persistState]);

  const mutate = useCallback(
    async <T = RestaurantBlackboard>(
      url: string,
      method: 'POST' | 'PUT' = 'POST',
      body?: unknown,
    ): Promise<T | null> => {
      if (mockStore) {
        const data = await mockStore.request<T>(url, body);
        setState(structuredClone(mockStore.get()));
        return data;
      }
      try {
        const res = await fetch(url, {
          method,
          headers: {'Content-Type': 'application/json'},
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        if (!res.ok) {
          throw new Error(`Request failed (${res.status})`);
        }
        const data = (await res.json()) as T & {state?: RestaurantBlackboard};
        if (data && typeof data === 'object' && 'tables' in data) {
          persistState(data as unknown as RestaurantBlackboard);
        } else if (data && typeof data === 'object' && 'state' in data && data.state) {
          persistState(data.state);
        }
        setError(null);
        return data;
      } catch {
        setError('Network drop detected — use Fallback Ticket Strip or retry when Wi-Fi restores.');
        return null;
      }
    },
    [persistState],
  );

  return {
    state,
    socketStatus,
    error,
    mutate,
    refresh: fetchFallbackState,
  };
}
