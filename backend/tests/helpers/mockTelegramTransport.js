const fetchOutsideTelegram = globalThis.fetch;
export const telegramRequests = [];

// Legacy notification tests exercise message construction against a fixture
// token. Contain those requests even when a test enables delivery logic.
globalThis.fetch = (input, options) => {
  const target = input instanceof Request ? input.url : input;
  if (URL.canParse(target) && new URL(target).hostname === 'api.telegram.org') {
    telegramRequests.push(new URL(target));
    return Promise.resolve(Response.json({ ok: true, result: { message_id: 1 } }));
  }
  return fetchOutsideTelegram(input, options);
};
