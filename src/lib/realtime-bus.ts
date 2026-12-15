// Client-side API helper & real-time cross-tab subscription bus

type Listener = () => void;

const topicListeners = new Map<string, Set<Listener>>();
let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel('maideasy_sync');
    channel.onmessage = (ev) => {
      const topic = ev.data?.topic;
      if (typeof topic === 'string') {
        dispatchLocal(topic);
      }
    };
  }
  return channel;
}

function dispatchLocal(topic: string) {
  const listeners = topicListeners.get(topic);
  if (listeners) {
    listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore subscriber error
      }
    });
  }
}

export function emitTopic(topic: string) {
  dispatchLocal(topic);
  try {
    getChannel()?.postMessage({ topic });
  } catch {
    // Ignore broadcast failure
  }
}

export function createSubscription(
  topics: string | string[],
  loader: () => Promise<void>,
  intervalMs = 5000
): () => void {
  const topicList = Array.isArray(topics) ? topics : [topics];
  let active = true;
  let inFlight = false;

  const run = async () => {
    if (!active || inFlight) return;
    inFlight = true;
    try {
      await loader();
    } finally {
      inFlight = false;
    }
  };

  // Ensure BroadcastChannel listener is initialized
  getChannel();

  topicList.forEach((t) => {
    let set = topicListeners.get(t);
    if (!set) {
      set = new Set();
      topicListeners.set(t, set);
    }
    set.add(run);
  });

  // Initial load
  void run();

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      void run();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  const timer =
    typeof window !== 'undefined'
      ? window.setInterval(() => {
          if (typeof document === 'undefined' || document.visibilityState === 'visible') {
            void run();
          }
        }, intervalMs)
      : null;

  return () => {
    active = false;
    topicList.forEach((t) => {
      topicListeners.get(t)?.delete(run);
    });
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
    if (timer !== null && typeof window !== 'undefined') {
      window.clearInterval(timer);
    }
  };
}

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}
