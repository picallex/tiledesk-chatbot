// Bots tested from a WhatsApp QR (ITWC-1821): actions with effects are simulated and told in the chat.
const assert = require('assert');
const http = require('http');

const tilebotService = require('../services/TilebotService');
const { TiledeskChatbot } = require('../engine/TiledeskChatbot');
const { FlowTraceStore } = require('../services/FlowTraceStore');
const { DirectivesChatbotPlug } = require('../tiledeskChatbotPlugs/DirectivesChatbotPlug');

const PROJECT_ID = 'project1';
const REQUEST_ID = 'support-group-project1-abc';

function startServer() {
  const hits = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      hits.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ fromServer: true }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, () => resolve({ server, hits, url: `http://localhost:${server.address().port}` }));
  });
}

describe('Bot test mode', function () {
  let tiledesk, external, params, jumps;
  const originals = {};

  beforeEach(async function () {
    tiledesk = await startServer();
    external = await startServer();
    params = {};
    jumps = [];
    originals.all = TiledeskChatbot.allParametersStatic;
    originals.add = TiledeskChatbot.addParameterStatic;
    originals.step = TiledeskChatbot.checkStep;
    originals.trace = FlowTraceStore.shouldTrace;
    originals.send = tilebotService.sendMessageToBot;
    originals.crm = process.env.PICALLEX_ENDPOINT;
    originals.ai = process.env.BOT_TEST_AI_HOSTS;
    TiledeskChatbot.allParametersStatic = async () => ({ ...params });
    TiledeskChatbot.addParameterStatic = async (cache, requestId, key, value) => { params[key] = value; };
    TiledeskChatbot.checkStep = async () => ({ error: null });
    tilebotService.sendMessageToBot = (message, botId, callback) => { jumps.push(message.payload); callback(); };
    FlowTraceStore.shouldTrace = () => false;
    delete process.env.BOT_TEST_AI_HOSTS;
  });

  afterEach(function () {
    TiledeskChatbot.allParametersStatic = originals.all;
    TiledeskChatbot.addParameterStatic = originals.add;
    TiledeskChatbot.checkStep = originals.step;
    tilebotService.sendMessageToBot = originals.send;
    FlowTraceStore.shouldTrace = originals.trace;
    for (const [name, value] of [['PICALLEX_ENDPOINT', originals.crm], ['BOT_TEST_AI_HOSTS', originals.ai]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    tiledesk.server.close();
    external.server.close();
  });

  function run(actions, attributes = { payload: { botTest: true } }) {
    const plug = new DirectivesChatbotPlug({
      supportRequest: { request_id: REQUEST_ID, id_project: PROJECT_ID, bot_id: 'bot1', attributes },
      reply: { attributes: { intent_info: { intent_name: 'block' } } },
      message: {},
      directives: actions.map((action) => ({ name: action._tdActionType, action })),
      chatbot: {
        bot: { name: 'Bot' },
        currentLockedAction: async () => null,
        addParameter: async (key, value) => { params[key] = value; },
        getParameter: async () => null,
        allParameters: async () => ({}),
      },
      API_ENDPOINT: tiledesk.url,
      TILEBOT_ENDPOINT: tiledesk.url,
      token: 'token',
      cache: { get: async () => null, set: async () => {}, hget: async () => null, hset: async () => {}, expire: async () => {} },
    });
    return new Promise((resolve) => plug.processDirectives(resolve));
  }

  const texts = () => tiledesk.hits.filter((hit) => hit.method === 'POST').map((hit) => hit.body.text);
  const request = (method, url, extra = {}) => ({
    _tdActionType: 'webrequestv2', method, url, assignResultTo: 'result', assignStatusTo: 'status', ...extra,
  });

  it('simulates a write to a third party, tells the tester and follows the success branch', async function () {
    await run([request('POST', `${external.url}/orders`, { trueIntent: '#ok', falseIntent: '#ko', _tdActionTitle: 'Crear pedido' })]);
    assert.deepStrictEqual(external.hits, []);
    assert.match(texts()[0], /Simulado: haría una petición POST a localhost:\d+ \(Crear pedido\)/);
    assert.strictEqual(params.status, 200);
    assert.deepStrictEqual(jumps.map((jump) => jump.text), ['/#ok']);
  });

  it('keeps the test mark when the flow jumps to another block', async function () {
    await run([{ _tdActionType: 'intent', intentName: '#next' }]);
    const jumped = jumps[0].request;
    assert.deepStrictEqual(jumped.attributes, { botTest: true });

    await run([request('POST', `${external.url}/orders`)], jumped.attributes);
    assert.deepStrictEqual(external.hits, []);
  });

  it('does not mark the jumps of a real conversation', async function () {
    await run([{ _tdActionType: 'intent', intentName: '#next' }], {});
    assert.strictEqual(jumps[0].request.attributes, undefined);
  });

  it('runs the reads and the AI agents of the CRM, and simulates its writes', async function () {
    process.env.PICALLEX_ENDPOINT = external.url;
    const agent = '/v1/api/bots/ai-agents/0b9f6c1e-3a52-4d0e-9d3c-2f6f0a1b2c3d/run';
    await run([
      request('GET', `${external.url}/v1/api/leads/1`),
      request('POST', external.url + agent),
      request('POST', `${external.url}/v1/api/bots/leads`),
    ]);
    assert.deepStrictEqual(external.hits.map((hit) => `${hit.method} ${hit.url}`), ['GET /v1/api/leads/1', `POST ${agent}`]);
    assert.deepStrictEqual(texts(), ['🧪 Simulado: crearía un lead.']);
  });

  it('decides on the url with its variables filled', async function () {
    params.host = external.url;
    await run([request('GET', '{{host}}/v1/api/leads/1')]);
    assert.deepStrictEqual(external.hits, []);
  });

  it('runs Dify only on the configured hosts', async function () {
    const chat = () => request('POST', `${external.url}/v1/chat-messages`);
    await run([chat()]);
    assert.strictEqual(external.hits.length, 0);
    process.env.BOT_TEST_AI_HOSTS = new URL(external.url).host;
    await run([chat()]);
    assert.strictEqual(external.hits.length, 1);
  });

  it('ends the test when the bot hands over the conversation', async function () {
    await run([{ _tdActionType: 'agent' }, { _tdActionType: 'reply', text: 'never sent', attributes: {} }]);
    assert.deepStrictEqual(texts(), ['🧪 Simulado: pasaría la conversación a un agente. La prueba termina acá.']);
    assert.strictEqual(tiledesk.hits[0].body.attributes.botTest.ended, true);
  });

  it('simulates every directive that is not explicitly allowed', async function () {
    const effects = [
      'email', 'send_whatsapp', 'whatsapp_attribute', 'webrequest', 'firetiledeskevent', 'make', 'hubspot', 'customerio',
      'brevo', 'qapla', 'leadupdate', 'add_tags', 'add_kb_content', 'picallex_send_template', 'picallex_call_lead',
      'picallex_sf_activity', 'picallex_sf_update_object',
    ];
    await run(effects.map((name) => ({ _tdActionType: name, url: `${external.url}/x`, assignResultTo: 'r' })));
    assert.deepStrictEqual(external.hits, []);
    assert.strictEqual(texts().length, effects.length);
    assert.ok(texts().every((text) => text.startsWith('🧪 Simulado: ')));
    assert.ok(tiledesk.hits.every((hit) => hit.url === `/${PROJECT_ID}/requests/${REQUEST_ID}/messages`));
  });

  it('does not change a real conversation', async function () {
    await run([request('POST', `${external.url}/orders`)], {});
    assert.strictEqual(external.hits.length, 1);
    assert.deepStrictEqual(texts(), []);
  });
});
