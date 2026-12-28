const { Directives } = require('./directives/Directives');
const { DirIntent } = require('./directives/DirIntent');
const { DirReply } = require('./directives/DirReply');
const { Filler } = require('./Filler');
const { isBotTest } = require('./BotTestMark');
const { TiledeskChatbot } = require('../engine/TiledeskChatbot');
const winston = require('../utils/winston');

/**
 * Test mode: the bot is talking to somebody who scanned a "try it on WhatsApp"
 * QR, so nothing it does may reach a real lead, a third party or the CRM.
 *
 * Deny by default: a directive that is not listed here is simulated, so a new
 * action added to the engine is safe until somebody decides otherwise.
 */
const ALLOWED = new Set([
  Directives.HMESSAGE, Directives.MESSAGE, Directives.REPLY, Directives.REPLY_V2, Directives.RANDOM_REPLY,
  Directives.INTENT, Directives.CONNECT_BLOCK, Directives.JSON_CONDITION,
  Directives.IF_OPEN_HOURS, Directives.IF_ONLINE_AGENTS, Directives.IF_ONLINE_AGENTS_V2,
  Directives.ASSIGN, Directives.SET_ATTRIBUTE, Directives.SET_ATTRIBUTE_V2, Directives.DELETE,
  Directives.FUNCTION_VALUE, Directives.CODE,
  Directives.WAIT, Directives.WAIT_VARIABLE, Directives.LOCK_INTENT, Directives.UNLOCK_INTENT,
  Directives.FORM, Directives.CAPTURE_USER_REPLY, Directives.CLEAR_TRANSCRIPT, Directives.FLOW_LOG,
  Directives.REPLACE_BOT, Directives.REPLACE_BOT_V2, Directives.REPLACE_BOT_V3,
  Directives.ASK_GPT, Directives.ASK_GPT_V2, Directives.GPT_TASK, Directives.GPT_RESPONSE,
  Directives.GPT_ASSISTANT, Directives.AI_PROMPT, Directives.AI_CONDITION,
].map((name) => name.toLowerCase()));

/** The bot hands the conversation over or ends it: the test finishes there. */
const TERMINAL = {
  [Directives.AGENT]: 'pasaría la conversación a un agente',
  [Directives.DEPARTMENT]: 'pasaría la conversación a otro departamento',
  [Directives.MOVE_TO_UNASSIGNED]: 'dejaría la conversación sin asignar',
  [Directives.REMOVE_CURRENT_BOT]: 'el bot saldría de la conversación',
  [Directives.CLOSE]: 'cerraría la conversación',
};

/** Read-only or internal steps: simulated without telling the tester. */
const SILENT = new Set([Directives.PICALLEX_CHECK_STOP_POLICIES, Directives.WEB_RESPONSE]);

const LABELS = {
  [Directives.SEND_EMAIL]: 'enviaría un email',
  [Directives.SEND_WHATSAPP]: 'enviaría un mensaje de WhatsApp',
  [Directives.WHATSAPP_ATTRIBUTE]: 'enviaría un mensaje de WhatsApp',
  [Directives.PICALLEX_SEND_TEMPLATE]: 'enviaría una plantilla de WhatsApp',
  [Directives.PICALLEX_CALL_LEAD]: 'llamaría al lead',
  [Directives.PICALLEX_SF_ACTIVITY]: 'registraría una actividad en Salesforce',
  [Directives.PICALLEX_SF_UPDATE_OBJECT]: 'actualizaría un objeto de Salesforce',
  [Directives.HUBSPOT]: 'enviaría datos a HubSpot',
  [Directives.BREVO]: 'enviaría datos a Brevo',
  [Directives.CUSTOMERIO]: 'enviaría datos a Customer.io',
  [Directives.MAKE]: 'ejecutaría un escenario de Make',
  [Directives.QAPLA]: 'consultaría un envío en Qapla',
  [Directives.CONTACT_UPDATE]: 'actualizaría los datos del contacto',
  [Directives.ADD_TAGS]: 'agregaría etiquetas',
  [Directives.ADD_KB_CONTENT]: 'agregaría contenido a la base de conocimiento',
  [Directives.FIRE_TILEDESK_EVENT]: 'dispararía un evento',
};

