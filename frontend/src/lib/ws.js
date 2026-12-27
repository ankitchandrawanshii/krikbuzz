/**
 * Auto-reconnecting WebSocket client that tracks the last received `seq`
 * and always reconnects with `/ws?matchId=<id>&since=<lastSeq>` so zero balls are missed!
 */
export function connectMatchSocket({
  matchId,
  initialSince = 0,
  onStatus,
  onEvent
}) {
  let ws = null;
  let closedByCaller = false;
  let lastSeq = Math.max(0, Number(initialSince) || 0);
  let retryAttempt = 0;
  let retryTimer = null;
  let pingTimer = null;

  function buildUrl() {
    const customWs = (import.meta.env.VITE_WS_URL || '').replace(/\/+$/, '');
    if (customWs) {
      return `${customWs}?matchId=${encodeURIComponent(matchId)}&since=${lastSeq}`;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeq}`;
  }

  function scheduleReconnect() {
    if (closedByCaller) return;
    onStatus?.({ state: navigator.onLine ? 'reconnecting' : 'offline', lastSeq });
    const delay = Math.min(8000, 500 * Math.pow(1.6, retryAttempt));
    retryAttempt += 1;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, delay);
  }

  function open() {
    if (closedByCaller) return;
    onStatus?.({ state: retryAttempt > 0 ? 'reconnecting' : 'connecting', lastSeq });
    try {
      ws = new WebSocket(buildUrl());
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      retryAttempt = 0;
      clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 20000);
    };

    ws.onmessage = (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }

      if (msg.type === 'connected') {
        onStatus?.({ state: 'live', lastSeq, instanceId: msg.instanceId, pubsubMode: msg.pubsubMode });
      } else if (msg.type === 'replay_start') {
        onStatus?.({ state: 'replaying', lastSeq, catchupCount: msg.count });
      } else if (msg.type === 'replay_end') {
        lastSeq = Math.max(lastSeq, Number(msg.lastSeq || 0));
        onStatus?.({ state: 'live', lastSeq });
      } else if (msg.type === 'match_reset') {
        lastSeq = 0;
      } else if (msg.type === 'ball' && typeof msg.seq === 'number') {
        if (msg.seq <= lastSeq) return; // client-side dedupe belt-and-suspenders
        lastSeq = msg.seq;
      }

      onEvent?.(msg);
    };

    ws.onclose = () => {
      clearInterval(pingTimer);
      scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose fires right after
    };
  }

  const handleOnline = () => {
    if (!closedByCaller && (!ws || ws.readyState !== WebSocket.OPEN)) {
      clearTimeout(retryTimer);
      retryAttempt = 0;
      open();
    }
  };

  const handleOffline = () => {
    onStatus?.({ state: 'offline', lastSeq });
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  open();

  return {
    getLastSeq: () => lastSeq,
    setLastSeq: (seq) => {
      lastSeq = Math.max(0, Number(seq) || 0);
    },
    disconnect: () => {
      closedByCaller = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (ws) {
        try {
          ws.close(1000, 'Client closed');
        } catch {
          // ignore
        }
      }
    }
  };
}
