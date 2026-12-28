function isBotTest(supportRequest) {
  const attributes = supportRequest && supportRequest.attributes;
  if (!attributes) {
    return false;
  }
  return attributes.botTest === true || !!(attributes.payload && attributes.payload.botTest === true);
}

/**
 * Jumping to another block rebuilds the request from scratch. Without carrying
 * the mark, every action after the first jump would run for real.
 */
function carryBotTest(supportRequest, request) {
  if (isBotTest(supportRequest)) {
    request.attributes = { botTest: true };
  }
  return request;
}

module.exports = { isBotTest, carryBotTest };
