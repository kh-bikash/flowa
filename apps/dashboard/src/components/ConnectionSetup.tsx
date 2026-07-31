import { useState } from 'react';

import { fetchStats, saveConnection, type Connection } from '../api.ts';

interface Props {
  initial: Connection | null;
  onConnected: (connection: Connection) => void;
}

/**
 * First-run gate. Verifies the credentials against the API before storing them —
 * otherwise a typo in the key shows up later as an unexplained empty timeline.
 */
export function ConnectionSetup({ initial, onConnected }: Props) {
  const [serverUrl, setServerUrl] = useState(initial?.serverUrl ?? 'http://localhost:8787');
  const [agentKey, setAgentKey] = useState(initial?.agentKey ?? '');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  async function submit(formEvent: React.FormEvent) {
    formEvent.preventDefault();
    setChecking(true);
    setError(null);

    const connection: Connection = { serverUrl: serverUrl.trim().replace(/\/+$/, ''), agentKey: agentKey.trim() };

    try {
      await fetchStats(connection, {});
      saveConnection(connection);
      onConnected(connection);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setChecking(false);
    }
  }

  return (
    <form className="setup" onSubmit={submit}>
      <h1>Connect to your Lucid server</h1>
      <p>
        The dashboard reads directly from the server the extension uploads to. Nothing
        is stored anywhere else.
      </p>

      {error && <p className="setup__error">{error}</p>}

      <label>
        <span>Server URL</span>
        <input
          className="input"
          type="url"
          value={serverUrl}
          onChange={(changeEvent) => setServerUrl(changeEvent.target.value)}
          required
        />
      </label>

      <label>
        <span>Agent key</span>
        <input
          className="input"
          type="password"
          value={agentKey}
          onChange={(changeEvent) => setAgentKey(changeEvent.target.value)}
          autoComplete="off"
          required
        />
      </label>

      <button className="btn btn--primary" type="submit" disabled={checking}>
        {checking ? 'Checking…' : 'Connect'}
      </button>
    </form>
  );
}
