(() => {
  const CLIENT_STORAGE_KEY = 'lan_quiz_rest_client_id';
  const newClientId = () => typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  const CLIENT_ID = localStorage.getItem(CLIENT_STORAGE_KEY) || newClientId();
  localStorage.setItem(CLIENT_STORAGE_KEY, CLIENT_ID);

  function createClient(role, getPlayerId = () => null) {
    const listeners = new Map();
    let active = true;
    let polling = false;
    let pollTimer = null;

    function dispatch(event, data) {
      for (const listener of listeners.get(event) || []) listener(data);
    }

    async function emit(event, payload) {
      try {
        const response = await fetch(`/api/action/${encodeURIComponent(event)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            role,
            clientId: CLIENT_ID,
            playerId: getPlayerId(),
            payload
          })
        });
        const result = await response.json();
        const events = result.events || [];
        for (const item of events) dispatch(item.event, item.data);
        if (!response.ok && !events.some(item => item.event === 'player:error')) {
          const error = result.error || 'Aktion konnte nicht ausgeführt werden.';
          dispatch(role === 'player' ? 'player:error' : 'host:notice', role === 'player'
            ? error
            : { text: error, level: 'error', ts: Date.now() });
        }
      } catch (error) {
        console.error(`[REST] ${event} fehlgeschlagen:`, error);
        dispatch(role === 'player' ? 'player:error' : 'host:notice', role === 'player'
          ? 'Verbindung zum Quizserver fehlgeschlagen.'
          : { text: 'Verbindung zum Quizserver fehlgeschlagen.', level: 'error', ts: Date.now() });
      }
    }

    async function poll() {
      if (!active || polling) return;
      polling = true;
      try {
        const query = new URLSearchParams({ role, clientId: CLIENT_ID });
        const playerId = getPlayerId();
        if (playerId) query.set('playerId', playerId);
        const response = await fetch(`/api/state?${query}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        dispatch(role === 'host' ? 'host:state' : 'player:state', await response.json());
      } catch (error) {
        console.error('[REST] Statusabfrage fehlgeschlagen:', error);
        dispatch(role === 'player' ? 'player:error' : 'host:notice', role === 'player'
          ? 'Verbindung zum Quizserver fehlgeschlagen.'
          : { text: 'Verbindung zum Quizserver fehlgeschlagen.', level: 'error', ts: Date.now() });
      } finally {
        polling = false;
      }
    }

    const client = {
      emit,
      on(event, listener) {
        if (!listeners.has(event)) listeners.set(event, []);
        listeners.get(event).push(listener);
        return client;
      },
      close() {
        active = false;
        if (pollTimer) clearInterval(pollTimer);
      }
    };

    setTimeout(() => {
      if (!active) return;
      dispatch('connect');
      poll();
      pollTimer = setInterval(poll, 1000);
    }, 0);

    return client;
  }

  window.quizRest = { createClient };
})();
