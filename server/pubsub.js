import { EventEmitter } from 'node:events';

/**
 * Pub/Sub adapter powering WebSocket fan-out across 1 or N server instances.
 * - Default: in-memory EventEmitter (zero external deps, sub-ms local fan-out).
 * - Multi-instance (G1): set REDIS_URL to switch to Redis Pub/Sub automatically.
 */
export async function createPubSub({ redisUrl, instanceId }) {
  if (!redisUrl) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(100);
    return {
      mode: 'memory',
      instanceId,
      async publish(channel, payload) {
        emitter.emit(channel, { ...payload, originInstance: instanceId });
      },
      async subscribe(channel, handler) {
        emitter.on(channel, handler);
        return () => emitter.off(channel, handler);
      },
      async close() {
        emitter.removeAllListeners();
      }
    };
  }

  const { createClient } = await import('redis');
  const pubClient = createClient({ url: redisUrl });
  const subClient = pubClient.duplicate();

  pubClient.on('error', (err) => console.error('[Redis Pub error]', err.message));
  subClient.on('error', (err) => console.error('[Redis Sub error]', err.message));

  await Promise.all([pubClient.connect(), subClient.connect()]);

  return {
    mode: 'redis',
    instanceId,
    async publish(channel, payload) {
      const envelope = JSON.stringify({ ...payload, originInstance: instanceId });
      await pubClient.publish(`krikbuzz:${channel}`, envelope);
    },
    async subscribe(channel, handler) {
      const redisChannel = `krikbuzz:${channel}`;
      await subClient.subscribe(redisChannel, (raw) => {
        try {
          const parsed = JSON.parse(raw);
          handler(parsed);
        } catch (err) {
          console.error('[Redis parse error]', err.message);
        }
      });
      return async () => {
        await subClient.unsubscribe(redisChannel);
      };
    },
    async close() {
      await Promise.allSettled([pubClient.quit(), subClient.quit()]);
    }
  };
}
