// The same flow published twice: weflow regenerates every _tdActionId on each publish, so a session waiting
// on the capture of the first publish keeps a lock on an action id the second publish no longer has.

function reply(id, text) {
	return {
		"_tdActionType": "reply",
		"_tdActionId": id,
		"text": text,
		"attributes": {
			"commands": [
				{ "type": "wait", "time": 100 },
				{ "type": "message", "message": { "type": "text", "text": text } }
			]
		}
	};
}

function capture(id, assignResultTo) {
	return { "_tdActionType": "capture_user_reply", "_tdActionId": id, "assignResultTo": assignResultTo };
}

function flow(ids, answerPrefix, extraCapture) {
	const askActions = [reply(ids.ask, "which zone?"), capture(ids.capture, "zone")];
	if (extraCapture) {
		askActions.push(capture(ids.capture + "_second", "other"));
	}
	return [{
		"intent_display_name": "ask",
		"intent_id": ids.askIntent,
		"enabled": true,
		"language": "en",
		"actions": askActions,
		"attributes": {
			"nextBlockAction": { "_tdActionType": "intent", "_tdActionId": ids.next, "intentName": "#" + ids.answerIntent }
		}
	}, {
		"intent_display_name": "answer",
		"intent_id": ids.answerIntent,
		"enabled": true,
		"language": "en",
		"actions": [reply(ids.answer, answerPrefix + ": {{zone}}")]
	}];
}

function normalize(intents) {
	const bot = { "webhook_enabled": false, "language": "en", "name": "Stale lock bot", "type": "tilebot" };
	bot.intents = {};
	bot.intents_by_intent_id = {};
	for (const intent of intents) {
		bot.intents[intent.intent_display_name] = intent;
		bot.intents_by_intent_id[intent.intent_id] = intent;
	}
	return bot;
}

const firstPublish = {
	askIntent: "ask_v1", answerIntent: "answer_v1", ask: "ask_v1", capture: "capture_v1", next: "next_v1", answer: "answer_v1"
};
const republished = {
	askIntent: "ask_v2", answerIntent: "answer_v2", ask: "ask_v2", capture: "capture_v2", next: "next_v2", answer: "answer_v2"
};

const bots_data = {
	"bots": {
		"botFirstPublish": normalize(flow(firstPublish, "first")),
		"botRepublished": normalize(flow(republished, "republished")),
		"botRepublishedTwoCaptures": normalize(flow(republished, "republished", true))
	}
};

module.exports = { bots_data: bots_data };
