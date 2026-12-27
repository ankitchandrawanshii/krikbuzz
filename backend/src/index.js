import { config } from './config/env.js';
import { getActiveProvider } from './services/ai.service.js';
import { createAppServer } from './app.js';

const instance = await createAppServer();

instance.server.listen(config.port, () => {
  const ai = getActiveProvider();
  console.log(
    `\n🏏 Krikbuzz Live Backend [${config.instanceId}] running at http://localhost:${config.port}\n` +
      `   WebSocket hub: ws://localhost:${config.port}/ws?matchId=demo&since=0\n` +
      `   CORS origin:   ${config.corsOrigin}\n` +
      `   Pub/Sub mode:  ${instance.pubsub.mode}\n` +
      `   AI provider:   ${ai.name} (${ai.model})\n` +
      `   Demo admin:    ${config.admin.email} / ${config.admin.password}\n`
  );
});

const handleSignal = async () => {
  console.log('\nShutting down Krikbuzz Live Backend...');
  await instance.shutdown();
  process.exit(0);
};

process.on('SIGINT', handleSignal);
process.on('SIGTERM', handleSignal);
