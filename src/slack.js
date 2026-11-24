import { callConnector } from './gateway.js';

// Slack answers 200 with ok: false when it refuses, so the answer has to be read.
export class Slack {
  constructor({ connector, call = callConnector }) {
    Object.assign(this, { connector, call });
  }

  async post(channel, text) {
    const connector = await this.connector();
    if (!connector) throw new Error('Slack is not connected');
    const response = await this.call(connector, '/chat.postMessage', { method: 'POST', body: { channel, text } });
    const answer = await response.json();
    if (!answer.ok) throw new Error(`Slack said ${answer.error ?? 'no'}`);
    return 'posted';
  }
}
