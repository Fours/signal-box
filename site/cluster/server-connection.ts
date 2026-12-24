// The page's connection to a real cluster: the plant's process (cluster/server.ts), over server-sent
// events and posts. The browser connects again by itself, saying how much of the log it had, and is
// sent what it missed. A run the page hasn't seen starts with a `ready`, which starts the page over.
import type { FromWorker } from 'signal-box';
import type { Connect } from '../src/connection.ts';

export const serverConnection: Connect = (heard) => {
  const events = new EventSource('/events');
  events.onopen = () => {
    heard.lost(false);
  };
  events.onerror = () => {
    heard.lost(true);
  };
  events.onmessage = (event: MessageEvent<string>) => {
    heard.message(JSON.parse(event.data) as FromWorker);
  };
  return {
    send(message) {
      // The railway runs whether or not anyone's looking: there's nothing to start or to pace.
      if (message.type !== 'command') return;
      fetch('/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(message),
      }).then(
        (response) => {
          if (!response.ok) heard.unsent();
        },
        () => {
          heard.unsent();
        },
      );
    },
    close() {
      events.close();
    },
  };
};
