var assert = require('assert');
const tybot = require("../");
const tybotRoute = tybot.router;
var express = require('express');
var app = express();
const winston = require('../utils/winston');
app.use("/", tybotRoute);
app.use((err, req, res, next) => {
  winston.error("General error", err);
});
require('dotenv').config();
const bodyParser = require('body-parser');
const { v4: uuidv4 } = require('uuid');
const bots_data = require('./conversation-stale_locked_action_bot.js').bots_data;
const tilebotService = require('../services/TilebotService');

const PROJECT_ID = "projectID";
const CHATBOT_TOKEN = "XXX";
const SERVER_PORT = 10001;
const API_PORT = 10002;

describe('Conversation with a lock on an action the republished flow no longer has', async () => {

  let app_listener;
  let api_listener;
  const received = {};

  before(() => {
    return new Promise((resolve) => {
      tybot.startApp({
        bots: bots_data,
        TILEBOT_ENDPOINT: process.env.TILEBOT_ENDPOINT,
        API_ENDPOINT: process.env.API_ENDPOINT,
        REDIS_HOST: process.env.REDIS_HOST,
        REDIS_PORT: process.env.REDIS_PORT,
        REDIS_PASSWORD: process.env.REDIS_PASSWORD
      }, () => {
        app_listener = app.listen(SERVER_PORT, () => {
          const api = express();
          api.use(bodyParser.json());
          api.post('/:projectId/requests/:requestId/messages', (req, res) => {
            res.send({ success: true });
            const commands = (req.body.attributes && req.body.attributes.commands) || [];
            commands.filter((c) => c.type === "message").forEach((c) => {
              (received[req.params.requestId] = received[req.params.requestId] || []).push(c.message.text);
            });
          });
          api.all('*', (req, res) => res.send({}));
          api_listener = api.listen(API_PORT, '0.0.0.0', () => resolve());
        });
      });
    });
  });

  after((done) => {
    api_listener.close(() => app_listener.close(() => done()));
  });

  function send(requestId, botId, text) {
    const request = {
      "payload": {
        "senderFullname": "guest", "type": "text", "sender": "A-SENDER", "recipient": requestId, "text": text,
        "id_project": PROJECT_ID, "request": { "request_id": requestId }
      },
      "token": CHATBOT_TOKEN
    };
    return new Promise((resolve) => tilebotService.sendMessageToBot(request, botId, () => resolve()));
  }

  async function waitForMessages(requestId, count) {
    for (let i = 0; i < 80; i++) {
      if ((received[requestId] || []).length >= count) {
        return received[requestId];
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return received[requestId] || [];
  }

  async function sessionWaitingOnFirstPublish() {
    const requestId = "support-group-" + PROJECT_ID + "-" + uuidv4().replace(/-/g, "");
    await send(requestId, "botFirstPublish", "/ask");
    assert.deepStrictEqual(await waitForMessages(requestId, 1), ["which zone?"]);
    // the capture locks right after the question is posted
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return requestId;
  }

  it('answers with the same flow when nothing was republished', async () => {
    const requestId = await sessionWaitingOnFirstPublish();
    await send(requestId, "botFirstPublish", "all");
    assert.deepStrictEqual(await waitForMessages(requestId, 2), ["which zone?", "first: all"]);
  });

  it('resumes on the capture of the republished flow instead of staying mute', async () => {
    const requestId = await sessionWaitingOnFirstPublish();
    await send(requestId, "botRepublished", "all");
    assert.deepStrictEqual(await waitForMessages(requestId, 2), ["which zone?", "republished: all"]);
  });

  it('reruns the block when the republished block has more than one capture', async () => {
    const requestId = await sessionWaitingOnFirstPublish();
    await send(requestId, "botRepublishedTwoCaptures", "all");
    assert.deepStrictEqual(await waitForMessages(requestId, 2), ["which zone?", "which zone?"]);
  });
});
