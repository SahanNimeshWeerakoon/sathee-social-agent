import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { ChromeBridge } from '../src/bridge';

test('Chrome bridge rejects arbitrary origins and invalid pairing, and acknowledges only persisted events', async t => {
  let finishSave: (() => void) | undefined;
  const saved = new Promise<void>(resolve => { finishSave = resolve; });
  const bridge = new ChromeBridge('secret', () => {}, async () => { await saved; }, 0);
  const server = (bridge as any).server;
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${server.address().port}`;
  const clients: WebSocket[] = [];
  t.after(() => { for (const client of clients) client.terminate(); bridge.close(); });
  const rejected = new WebSocket(url, { origin: 'https://example.com' }); clients.push(rejected);
  const error = await new Promise<Error>(resolve => { rejected.once('error', resolve); });
  assert.match(error.message,/40[13]/);
  const wrong = new WebSocket(url, { origin: `chrome-extension://${'a'.repeat(32)}` }); clients.push(wrong);
  await once(wrong,'open'); wrong.send(JSON.stringify({type:'pair',token:'wrong'}));
  await once(wrong,'close'); assert.equal(bridge.status().connected,false);
  const socket = new WebSocket(url, { origin: `chrome-extension://${'a'.repeat(32)}` }); clients.push(socket);
  await once(socket,'open');
  const messages: any[] = [];
  socket.on('message', raw => messages.push(JSON.parse(raw.toString())));
  const paired = once(socket,'message'); socket.send(JSON.stringify({ type:'pair',token:'secret' })); await paired;
  assert.equal(bridge.status().connected,true);
  const heartbeat = once(socket, 'message');
  socket.send(JSON.stringify({ type: 'heartbeat', hasTikTokHome: true, tabs: [
    { id: 1, title: 'Instagram', url: 'https://www.instagram.com/' },
    { id: 2, title: 'Facebook', url: 'https://www.facebook.com/ExampleSalon/' },
    { id: 3, title: 'Lookalike', url: 'https://www.facebook.com.example.com/ExampleSalon/' },
    { id: 4, title: 'Other tab', url: 'https://example.com/' },
    { id: 5, title: 'Home', url: 'https://www.tiktok.com/' },
    null
  ] }));
  await heartbeat;
  assert.deepEqual(bridge.status().tabs.map(tab => tab.id), [1, 2]);
  assert.equal(bridge.status().hasTikTokHome, true);
  const discovery = once(socket, 'message');
  bridge.findTikTokProfile();
  const [request] = await discovery;
  assert.deepEqual(JSON.parse(request.toString()), { type: 'find-tiktok-profile' });
  const owner = once(socket, 'message');
  socket.send(JSON.stringify({ type: 'heartbeat', hasTikTokHome: true, tabs: [
    { id: 6, title: 'Salon', url: 'https://www.tiktok.com/@salon' }
  ] }));
  await owner;
  bridge.findTikTokProfile();
  socket.send(JSON.stringify({type:'progress',eventId:'persist-first',status:'working'}));
  await new Promise(resolve => setTimeout(resolve,30));
  assert.equal(messages.some(message => message.type === 'ack'),false);
  assert.equal(messages.filter(message => message.type === 'find-tiktok-profile').length, 1);
  const acknowledged = once(socket,'message'); finishSave!(); await acknowledged;
  assert.equal(messages.at(-1).eventId,'persist-first'); assert.equal(messages.at(-1).type,'ack');
});