/** First match wins. */
const CRM_LABELS = [
  [/\/bots\/leads\/?$/, 'crearía un lead'],
  [/\/bots\/callback\/?$/, 'pediría una llamada'],
  [/\/bots\/send-message\/?$/, 'enviaría un mensaje de WhatsApp'],
  [/\/bots\/hubspot-passthrough\//, 'enviaría datos a HubSpot'],
  [/\/preleads\/label\/?$/, 'etiquetaría la conversación'],
  [/\/sendTemplateTo\w+\/?$/, 'enviaría una plantilla de WhatsApp'],
  [/\/notifications\/sendToConversations\/?$/, 'enviaría una notificación de WhatsApp'],
  [/\/calls\//, 'llamaría al lead'],
  [/\/schedules\/salesforce\/activity\/?$/, 'registraría una actividad en Salesforce'],
  [/\/salesforce\//, 'actualizaría un objeto de Salesforce'],
];

const READ_METHODS = ['GET', 'HEAD'];
const AI_AGENT_RUN = /^\/v1\/api\/bots\/ai-agents\/[0-9a-f-]{36}\/run\/?$/i;
const DIFY_CHAT = /^\/v1\/chat-messages\/?$/i;
const SIMULATED_STATUS = 200;

function crmHosts() {
  const hosts = ['crm.picallex.com'];
  try {
    hosts.push(new URL(process.env.PICALLEX_ENDPOINT).host);
  } catch (err) {
    // Not configured: the production host is enough.
  }
  return hosts;
}

function aiHosts() {
  return (process.env.BOT_TEST_AI_HOSTS || '').split(',').map((host) => host.trim()).filter(Boolean);
}

function parseUrl(url) {
  try {
    return new URL(url);
  } catch (err) {
    return null;
  }
}

function isAllowedRequest(method, url) {
  if (!url) {
    return false;
  }
  if (crmHosts().includes(url.host)) {
    return READ_METHODS.includes(method) || (method === 'POST' && AI_AGENT_RUN.test(url.pathname));
  }
  return method === 'POST' && aiHosts().includes(url.host) && DIFY_CHAT.test(url.pathname);
}

function requestLabel(method, url) {
  if (!url) {
    return 'haría una petición externa';
  }
  if (crmHosts().includes(url.host)) {
    const known = CRM_LABELS.find(([path]) => path.test(url.pathname));
    if (known) {
      return known[1];
    }
  }
  return `haría una petición ${method} a ${url.host}`;
}

class BotTestMode {

  constructor(context) {
    this.context = context;
  }

  /**
   * Returns null when the directive can run as usual, or what to do instead:
   * { label, terminal, silent }.
   */
  async simulationFor(name, directive) {
    if (ALLOWED.has(name)) {
      return null;
    }
    if (TERMINAL[name]) {
      return { label: TERMINAL[name], terminal: true };
    }
    if (name === Directives.WEB_REQUEST_V2) {
      const action = directive.action || {};
      const method = String(action.method || 'GET').toUpperCase();
      const params = await TiledeskChatbot.allParametersStatic(this.context.tdcache, this.context.requestId);
      const url = parseUrl(new Filler().fill(action.url, params));
      return isAllowedRequest(method, url) ? null : { label: requestLabel(method, url) };
    }
    return { label: LABELS[name] || 'ejecutaría una acción externa', silent: SILENT.has(name) };
  }

  /** The AI step still answers, but without tools that act on other systems. */
  withoutExternalTools(directive) {
    if (!directive.action || !directive.action.servers) {
      return directive;
    }
    const { servers, ...action } = directive.action;
    return { ...directive, action };
  }

  async simulate(directive, simulation, callback) {
    try {
      winston.info(`(BotTestMode) simulated ${directive.name} on ${this.context.requestId}`);
      if (!simulation.silent) {
        await this.notify(directive, simulation);
      }
      if (simulation.terminal) {
        return callback(true);
      }
      const action = directive.action || {};
      await this.assign(action.assignResultTo, {});
      await this.assign(action.assignStatusTo, SIMULATED_STATUS);
      if (!action.trueIntent) {
        return callback();
      }
      const next = DirIntent.intentDirectiveFor(action.trueIntent, action.trueIntentAttributes);
      new DirIntent(this.context).execute(next, () => callback(true));
    } catch (err) {
      winston.error('(BotTestMode) simulation failed, stopping the flow: ', err);
      callback(true);
    }
  }

  async assign(name, value) {
    if (name) {
      await TiledeskChatbot.addParameterStatic(this.context.tdcache, this.context.requestId, name, value);
    }
  }

  notify(directive, simulation) {
    const title = directive.action && directive.action._tdActionTitle;
    const text = `🧪 Simulado: ${simulation.label}${title ? ` (${title})` : ''}.`
      + (simulation.terminal ? ' La prueba termina acá.' : '');
    const reply = {
      name: Directives.REPLY,
      action: {
        text,
        type: 'text',
        attributes: {
          botTest: { simulated: true, ended: !!simulation.terminal },
          commands: [{ type: 'message', message: { type: 'text', text } }],
        },
      },
    };
    return new Promise((resolve) => new DirReply(this.context).execute(reply, resolve));
  }
}

module.exports = { BotTestMode, isBotTest };
